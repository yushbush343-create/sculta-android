// Gap 6 (G6.13): validate BVH and glTF/GLB motion and turn it into the editor's rig tracks.
// FBX goes through three.js FBXLoader. C3D is identified and rejected; see docs/gap6-mocap.md.
import * as T from '../vendor/three/build/three.module.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { parseBVH } from './bvh-motion.mjs';
import { createRig } from './rigging-core.mjs';
import { timeGrid, tracksFromPoses, worldOf, MAX_FRAMES } from './motion-core.mjs';

const MAX_BYTES = 25 * 1024 * 1024;
const COMPONENTS = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

const need = (ok, reason) => { if (!ok) throw new Error(reason); };
const starts = (bytes, text) => [...text].every((c, i) => bytes[i] === c.charCodeAt(0));

export function detectFormat(name, bytes) {
  if (starts(bytes, 'glTF')) return 'glb';
  if (starts(bytes, 'Kaydara FBX Binary') || starts(bytes, '; FBX')) return 'fbx';
  if (bytes[1] === 0x50 && bytes[0] >= 2 && /\.c3d$/i.test(name)) return 'c3d';
  const ext = name.split('.').pop().toLowerCase();
  return ['bvh', 'glb', 'gltf', 'fbx', 'c3d'].includes(ext) ? ext : 'unknown';
}

function rejectFormat(format, bytes) {
  if (format === 'c3d') throw new Error('C3D holds marker positions, not a skeleton, and is not supported. Solve it to BVH first.');
  if (format === 'unknown') throw new Error('Unsupported motion file. Use BVH, FBX, GLB or glTF.');
}

// Structural checks before GLTFLoader sees the file, so a damaged file fails with a reason.
export function validateGltf(bytes) {
  let json, binLength = 0;
  if (starts(bytes, 'glTF')) {
    need(bytes.length >= 20, 'glTF: truncated header.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    need(view.getUint32(4, true) === 2, 'glTF: only version 2 is supported.');
    need(view.getUint32(8, true) === bytes.length, 'glTF: file is truncated or has trailing data.');
    const size = view.getUint32(12, true);
    need(view.getUint32(16, true) === 0x4e4f534a && 20 + size <= bytes.length, 'glTF: bad JSON chunk.');
    json = bytes.subarray(20, 20 + size);
    if (20 + size + 8 <= bytes.length) {
      binLength = view.getUint32(20 + size, true);
      need(view.getUint32(24 + size, true) === 0x004e4942 && 28 + size + binLength <= bytes.length, 'glTF: bad binary chunk.');
    }
  } else json = bytes;
  let doc;
  try { doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)); }
  catch { throw new Error('glTF: the JSON is damaged.'); }
  need(doc?.asset?.version?.startsWith?.('2'), 'glTF: missing asset version 2.');
  const nodes = doc.nodes ?? [], accessors = doc.accessors ?? [], views = doc.bufferViews ?? [], buffers = doc.buffers ?? [];
  need(nodes.length <= 4096, 'glTF: more than 4096 nodes.');
  const parent = new Map();
  nodes.forEach((n, i) => (n.children ?? []).forEach(c => {
    need(nodes[c] && !parent.has(c), 'glTF: a node has a missing or second parent.');
    parent.set(c, i);
  }));
  nodes.forEach((_, i) => {
    for (let p = i, n = 0; parent.has(p); p = parent.get(p)) need(++n <= nodes.length, 'glTF: the node hierarchy has a cycle.');
  });
  buffers.forEach((b, i) => {
    if (b.uri === undefined) need(i === 0 && b.byteLength <= binLength, 'glTF: binary buffer is shorter than declared.');
    else need(b.uri.startsWith('data:'), 'glTF: external buffer files are not supported. Export a single GLB.');
  });
  for (const v of views) need(buffers[v.buffer] && (v.byteOffset ?? 0) + v.byteLength <= buffers[v.buffer].byteLength, 'glTF: a buffer view is out of range.');
  for (const a of accessors) {
    const width = WIDTH[a.type] * COMPONENTS[a.componentType];
    need(width > 0 && Number.isInteger(a.count) && a.count > 0 && a.count <= 4e6, 'glTF: invalid accessor.');
    if (a.bufferView === undefined) continue;
    const v = views[a.bufferView];
    need(v && (a.byteOffset ?? 0) + (a.count - 1) * (v.byteStride ?? width) + width <= v.byteLength, 'glTF: an accessor reads past its buffer view.');
  }
  for (const id of doc.extensionsRequired ?? [])
    need(!/draco|meshopt|basisu/i.test(id), `glTF: required extension ${id} is not supported.`);
  const warnings = [];
  need(doc.animations?.length, 'glTF: the file has no animation.');
  for (const animation of doc.animations) {
    for (const c of animation.channels ?? []) {
      const s = animation.samplers?.[c.sampler];
      need(s && accessors[s.input] && accessors[s.output], 'glTF: an animation channel refers to missing data.');
      if (c.target?.path === 'weights') warnings.push('Morph weight animation is not transferred to another character.');
      else need(c.target?.node === undefined || nodes[c.target.node], 'glTF: an animation targets a missing node.');
      const per = c.target?.path === 'weights' ? 0 : s.interpolation === 'CUBICSPLINE' ? 3 : 1;
      need(!per || accessors[s.output].count === accessors[s.input].count * per, 'glTF: keyframe times and values do not match.');
    }
  }
  if (doc.cameras?.length) warnings.push('Cameras are ignored.');
  if (doc.animations.length > 1) warnings.push(`${doc.animations.length} clips found. Only the chosen one is loaded.`);
  return { doc, warnings: [...new Set(warnings)] };
}

// Any animated Object3D hierarchy (BVH, GLB markers or skinned bones) → {rig, tracks}.
export function motionFromObject(root, clip, { fps, warnings = [] } = {}) {
  need(clip?.tracks?.length, 'The motion has no tracks.');
  need(clip.duration > 0 && clip.duration <= 3600, 'The motion needs a duration up to one hour.');
  const animated = [], keep = new Set();
  let keys = 2;
  for (const track of clip.tracks) {
    const { nodeName, propertyName } = T.PropertyBinding.parseTrackName(track.name);
    if (!['position', 'quaternion', 'scale'].includes(propertyName)) { warnings.push(`Ignored ${propertyName} channel.`); continue; }
    const node = T.PropertyBinding.findNode(root, nodeName);
    need(node && node !== root, 'A track targets a missing node: ' + nodeName);
    need(track.times.every((t, i) => Number.isFinite(t) && (!i || t > track.times[i - 1])) &&
      track.values.every(Number.isFinite), 'Key times must increase and values be finite: ' + track.name);
    keys = Math.max(keys, track.times.length);
    animated.push({ node, propertyName, sampler: track.createInterpolant() });
  }
  need(animated.length, 'The motion has no transform tracks.');
  root.traverse(o => { if (o.isBone) keep.add(o); });
  for (const { node } of animated) keep.add(node);
  for (const node of [...keep]) for (let p = node.parent; p && p !== root; p = p.parent) keep.add(p);
  const ids = new Map(), bones = [];
  const tops = [...keep].filter(o => !keep.has(o.parent));
  if (tops.length > 1) bones.push({ id: 'motion_root', parentId: null, restTransform: {} });
  root.traverse(o => {
    if (!keep.has(o)) return;
    let id = (o.name || 'node').slice(0, 100);
    while (ids.has(id) || [...ids.values()].includes(id) || id === 'motion_root') id += '_';
    ids.set(o, id);
    bones.push({ id, name: o.name || id, parentId: ids.get(o.parent) ?? (tops.length > 1 ? 'motion_root' : null),
      restTransform: { position: o.position.toArray(), quaternion: o.quaternion.toArray(), scale: o.scale.toArray() } });
  });
  const rig = createRig(bones);
  const sourceFps = (keys - 1) / clip.duration;
  const rate = fps ?? Math.min(60, Math.max(1, sourceFps), (MAX_FRAMES - 1) / clip.duration);
  if (sourceFps > rate + 0.01) warnings.push(`Resampled from ${sourceFps.toFixed(1)} to ${rate.toFixed(1)} fps.`);
  const times = timeGrid(clip.duration, rate);
  const poses = times.map(time => {
    const pose = new Map(rig.bones.map(b => [b.id, structuredClone(b.restTransform)]));
    for (const { node, propertyName, sampler } of animated) pose.get(ids.get(node))[propertyName] = Array.from(sampler.evaluate(time));
    return pose;
  });
  return { rig, tracks: tracksFromPoses(rig, times, poses), duration: clip.duration, fps: (times.length - 1) / clip.duration, warnings };
}

export function turnMotion(motion, yawDeg) {
  if (!Number.isFinite(yawDeg)) throw new Error('Turn needs a number of degrees.');
  if (!yawDeg) return motion;
  return rotateMotion(motion, new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yawDeg * Math.PI / 180));
}

function rotateMotion(motion, q) {
  const turn = transform => ({
    ...transform,
    position: new T.Vector3().fromArray(transform.position).applyQuaternion(q).toArray(),
    quaternion: q.clone().multiply(new T.Quaternion().fromArray(transform.quaternion)).toArray()
  });
  const rootId = motion.rig.rootId;
  return { ...motion,
    rig: createRig(motion.rig.bones.map(b => b.id === rootId ? { ...b, restTransform: turn(b.restTransform) } : b)),
    tracks: motion.tracks.map(t => t.objectId !== rootId ? t :
      { ...t, keyframes: t.keyframes.map(k => ({ ...k, transform: turn(k.transform) })) }) };
}

// Compressed FBX arrays are inflated by the loader at whatever size they declare. Add the sizes up first.
const MAX_ARRAY_BYTES = 128 * 1024 * 1024, ITEM = { f: 4, i: 4, d: 8, l: 8, b: 1 };
const FIXED = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8 };
function checkFbxArrays(bytes, version) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), wide = version >= 7500, head = wide ? 25 : 13;
  const word = at => wide ? Number(view.getBigUint64(at, true)) : view.getUint32(at, true);
  let total = 0;
  const walk = (at, end, depth) => {
    need(depth <= 32, 'FBX: the node tree is too deep.');
    while (at + head <= end) {
      const next = word(at), count = word(at + (wide ? 8 : 4));
      if (!next) return; // null record closes a list
      need(next > at && next <= bytes.length, 'FBX: the file is damaged or truncated.');
      let p = at + head + bytes[at + head - 1];
      for (let k = 0; k < count; k++) {
        need(p < next, 'FBX: the file is damaged or truncated.');
        const type = String.fromCharCode(bytes[p++]);
        if (type in ITEM) {
          total += view.getUint32(p, true) * ITEM[type];
          need(total <= MAX_ARRAY_BYTES, 'FBX: the arrays unpack too large for this device (over 128 MiB).');
          p += 12 + view.getUint32(p + 8, true);
        } else if (type === 'S' || type === 'R') p += 4 + view.getUint32(p, true);
        else { need(type in FIXED, 'FBX: the file is damaged or uses an unknown value type.'); p += FIXED[type]; }
      }
      need(p <= next, 'FBX: the file is damaged or truncated.');
      walk(p, next, depth + 1);
      at = next;
    }
  };
  try { walk(27, bytes.length, 0); }
  catch (error) { throw error instanceof RangeError ? new Error('FBX: the file is damaged or truncated.') : error; }
}

// One number from the binary GlobalSettings, or the fallback when the file does not set it.
function fbxSetting(bytes, name, fallback) {
  const text = new TextDecoder('latin1').decode(bytes), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = text.indexOf('S' + String.fromCharCode(name.length) + '\0\0\0' + name);
  if (at < 0) return fallback;
  at += 5 + name.length;
  while (text[at] === 'S' && at + 5 <= bytes.length) at += 5 + view.getUint32(at + 1, true); // type strings
  if (text[at] === 'D' && at + 9 <= bytes.length) return view.getFloat64(at + 1, true);
  need(text[at] === 'I' && at + 5 <= bytes.length, 'FBX: unreadable setting ' + name + '.');
  return view.getInt32(at + 1, true);
}

// FBXLoader ignores the file's axis settings. Give the rotation into Y up, Z front.
// Absent settings mean the file already is.
function fbxRotation(bytes) {
  const rows = [['CoordAxis', 0], ['UpAxis', 1], ['FrontAxis', 2]].map(([name, fallback]) => {
    const axis = fbxSetting(bytes, name, fallback), sign = fbxSetting(bytes, name + 'Sign', 1);
    need([0, 1, 2].includes(axis) && Math.abs(sign) === 1, 'FBX: invalid axis settings.');
    return [0, 1, 2].map(k => k === axis ? sign : 0);
  });
  const m = new T.Matrix4().makeBasis(...rows.map(row => new T.Vector3(...row))).transpose();
  need(Math.abs(m.determinant() - 1) < 1e-6, 'FBX: mirrored or repeated axes are not supported.');
  return new T.Quaternion().setFromRotationMatrix(m);
}

async function loadFbx(bytes, { clip, fps, scale }) {
  need(Number.isFinite(scale) && scale > 0 && scale <= 1e6, 'Distance multiplier must be above zero.');
  need(starts(bytes, 'Kaydara FBX Binary'), 'FBX: only binary FBX is supported. This file is ASCII (text) or not FBX. Export it as binary FBX.');
  const version = bytes.length >= 27 ? new DataView(bytes.buffer, bytes.byteOffset).getUint32(23, true) : 0;
  need(version >= 7000 && version <= 7700, `FBX version ${version} is not supported. Export FBX 7100–7700.`);
  checkFbxArrays(bytes, version);
  const { FBXLoader } = await import('../vendor/three/examples/jsm/loaders/FBXLoader.js');
  // Motion only: never fetch a texture or other file that the FBX names.
  const manager = new T.LoadingManager().setURLModifier(url => /^(blob:|data:)/i.test(url) ? url : 'data:,');
  let group;
  try { group = new FBXLoader(manager).parse(bytes.slice().buffer, ''); }
  catch (error) { throw new Error('FBX: the file is damaged or uses something unsupported. ' + String(error.message).slice(0, 200)); }
  need(group.animations[clip], 'FBX: the file has no animation at that index.');
  const warnings = group.animations.length > 1 ? [`${group.animations.length} takes found. Only the first is loaded.`] : [];
  // FBXLoader hands back a lone top node as the scene itself; that node's own motion must be kept.
  const motion = motionFromObject(new T.Group().add(group), group.animations[clip], { fps, warnings });
  // UnitScaleFactor is centimetres per file unit. Scaling every translation resizes the whole skeleton.
  // Read from the bytes: FBXLoader loses it when the file has a single top node, as Sculta's own do.
  const metres = scale * (Number(fbxSetting(bytes, 'UnitScaleFactor', 1)) || 1) / 100;
  const resize = transform => ({ ...transform, position: transform.position.map(v => v * metres) });
  return rotateMotion({ ...motion,
    rig: createRig(motion.rig.bones.map(b => ({ ...b, restTransform: resize(b.restTransform) }))),
    tracks: motion.tracks.map(t => ({ ...t, keyframes: t.keyframes.map(k => ({ ...k, transform: resize(k.transform) })) })) }, fbxRotation(bytes));
}

export async function loadMotion(name, bytes, { scale = 1, up = 'Y', yaw = 0, clip = 0, fps } = {}) {
  need(bytes instanceof Uint8Array && bytes.length, 'The motion file is empty.');
  need(bytes.length <= MAX_BYTES, 'Motion files are limited to 25 MiB.');
  const format = detectFormat(name, bytes);
  rejectFormat(format, bytes);
  let motion;
  if (format === 'fbx') {
    motion = await loadFbx(bytes, { clip, fps, scale });
  } else if (format === 'bvh') {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Error('BVH: not UTF-8 text.'); }
    const group = parseBVH(text, { scale, up });
    motion = motionFromObject(group, group.animations[0], { fps });
  } else {
    const { warnings } = validateGltf(bytes);
    // GLTFLoader wants an ArrayBuffer of exactly the file.
    const gltf = await new GLTFLoader().parseAsync(bytes.slice().buffer, '');
    need(gltf.animations[clip], 'No animation at that index.');
    motion = motionFromObject(gltf.scene, gltf.animations[clip], { fps, warnings });
  }
  // Unit hint from the skeleton's own size; retargeting rescales by hip height either way.
  const ys = [...worldOf(motion.rig).positions.values()].map(p => p[1]);
  const height = Math.max(...ys) - Math.min(...ys);
  if (height > 10) motion.warnings.push(`Skeleton is ${height.toFixed(0)} units tall, probably centimetres (multiplier 0.01).`);
  return { ...turnMotion(motion, yaw), name, format };
}

