import * as T from '../vendor/three/build/three.module.js';

const axes = {
  X: new T.Vector3(1, 0, 0),
  Y: new T.Vector3(0, 1, 0),
  Z: new T.Vector3(0, 0, 1)
};

function requireBVH(ok, reason) {
  if (!ok) throw new Error('BVH: ' + reason);
}

// Single-root BVH, one row per sample. Distances are in source units times scale.
// Convert the source basis once at the root so child rotations stay local.
export function parseBVH(text, { scale = 1, up = 'Y' } = {}) {
  requireBVH(typeof text === 'string' && text.length <= 16 * 1024 * 1024, 'expected text up to 16 Mi characters');
  requireBVH(Number.isFinite(scale) && scale > 0 && scale <= 1e6, 'invalid scale');
  requireBVH(['X', 'Y', 'Z'].includes(up), 'expected X, Y or Z up');
  const basis = new T.Quaternion().setFromUnitVectors(axes[up], axes.Y);

  // Scan incrementally to avoid a second copy of every token on mobile.
  const tokens = /[{}]|[^\s{}]+/g;
  let line = 1;
  function next() {
    const start = tokens.lastIndex;
    const match = tokens.exec(text);
    requireBVH(match && match[0].length <= 128, 'missing or oversized token');
    for (let i = start; i < match.index; i++) {
      if (text[i] === '\n' || (text[i] === '\r' && text[i+1] !== '\n')) line++;
    }
    return match[0];
  }
  function expect(value) {
    requireBVH(next() === value, 'expected ' + value);
  }
  function number() {
    const token = next();
    const n = Number(token);
    requireBVH(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(token) &&
      Math.abs(n) <= 1e9, 'invalid or excessive number');
    return n;
  }

  function countToken() {
    const token = next();
    requireBVH(/^\d+$/.test(token), 'expected an unsigned integer count');
    return Number(token);
  }

  const names = new Set();
  const joints = [];
  function joint(depth, end = false) {
    requireBVH(depth <= 64 && names.size < 512, 'hierarchy limit exceeded');
    const bone = new T.Bone();
    bone.name = end ? 'EndSite_' + names.size : T.PropertyBinding.sanitizeNodeName(next());
    requireBVH(bone.name && !/[{}\x00-\x1f]/.test(bone.name) && !names.has(bone.name),
      'invalid or duplicate bone name');
    // GLTFLoader deduplicates against a plain object. The editor also inserts
    // a "Joint marker <name>" mesh for every bone before writing the GLB.
    requireBVH(!(bone.name in Object.prototype) &&
      !names.has('Joint_marker_' + bone.name) &&
      !(bone.name.startsWith('Joint_marker_') && names.has(bone.name.slice('Joint_marker_'.length))),
      'reserved or conflicting bone name');
    names.add(bone.name);
    expect('{');
    expect('OFFSET');
    bone.position.set(number(), number(), number()).multiplyScalar(scale);
    requireBVH(bone.position.length() <= 1e6, 'scaled offset exceeds 1 million units');
    if (end) {
      expect('}');
      return bone;
    }
    expect('CHANNELS');
    const count = countToken();
    requireBVH(count === 3 || count === 6, 'expected XYZ rotations with optional leading XYZ translation');
    const channels = Array.from({ length: count }, next);
    const valid = channels.every((c, i) => i < count - 3 ? /^[XYZ]position$/.test(c) : /^[XYZ]rotation$/.test(c));
    requireBVH(valid && new Set(channels).size === count, 'invalid or unsupported channels');
    joints.push({ bone, channels });
    let hasEnd = false;
    for (let tag = next(); tag !== '}'; tag = next()) {
      requireBVH(tag === 'JOINT' || tag === 'End', 'expected JOINT or End Site');
      requireBVH(!hasEnd && (tag !== 'End' || !bone.children.length), 'End Site must be the only child');
      hasEnd = tag === 'End';
      if (hasEnd) expect('Site');
      bone.add(joint(depth + 1, tag === 'End'));
    }
    return bone;
  }

  expect('HIERARCHY');
  expect('ROOT');
  const root = joint(0);
  expect('MOTION');
  expect('Frames:');
  const frames = countToken();
  expect('Frame');
  expect('Time:');
  const dt = number();
  requireBVH(Number.isInteger(frames) && frames > 0 && frames <= 100000 &&
    frames * joints.length <= 750000, 'invalid frame count or animation too large');
  requireBVH(dt >= 0.0001 && dt <= 60, 'invalid frame interval');

  requireBVH((frames - 1) * dt <= 3600, 'duration exceeds one hour');

  const times = Float32Array.from({ length: frames }, (_, i) => i * dt);
  const tracks = [];
  for (const j of joints) {
    j.rotations = new Float32Array(4 * frames);
    if (j.channels.length === 6) j.positions = new Float32Array(3 * frames);
  }
  const p = new T.Vector3(), q = new T.Quaternion(), turn = new T.Quaternion();
  for (let i = 0; i < frames; i++) {
    const previous = line;
    let row;
    for (const j of joints) {
      p.copy(j.bone.position);
      q.identity();
      for (const channel of j.channels) {
        const value = number();
        row ??= line;
        requireBVH(row > previous && line === row, 'wrong sample width at frame ' + i);
        const axis = axes[channel[0]];
        if (channel.endsWith('position')) p.addScaledVector(axis, value * scale);
        else {
          requireBVH(Math.abs(value) <= 1e6, 'rotation exceeds 1 million degrees');
          q.multiply(turn.setFromAxisAngle(axis, value * Math.PI / 180));
        }
      }
      requireBVH(p.length() <= 1e6, 'local translation exceeds 1 million units');
      if (j.bone === root) {
        p.applyQuaternion(basis);
        q.premultiply(basis);
      }
      if (j.positions) p.toArray(j.positions, 3 * i);
      q.toArray(j.rotations, 4 * i);
    }
  }
  requireBVH(!tokens.exec(text), 'trailing motion data');
  root.position.applyQuaternion(basis);
  root.quaternion.copy(basis);
  for (const { bone, rotations, positions } of joints) {
    if (positions) tracks.push(new T.VectorKeyframeTrack(bone.name + '.position', times, positions));
    tracks.push(new T.QuaternionKeyframeTrack(bone.name + '.quaternion', times, rotations));
  }
  const group = new T.Group();
  group.add(root);
  group.animations.push(new T.AnimationClip('BVH', times[frames - 1], tracks));
  group.updateMatrixWorld(true);
  return group;
}
