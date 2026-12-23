import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { GLTFExporter } from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { binaryFbx } from '../app/src/main/assets/js/binary-fbx.mjs';
import { exportAsciiFbx } from '../app/src/main/assets/js/fbx-export-core.mjs';
import { preflight, verifyBytes } from '../app/src/main/assets/js/preflight.mjs';
import { auditImportedPoseClip } from '../app/src/main/assets/js/skinned-clip-audit.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';
import {
  composeMatrix,
  multiply,
  invert,
  transformPoint,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatSlerp,
  worldPoseMatrices,
  inverseBindMatrices,
  validateSkinBinding
} from '../app/src/main/assets/js/rig-contract.mjs';
import {
  addHalfAngleFollower,
  bakeCorrectiveTracks,
  evaluateFollowerTransforms
} from '../app/src/main/assets/js/deform-correctives.mjs';
import {
  createFaceRigConfig,
  bakeFaceRigClip,
  evaluateFaceRigPose
} from '../app/src/main/assets/js/face-rig.mjs';
import {
  auditRobloxCompatibility,
  optimizeForRoblox
} from '../app/src/main/assets/js/roblox-optimize.mjs';

// ---------------------------------------------------------------------------
// Node polyfill for Three.js GLTFExporter / GLTFLoader when running headless
// ---------------------------------------------------------------------------
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    constructor() {
      this.result = null;
      this.onloadend = null;
      this.onload = null;
      this.onerror = null;
    }
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf;
        this.onload?.({ target: this });
        this.onloadend?.({ target: this });
      }, (err) => {
        this.error = err;
        this.onerror?.(err);
      });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        const b64 = Buffer.from(buf).toString('base64');
        const mime = blob.type || 'application/octet-stream';
        this.result = `data:${mime};base64,${b64}`;
        this.onload?.({ target: this });
        this.onloadend?.({ target: this });
      }, (err) => {
        this.error = err;
        this.onerror?.(err);
      });
    }
  };
}

// ---------------------------------------------------------------------------
// Independent GLB 2.0 binary chunk / JSON / accessor parser
// ---------------------------------------------------------------------------
const GLTF_COMPONENT_TYPES = Object.freeze({
  5120: { ctor: Int8Array, size: 1 },
  5121: { ctor: Uint8Array, size: 1 },
  5122: { ctor: Int16Array, size: 2 },
  5123: { ctor: Uint16Array, size: 2 },
  5125: { ctor: Uint32Array, size: 4 },
  5126: { ctor: Float32Array, size: 4 }
});

const GLTF_TYPE_COMPONENTS = Object.freeze({
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16
});

function parseGlbIndependent(input) {
  const bytes = input instanceof Uint8Array
    ? input
    : new Uint8Array(input);
  assert.ok(bytes.byteLength >= 20, 'GLB too short for header + first chunk');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  const length = dv.getUint32(8, true);
  assert.equal(magic, 0x46546C67, 'GLB magic must be 0x46546C67 ("glTF")');
  assert.equal(version, 2, 'GLB version must be 2');
  assert.equal(length, bytes.byteLength, 'GLB header length must equal actual byte length');

  let offset = 12;
  let json = null;
  let bin = null;
  const chunks = [];
  while (offset < bytes.byteLength) {
    assert.ok(offset + 8 <= bytes.byteLength, 'Truncated GLB chunk header');
    const chunkLength = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    assert.equal(chunkLength % 4, 0, 'GLB chunk length must be 4-byte aligned');
    assert.ok(offset + 8 + chunkLength <= bytes.byteLength, 'GLB chunk extends past EOF');
    const data = bytes.subarray(offset + 8, offset + 8 + chunkLength);
    chunks.push({ type: chunkType, length: chunkLength });
    if (chunkType === 0x4E4F534A) {
      assert.equal(json, null, 'Multiple JSON chunks in GLB');
      json = JSON.parse(new TextDecoder('utf-8').decode(data));
    } else if (chunkType === 0x004E4942) {
      assert.equal(bin, null, 'Multiple BIN chunks in GLB');
      bin = data;
    }
    offset += 8 + chunkLength;
  }
  assert.ok(json, 'GLB missing JSON chunk');
  assert.equal(json.asset?.version, '2.0', 'glTF asset.version must be 2.0');

  function readAccessor(accessorIndex) {
    const acc = json.accessors?.[accessorIndex];
    assert.ok(acc, `Missing accessor ${accessorIndex}`);
    const bv = json.bufferViews?.[acc.bufferView];
    assert.ok(bv, `Missing bufferView ${acc.bufferView} for accessor ${accessorIndex}`);
    assert.ok(bin, 'GLB missing BIN chunk for bufferView');
    const comp = GLTF_COMPONENT_TYPES[acc.componentType];
    assert.ok(comp, `Unsupported componentType ${acc.componentType}`);
    const nComp = GLTF_TYPE_COMPONENTS[acc.type];
    assert.ok(nComp, `Unsupported accessor type ${acc.type}`);
    const bvOffset = bv.byteOffset ?? 0;
    const accOffset = acc.byteOffset ?? 0;
    const start = bvOffset + accOffset;
    const elemBytes = comp.size * nComp;
    const stride = bv.byteStride ?? elemBytes;
    const needed = acc.count > 0 ? (acc.count - 1) * stride + elemBytes : 0;
    assert.ok(start >= 0 && start + needed <= bin.byteLength, `Accessor ${accessorIndex} out of BIN bounds`);
    assert.ok(accOffset + needed <= bv.byteLength, `Accessor ${accessorIndex} out of bufferView bounds`);

    const out = new comp.ctor(acc.count * nComp);
    const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    for (let i = 0; i < acc.count; i++) {
      const base = start + i * stride;
      for (let k = 0; k < nComp; k++) {
        const pos = base + k * comp.size;
        let val;
        switch (acc.componentType) {
          case 5120: val = bdv.getInt8(pos); break;
          case 5121: val = bdv.getUint8(pos); break;
          case 5122: val = bdv.getInt16(pos, true); break;
          case 5123: val = bdv.getUint16(pos, true); break;
          case 5125: val = bdv.getUint32(pos, true); break;
          case 5126: val = bdv.getFloat32(pos, true); break;
        }
        out[i * nComp + k] = val;
      }
    }
    return { accessor: acc, data: out, components: nComp, count: acc.count };
  }

  function buildParentMap() {
    const parents = new Map();
    (json.nodes ?? []).forEach((node, idx) => {
      for (const child of node.children ?? []) parents.set(child, idx);
    });
    return parents;
  }

  function nodeLocalMatrix(node) {
    if (Array.isArray(node.matrix)) {
      assert.equal(node.matrix.length, 16);
      return node.matrix.slice();
    }
    return composeMatrix({
      position: node.translation ?? [0, 0, 0],
      quaternion: node.rotation ?? [0, 0, 0, 1],
      scale: node.scale ?? [1, 1, 1]
    });
  }

  function nodeWorldMatrix(nodeIndex, overrides = null) {
    const parents = buildParentMap();
    const chain = [];
    let cur = nodeIndex;
    const seen = new Set();
    while (cur !== undefined) {
      assert.ok(!seen.has(cur), `Cycle in glTF node hierarchy at ${cur}`);
      seen.add(cur);
      chain.push(cur);
      cur = parents.get(cur);
    }
    chain.reverse();
    let m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    for (const ni of chain) {
      const ov = overrides?.get(ni);
      const local = ov ? composeMatrix(ov) : nodeLocalMatrix(json.nodes[ni]);
      m = multiply(m, local);
    }
    return m;
  }

  return {
    magic,
    version,
    length,
    chunks,
    json,
    bin,
    readAccessor,
    buildParentMap,
    nodeLocalMatrix,
    nodeWorldMatrix
  };
}

// ---------------------------------------------------------------------------
// Independent Binary FBX 7.4 parser
// ---------------------------------------------------------------------------
const FBX_MAGIC = 'Kaydara FBX Binary  \0\x1a\0';

function parseBinaryFbxIndependent(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  assert.ok(bytes.byteLength >= 27, 'Binary FBX too short for header');
  const magic = new TextDecoder('latin1').decode(bytes.subarray(0, 23));
  assert.equal(magic, FBX_MAGIC, 'Invalid FBX binary magic header');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint32(23, true);
  assert.equal(version, 7400, `Expected FBX binary version 7400, got ${version}`);

  let offset = 27;
  const td = new TextDecoder('utf-8');

  function readProperty() {
    assert.ok(offset < bytes.byteLength, 'Unexpected EOF reading FBX property tag');
    const tag = String.fromCharCode(bytes[offset++]);
    switch (tag) {
      case 'Y': { const v = dv.getInt16(offset, true); offset += 2; return v; }
      case 'C': { const v = bytes[offset++] !== 0; return v; }
      case 'I': { const v = dv.getInt32(offset, true); offset += 4; return v; }
      case 'F': { const v = dv.getFloat32(offset, true); offset += 4; return v; }
      case 'D': { const v = dv.getFloat64(offset, true); offset += 8; return v; }
      case 'L': { const v = dv.getBigInt64(offset, true); offset += 8; return v; }
      case 'S':
      case 'R': {
        const len = dv.getUint32(offset, true);
        offset += 4;
        assert.ok(offset + len <= bytes.byteLength, `FBX ${tag} property exceeds EOF`);
        const slice = bytes.subarray(offset, offset + len);
        offset += len;
        return tag === 'S' ? td.decode(slice) : slice;
      }
      case 'i':
      case 'f':
      case 'd':
      case 'l':
      case 'b':
      case 'c': {
        const arrLen = dv.getUint32(offset, true);
        const encoding = dv.getUint32(offset + 4, true);
        const compLen = dv.getUint32(offset + 8, true);
        offset += 12;
        assert.equal(encoding, 0, `Unsupported FBX array compression encoding ${encoding}`);
        assert.ok(offset + compLen <= bytes.byteLength, 'FBX array exceeds EOF');
        const raw = bytes.slice(offset, offset + compLen);
        offset += compLen;
        if (tag === 'i') return new Int32Array(raw.buffer, raw.byteOffset, arrLen);
        if (tag === 'f') return new Float32Array(raw.buffer, raw.byteOffset, arrLen);
        if (tag === 'd') return new Float64Array(raw.buffer, raw.byteOffset, arrLen);
        if (tag === 'l') return new BigInt64Array(raw.buffer, raw.byteOffset, arrLen);
        return raw;
      }
      default:
        throw new Error(`Unsupported FBX property tag "${tag}" at byte ${offset - 1}`);
    }
  }

  function readNode() {
    assert.ok(offset + 13 <= bytes.byteLength, 'Truncated FBX node header');
    const endOffset = dv.getUint32(offset, true);
    const numProperties = dv.getUint32(offset + 4, true);
    const propertyListLen = dv.getUint32(offset + 8, true);
    const nameLen = bytes[offset + 12];
    offset += 13;
    if (endOffset === 0 && numProperties === 0 && propertyListLen === 0 && nameLen === 0) {
      return null;
    }
    assert.ok(endOffset <= bytes.byteLength && endOffset >= offset, `Invalid FBX endOffset ${endOffset} at ${offset}`);
    const name = td.decode(bytes.subarray(offset, offset + nameLen));
    offset += nameLen;
    const propStart = offset;
    const props = [];
    for (let i = 0; i < numProperties; i++) props.push(readProperty());
    assert.equal(offset - propStart, propertyListLen, `FBX propertyListLen mismatch on node "${name}"`);
    const children = [];
    if (offset < endOffset) {
      while (offset < endOffset) {
        const child = readNode();
        if (!child) break;
        children.push(child);
      }
    }
    assert.equal(offset, endOffset, `FBX node "${name}" cursor ${offset} != endOffset ${endOffset}`);
    return { name, props, children };
  }

  const rootNodes = [];
  while (offset < bytes.byteLength) {
    const node = readNode();
    if (!node) break;
    rootNodes.push(node);
  }

  const find = (nodes, name) => nodes.find((n) => n.name === name);
  const findAll = (nodes, name) => nodes.filter((n) => n.name === name);

  return {
    magic,
    version,
    rootNodes,
    find: (name) => find(rootNodes, name),
    findChild: (parent, name) => find(parent?.children ?? [], name),
    findChildren: (parent, name) => findAll(parent?.children ?? [], name),
    splitName: (raw) => String(raw ?? '').split('\0\x01')[0]
  };
}

// ---------------------------------------------------------------------------
// Helper math + Three.js scene builders from Gap 5 fixtures
// ---------------------------------------------------------------------------
function maxMatrixDiff(a, b) {
  let max = 0;
  for (let i = 0; i < 16; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  return max;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function makeProceduralUv(positions) {
  const vCount = positions.length / 3;
  const uvs = new Float32Array(vCount * 2);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let v = 0; v < vCount; v++) {
    minX = Math.min(minX, positions[v * 3]);
    maxX = Math.max(maxX, positions[v * 3]);
    minY = Math.min(minY, positions[v * 3 + 1]);
    maxY = Math.max(maxY, positions[v * 3 + 1]);
  }
  const sx = Math.max(1e-4, maxX - minX);
  const sy = Math.max(1e-4, maxY - minY);
  for (let v = 0; v < vCount; v++) {
    uvs[v * 2] = (positions[v * 3] - minX) / sx;
    uvs[v * 2 + 1] = (positions[v * 3 + 1] - minY) / sy;
  }
  return uvs;
}

function buildThreeSceneFromFixture(fixture, options = {}) {
  const { name = fixture.name, rig = fixture.rig, binding = fixture.binding, mesh = fixture.mesh, tracks = [], clipName = `${name}_Clip`, materialOpts = {} } = options;
  const root = new T.Group();
  root.name = `${name}_Root`;

  const geom = new T.BufferGeometry();
  geom.setAttribute('position', new T.BufferAttribute(new Float32Array(mesh.positions), 3));
  geom.setIndex(new T.BufferAttribute(new Uint32Array(mesh.indices), 1));
  const uv = mesh.uv ? new Float32Array(mesh.uv) : makeProceduralUv(mesh.positions);
  geom.setAttribute('uv', new T.BufferAttribute(uv, 2));
  geom.computeVertexNormals();

  // Remap binding indices if boneIds order differs from rig.bones
  const stride = binding.influencesPerVertex;
  const vCount = binding.vertexCount;
  const rigIdxMap = new Map(rig.bones.map((b, i) => [b.id, i]));
  const remappedIdx = new Uint16Array(vCount * stride);
  const remappedW = new Float32Array(binding.weights);
  for (let i = 0; i < vCount * stride; i++) {
    const bid = binding.boneIds[binding.indices[i]];
    remappedIdx[i] = rigIdxMap.get(bid) ?? 0;
  }
  geom.setAttribute('skinIndex', new T.Uint16BufferAttribute(remappedIdx, stride));
  geom.setAttribute('skinWeight', new T.Float32BufferAttribute(remappedW, stride));

  const mat = new T.MeshStandardMaterial({
    name: materialOpts.name ?? `${name}_Mat`,
    color: new T.Color().fromArray(materialOpts.color ?? [0.72, 0.56, 0.44]),
    roughness: materialOpts.roughness ?? 0.65,
    metalness: materialOpts.metalness ?? 0.1
  });

  const skinned = new T.SkinnedMesh(geom, mat);
  skinned.name = `${name}_Mesh`;
  root.add(skinned);

  const boneMap = new Map();
  const orderedBones = [];
  for (const b of rig.bones) {
    const tb = new T.Bone();
    tb.name = b.name;
    tb.userData.scultaBoneId = b.id;
    tb.position.fromArray(b.restTransform.position);
    tb.quaternion.fromArray(b.restTransform.quaternion);
    tb.scale.fromArray(b.restTransform.scale);
    boneMap.set(b.id, tb);
    orderedBones.push(tb);
  }
  for (const b of rig.bones) {
    const tb = boneMap.get(b.id);
    if (b.parentId && boneMap.has(b.parentId)) boneMap.get(b.parentId).add(tb);
    else skinned.add(tb);
  }
  root.updateMatrixWorld(true);
  skinned.bind(new T.Skeleton(orderedBones));

  const clips = [];
  if (tracks.length > 0) {
    const tTracks = [];
    let duration = 0;
    for (const tr of tracks) {
      const tb = boneMap.get(tr.objectId);
      if (!tb || !tr.keyframes?.length) continue;
      const times = tr.keyframes.map((k) => k.time);
      duration = Math.max(duration, times.at(-1));
      tTracks.push(new T.VectorKeyframeTrack(`${tb.uuid}.position`, times, tr.keyframes.flatMap((k) => k.transform.position)));
      tTracks.push(new T.QuaternionKeyframeTrack(`${tb.uuid}.quaternion`, times, tr.keyframes.flatMap((k) => k.transform.quaternion)));
      tTracks.push(new T.VectorKeyframeTrack(`${tb.uuid}.scale`, times, tr.keyframes.flatMap((k) => k.transform.scale)));
    }
    if (tTracks.length > 0 && duration > 0) {
      clips.push(new T.AnimationClip(clipName, duration, tTracks));
    }
  }

  return { root, skinned, boneMap, orderedBones, uv, clips };
}

function makeSimpleRotTrack(rig, boneId, axis, anglesDeg, times) {
  const bone = rig.bones.find((b) => b.id === boneId);
  assert.ok(bone, `Bone ${boneId} missing from rig`);
  return {
    objectId: boneId,
    keyframes: times.map((t, i) => ({
      time: t,
      transform: {
        position: [...bone.restTransform.position],
        quaternion: quatNormalize(quatMultiply(bone.restTransform.quaternion, quatFromAxisAngle(axis, (anglesDeg[i] * Math.PI) / 180))),
        scale: [...bone.restTransform.scale]
      }
    }))
  };
}

function sampleGlbAnimation(parsed, animIndex, time) {
  const anim = parsed.json.animations[animIndex];
  assert.ok(anim, `Missing animation ${animIndex}`);
  const overrides = new Map();
  const getOv = (ni) => {
    if (!overrides.has(ni)) {
      const n = parsed.json.nodes[ni];
      overrides.set(ni, {
        position: (n.translation ?? [0, 0, 0]).slice(),
        quaternion: (n.rotation ?? [0, 0, 0, 1]).slice(),
        scale: (n.scale ?? [1, 1, 1]).slice()
      });
    }
    return overrides.get(ni);
  };
  for (const ch of anim.channels) {
    const smp = anim.samplers[ch.sampler];
    const times = parsed.readAccessor(smp.input).data;
    const values = parsed.readAccessor(smp.output);
    const width = values.components;
    let i0 = 0;
    let i1 = 0;
    let alpha = 0;
    if (time <= times[0]) {
      i0 = i1 = 0;
    } else if (time >= times[times.length - 1]) {
      i0 = i1 = times.length - 1;
    } else {
      for (let i = 0; i < times.length - 1; i++) {
        if (time >= times[i] && time <= times[i + 1]) {
          i0 = i;
          i1 = i + 1;
          const span = times[i + 1] - times[i];
          alpha = span > 0 ? (time - times[i]) / span : 0;
          break;
        }
      }
    }
    const v0 = Array.from(values.data.subarray(i0 * width, (i0 + 1) * width));
    const v1 = Array.from(values.data.subarray(i1 * width, (i1 + 1) * width));
    const ov = getOv(ch.target.node);
    if (ch.target.path === 'translation') {
      ov.position = v0.map((a, k) => a + (v1[k] - a) * alpha);
    } else if (ch.target.path === 'scale') {
      ov.scale = v0.map((a, k) => a + (v1[k] - a) * alpha);
    } else if (ch.target.path === 'rotation') {
      ov.quaternion = quatSlerp(v0, v1, alpha);
    }
  }
  return overrides;
}

function skinPositionsFromGlb(parsed, meshNodeIndex, animOverrides = null) {
  const node = parsed.json.nodes[meshNodeIndex];
  const skin = parsed.json.skins[node.skin];
  const prim = parsed.json.meshes[node.mesh].primitives[0];
  const pos = parsed.readAccessor(prim.attributes.POSITION);
  const joints = parsed.readAccessor(prim.attributes.JOINTS_0);
  const weights = parsed.readAccessor(prim.attributes.WEIGHTS_0);
  const ibmRaw = parsed.readAccessor(skin.inverseBindMatrices).data;
  const skinMats = skin.joints.map((jointNodeIdx, j) => {
    const world = parsed.nodeWorldMatrix(jointNodeIdx, animOverrides);
    const ibm = Array.from(ibmRaw.subarray(j * 16, j * 16 + 16));
    return multiply(world, ibm);
  });
  const out = new Float32Array(pos.count * 3);
  for (let v = 0; v < pos.count; v++) {
    const p = [pos.data[v * 3], pos.data[v * 3 + 1], pos.data[v * 3 + 2]];
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights.data[v * 4 + k];
      if (w <= 0) continue;
      const tp = transformPoint(skinMats[joints.data[v * 4 + k]], p);
      x += tp[0] * w;
      y += tp[1] * w;
      z += tp[2] * w;
    }
    out[v * 3] = x;
    out[v * 3 + 1] = y;
    out[v * 3 + 2] = z;
  }
  return out;
}

function verifyGlbSkinRigIntegrity(parsed, expectedRig, expectedClipName, expectedMat, opts = {}) {
  assert.ok(parsed.json.skins?.length === 1, 'Expected 1 skin in GLB');
  assert.ok(parsed.json.meshes?.length === 1, 'Expected 1 mesh in GLB');
  const skin = parsed.json.skins[0];
  assert.equal(skin.joints.length, expectedRig.bones.length, 'GLB joint count must match rig');

  // Verify stable bone names and parent hierarchy
  const nodeName = (idx) => parsed.json.nodes[idx]?.name;
  const parents = parsed.buildParentMap();
  const jointNodeByName = new Map(skin.joints.map((ni) => [nodeName(ni), ni]));
  for (const b of expectedRig.bones) {
    assert.ok(jointNodeByName.has(b.name), `Missing bone "${b.name}" in exported GLB`);
    if (b.parentId) {
      const parentBone = expectedRig.bones.find((pb) => pb.id === b.parentId);
      const actualParentIdx = parents.get(jointNodeByName.get(b.name));
      assert.equal(nodeName(actualParentIdx), parentBone.name, `Bone "${b.name}" parent mismatch in GLB`);
    }
  }

  // Verify inverse bind matrices: worldRest * IBM ≈ I
  const ibmRaw = parsed.readAccessor(skin.inverseBindMatrices).data;
  assert.equal(ibmRaw.length, skin.joints.length * 16);
  let maxIbmErr = 0;
  for (let j = 0; j < skin.joints.length; j++) {
    const worldRest = parsed.nodeWorldMatrix(skin.joints[j]);
    const ibm = Array.from(ibmRaw.subarray(j * 16, j * 16 + 16));
    const prod = multiply(worldRest, ibm);
    maxIbmErr = Math.max(maxIbmErr, maxMatrixDiff(prod, IDENTITY));
  }
  assert.ok(maxIbmErr < 1e-4, `worldRest * IBM diverged from identity: maxErr=${maxIbmErr}`);

  // Verify 4-slot normalized nonnegative finite skin weights
  const prim = parsed.json.meshes[0].primitives[0];
  const joints = parsed.readAccessor(prim.attributes.JOINTS_0);
  const weights = parsed.readAccessor(prim.attributes.WEIGHTS_0);
  const uv = parsed.readAccessor(prim.attributes.TEXCOORD_0);
  assert.equal(joints.components, 4, 'JOINTS_0 must have 4 slots');
  assert.equal(weights.components, 4, 'WEIGHTS_0 must have 4 slots');
  assert.ok(uv.count > 0 && Array.from(uv.data).every(Number.isFinite), 'TEXCOORD_0 must be preserved and finite');
  let maxWeightDrift = 0;
  let maxRigidInfluences = 0;
  for (let v = 0; v < weights.count; v++) {
    let sum = 0;
    let active = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights.data[v * 4 + k];
      const ji = joints.data[v * 4 + k];
      assert.ok(Number.isFinite(w) && w >= 0, `Invalid GLB weight ${w} at v=${v} k=${k}`);
      assert.ok(ji >= 0 && ji < skin.joints.length, `Out-of-range GLB joint ${ji} at v=${v}`);
      if (w > 1e-6) active++;
      sum += w;
    }
    maxWeightDrift = Math.max(maxWeightDrift, Math.abs(sum - 1));
    maxRigidInfluences = Math.max(maxRigidInfluences, active);
  }
  assert.ok(maxWeightDrift < 1e-4, `GLB skin weights drift from 1: ${maxWeightDrift}`);
  if (opts.expectRigid) {
    assert.equal(maxRigidInfluences, 1, 'Rigid humanoid must have exactly 1 positive influence per vertex');
  }

  // Verify material preservation
  if (expectedMat) {
    const mat = parsed.json.materials?.[prim.material];
    assert.ok(mat, 'GLB missing material');
    assert.equal(mat.name, expectedMat.name);
    assert.ok(Math.abs((mat.pbrMetallicRoughness?.roughnessFactor ?? 1) - expectedMat.roughness) < 1e-4);
    assert.ok(Math.abs((mat.pbrMetallicRoughness?.metallicFactor ?? 0) - expectedMat.metalness) < 1e-4);
  }

  // Verify animation clips exist
  if (expectedClipName) {
    assert.ok(parsed.json.animations?.length >= 1, 'GLB missing animation');
    assert.equal(parsed.json.animations[0].name, expectedClipName);
  }

  return { maxIbmErr, maxWeightDrift, jointCount: skin.joints.length, vertexCount: weights.count, maxRigidInfluences };
}

function verifyBinaryFbxIntegrity(fbxBytes, expectedRig, expectedClipName, expectedVertexCount, opts = {}) {
  const fbx = parseBinaryFbxIndependent(fbxBytes);
  const objects = fbx.find('Objects');
  const connections = fbx.find('Connections');
  const defs = fbx.find('Definitions');
  assert.ok(objects && connections && defs, 'FBX missing Objects, Connections, or Definitions');

  const defCount = defs.children.find((c) => c.name === 'Count')?.props[0];
  assert.equal(defCount, objects.children.length, 'FBX Definitions.Count must equal Objects child count');

  // Index all object IDs
  const byId = new Map();
  for (const obj of objects.children) {
    const id = obj.props[0];
    byId.set(id, obj);
  }
  // Check every connection target exists or is root 0n
  for (const c of connections.children) {
    const childId = c.props[1];
    const parentId = c.props[2];
    assert.ok(childId === 0n || byId.has(childId), `Dangling FBX child connection ${childId}`);
    assert.ok(parentId === 0n || byId.has(parentId), `Dangling FBX parent connection ${parentId}`);
  }

  // Check bone hierarchy & names
  const limbNodes = objects.children.filter((o) => o.name === 'Model' && o.props[2] === 'LimbNode');
  assert.equal(limbNodes.length, expectedRig.bones.length, 'FBX LimbNode count must match rig');
  const limbNames = new Set(limbNodes.map((n) => fbx.splitName(n.props[1])));
  for (const b of expectedRig.bones) {
    const expected = b.name.slice(0, 60); // binary-fbx clean() slices to 60 chars
    assert.ok(limbNames.has(expected), `Missing bone "${expected}" in binary FBX`);
  }

  // Check Clusters + weights sum across all clusters
  const clusters = objects.children.filter((o) => o.name === 'Deformer' && o.props[2] === 'Cluster');
  assert.equal(clusters.length, expectedRig.bones.length, 'FBX Cluster count must match bone count');
  const vSum = new Float64Array(expectedVertexCount);
  const vCountInf = new Uint16Array(expectedVertexCount);
  let maxBindErr = 0;
  for (const cl of clusters) {
    const idxs = fbx.findChild(cl, 'Indexes')?.props[0];
    const ws = fbx.findChild(cl, 'Weights')?.props[0];
    assert.equal(idxs.length, ws.length, 'FBX Cluster Indexes/Weights length mismatch');
    for (let i = 0; i < idxs.length; i++) {
      const vi = idxs[i];
      const w = ws[i];
      assert.ok(vi >= 0 && vi < expectedVertexCount, `FBX Cluster index out of bounds: ${vi}`);
      assert.ok(Number.isFinite(w) && w > 0, `FBX Cluster invalid weight: ${w}`);
      vSum[vi] += w;
      vCountInf[vi]++;
    }
    const tr = Array.from(fbx.findChild(cl, 'Transform').props[0]);
    const trLink = Array.from(fbx.findChild(cl, 'TransformLink').props[0]);
    const trAssoc = Array.from(fbx.findChild(cl, 'TransformAssociateModel').props[0]);
    const reconstructedAssoc = multiply(trLink, tr);
    maxBindErr = Math.max(maxBindErr, maxMatrixDiff(reconstructedAssoc, trAssoc));
  }
  assert.ok(maxBindErr < 1e-4, `FBX TransformLink * Transform != TransformAssociateModel: ${maxBindErr}`);

  let maxWeightDrift = 0;
  let maxInfluences = 0;
  for (let v = 0; v < expectedVertexCount; v++) {
    assert.ok(vCountInf[v] >= 1, `FBX vertex ${v} is unassigned`);
    maxInfluences = Math.max(maxInfluences, vCountInf[v]);
    maxWeightDrift = Math.max(maxWeightDrift, Math.abs(vSum[v] - 1));
  }
  assert.ok(maxInfluences <= 4, `FBX vertex exceeds 4 influences: ${maxInfluences}`);
  assert.ok(maxWeightDrift < 1e-4, `FBX skin weight sum drift: ${maxWeightDrift}`);
  if (opts.expectRigid) {
    assert.equal(maxInfluences, 1, 'FBX rigid humanoid must have 1 influence per vertex');
  }

  // Check BindPose
  const bindPose = objects.children.find((o) => o.name === 'Pose' && o.props[2] === 'BindPose');
  assert.ok(bindPose, 'FBX missing BindPose');
  const poseNodes = fbx.findChildren(bindPose, 'PoseNode');
  const nb = fbx.findChild(bindPose, 'NbPoseNodes')?.props[0];
  assert.equal(nb, poseNodes.length, 'FBX NbPoseNodes mismatch');

  // Check UV layer exists
  const geo = objects.children.find((o) => o.name === 'Geometry' && o.props[2] === 'Mesh');
  assert.ok(geo, 'FBX missing Mesh Geometry');
  const uvLayer = fbx.findChild(geo, 'LayerElementUV');
  assert.ok(uvLayer, 'FBX missing LayerElementUV');
  const uvArr = fbx.findChild(uvLayer, 'UV')?.props[0];
  assert.equal(uvArr.length, expectedVertexCount * 2, 'FBX UV count mismatch');
  assert.ok(Array.from(uvArr).every(Number.isFinite), 'FBX UV contains non-finite values');

  // Check AnimationStack / strictly increasing KeyTime / finite KeyValueFloat
  let curveCount = 0;
  if (expectedClipName) {
    const stacks = objects.children.filter((o) => o.name === 'AnimationStack');
    assert.ok(stacks.some((s) => fbx.splitName(s.props[1]) === expectedClipName), `FBX missing AnimationStack "${expectedClipName}"`);
    const curves = objects.children.filter((o) => o.name === 'AnimationCurve');
    assert.ok(curves.length > 0, 'FBX missing AnimationCurve nodes');
    curveCount = curves.length;
    for (const crv of curves) {
      const kt = fbx.findChild(crv, 'KeyTime')?.props[0];
      const kv = fbx.findChild(crv, 'KeyValueFloat')?.props[0];
      assert.equal(kt.length, kv.length, 'FBX KeyTime/KeyValueFloat length mismatch');
      for (let i = 0; i < kt.length; i++) {
        if (i > 0) assert.ok(kt[i] > kt[i - 1], 'FBX KeyTime must be strictly increasing');
        assert.ok(Number.isFinite(kv[i]), 'FBX KeyValueFloat contains non-finite value');
      }
    }
  }

  return {
    boneCount: limbNodes.length,
    clusterCount: clusters.length,
    poseNodeCount: poseNodes.length,
    curveCount,
    maxBindErr,
    maxWeightDrift,
    maxInfluences,
    byteLength: fbxBytes.byteLength
  };
}

function evalFbxBoneWorldMatrix(fbx, modelNode, timeSec, parentMap, byId, curveByNodeProp) {
  const chain = [];
  let cur = modelNode.props[0];
  while (cur && cur !== 0n) {
    const node = byId.get(cur);
    if (!node) break;
    chain.push(node);
    cur = parentMap.get(cur) ?? 0n;
  }
  chain.reverse();
  const sampleProp = (nodeId, propName, fallback) => {
    const cnode = curveByNodeProp.get(`${nodeId}:${propName}`);
    if (!cnode) return fallback;
    const out = [...fallback];
    for (let i = 0; i < 3; i++) {
      const curve = cnode['XYZ'[i]];
      if (!curve) continue;
      const tickTarget = BigInt(Math.round(timeSec * 46186158000));
      const kt = curve.times;
      const kv = curve.values;
      if (tickTarget <= kt[0]) { out[i] = kv[0]; continue; }
      if (tickTarget >= kt[kt.length - 1]) { out[i] = kv[kv.length - 1]; continue; }
      for (let k = 0; k < kt.length - 1; k++) {
        if (tickTarget >= kt[k] && tickTarget <= kt[k + 1]) {
          const span = Number(kt[k + 1] - kt[k]);
          const alpha = span > 0 ? Number(tickTarget - kt[k]) / span : 0;
          out[i] = kv[k] + (kv[k + 1] - kv[k]) * alpha;
          break;
        }
      }
    }
    return out;
  };

  let world = IDENTITY;
  for (const node of chain) {
    const p70 = fbx.findChild(node, 'Properties70');
    const getP = (key, def) => {
      const p = p70?.children.find((c) => c.name === 'P' && c.props[0] === key);
      return p ? [p.props[4], p.props[5], p.props[6]] : def;
    };
    const t = sampleProp(node.props[0], 'Lcl Translation', getP('Lcl Translation', [0, 0, 0]));
    const rDeg = sampleProp(node.props[0], 'Lcl Rotation', getP('Lcl Rotation', [0, 0, 0]));
    const s = sampleProp(node.props[0], 'Lcl Scaling', getP('Lcl Scaling', [1, 1, 1]));
    // binary-fbx encodes Euler ZYX (FBX default eEulerXYZ)
    const e = new T.Euler(
      T.MathUtils.degToRad(rDeg[0]),
      T.MathUtils.degToRad(rDeg[1]),
      T.MathUtils.degToRad(rDeg[2]),
      'ZYX'
    );
    const q = new T.Quaternion().setFromEuler(e);
    const local = composeMatrix({ position: t, quaternion: q.toArray(), scale: s });
    world = multiply(world, local);
  }
  return world;
}

function measureFbxVsLivePoseParity(fbxBytes, liveMesh, liveRig, liveBinding, liveTracks, sampleTime, opts = {}) {
  const fbx = parseBinaryFbxIndependent(fbxBytes);
  const objects = fbx.find('Objects');
  const connections = fbx.find('Connections');
  const byId = new Map(objects.children.map((o) => [o.props[0], o]));
  const parentMap = new Map();
  const curveNodeTarget = new Map(); // curveNodeId -> { modelId, propName }
  const curveByNodeProp = new Map(); // `${modelId}:${propName}` -> { X, Y, Z }
  for (const c of connections.children) {
    const type = c.props[0];
    const childId = c.props[1];
    const parentId = c.props[2];
    const prop = c.props[3];
    if (type === 'OO') {
      const child = byId.get(childId);
      const parent = byId.get(parentId);
      if (child?.name === 'Model' && parent?.name === 'Model') parentMap.set(childId, parentId);
    } else if (type === 'OP') {
      const child = byId.get(childId);
      const parent = byId.get(parentId);
      if (child?.name === 'AnimationCurveNode' && parent?.name === 'Model') {
        curveNodeTarget.set(childId, { modelId: parentId, propName: prop });
      }
      if (child?.name === 'AnimationCurve' && parent?.name === 'AnimationCurveNode') {
        const tgt = curveNodeTarget.get(parentId);
        if (tgt && prop?.startsWith('d|')) {
          const key = `${tgt.modelId}:${tgt.propName}`;
          if (!curveByNodeProp.has(key)) curveByNodeProp.set(key, {});
          curveByNodeProp.get(key)[prop.slice(2)] = {
            times: fbx.findChild(child, 'KeyTime').props[0],
            values: fbx.findChild(child, 'KeyValueFloat').props[0]
          };
        }
      }
    }
  }

  // Evaluate FBX posed vertices via Cluster skinning
  const clusters = objects.children.filter((o) => o.name === 'Deformer' && o.props[2] === 'Cluster');
  const geo = objects.children.find((o) => o.name === 'Geometry' && o.props[2] === 'Mesh');
  const verts = fbx.findChild(geo, 'Vertices').props[0];
  const vCount = verts.length / 3;
  const out = new Float64Array(vCount * 3);

  const axis = opts.axis ?? 'Y';
  const scale = opts.scale ?? 1;
  const basisMat = new T.Matrix4().compose(
    new T.Vector3(),
    new T.Quaternion().setFromEuler(new T.Euler(axis === 'Z' ? Math.PI / 2 : 0, 0, 0)),
    new T.Vector3(scale, scale, scale)
  ).elements;

  for (const cl of clusters) {
    const clId = cl.props[0];
    // Find linked LimbNode via OO connection child=boneId, parent=clId
    const boneLink = connections.children.find((c) => c.props[0] === 'OO' && c.props[2] === clId);
    const boneNode = byId.get(boneLink.props[1]);
    const boneWorld = evalFbxBoneWorldMatrix(fbx, boneNode, sampleTime, parentMap, byId, curveByNodeProp);
    const tr = Array.from(fbx.findChild(cl, 'Transform').props[0]);
    const skinMat = multiply(boneWorld, tr);
    const idxs = fbx.findChild(cl, 'Indexes').props[0];
    const ws = fbx.findChild(cl, 'Weights').props[0];
    for (let i = 0; i < idxs.length; i++) {
      const vi = idxs[i];
      const w = ws[i];
      const tp = transformPoint(skinMat, [verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2]]);
      out[vi * 3] += tp[0] * w;
      out[vi * 3 + 1] += tp[1] * w;
      out[vi * 3 + 2] += tp[2] * w;
    }
  }

  // Evaluate live LBS at sampleTime
  const poseMap = new Map();
  for (const tr of liveTracks) {
    const kfs = tr.keyframes;
    let p;
    if (sampleTime <= kfs[0].time) p = kfs[0].transform;
    else if (sampleTime >= kfs.at(-1).time) p = kfs.at(-1).transform;
    else {
      for (let i = 0; i < kfs.length - 1; i++) {
        if (sampleTime >= kfs[i].time && sampleTime <= kfs[i + 1].time) {
          const a = (sampleTime - kfs[i].time) / (kfs[i + 1].time - kfs[i].time);
          p = {
            position: kfs[i].transform.position.map((v, j) => v + (kfs[i + 1].transform.position[j] - v) * a),
            quaternion: quatSlerp(kfs[i].transform.quaternion, kfs[i + 1].transform.quaternion, a),
            scale: kfs[i].transform.scale.map((v, j) => v + (kfs[i + 1].transform.scale[j] - v) * a)
          };
          break;
        }
      }
    }
    poseMap.set(tr.objectId, p);
  }
  const liveWorld = worldPoseMatrices(liveRig, poseMap);
  const liveIbm = inverseBindMatrices(liveRig);
  const liveIdx = new Map(liveRig.bones.map((b, i) => [b.id, i]));
  const liveSkin = liveBinding.boneIds.map((id) => {
    const bi = liveIdx.get(id);
    return multiply(liveWorld[bi], liveIbm[bi]);
  });

  let maxErr = 0;
  for (let v = 0; v < vCount; v++) {
    const base = v * liveBinding.influencesPerVertex;
    const p = [liveMesh.positions[v * 3], liveMesh.positions[v * 3 + 1], liveMesh.positions[v * 3 + 2]];
    let lx = 0, ly = 0, lz = 0;
    for (let k = 0; k < liveBinding.influencesPerVertex; k++) {
      const w = liveBinding.weights[base + k];
      if (w <= 0) continue;
      const tp = transformPoint(liveSkin[liveBinding.indices[base + k]], p);
      lx += tp[0] * w; ly += tp[1] * w; lz += tp[2] * w;
    }
    const expected = transformPoint(basisMat, [lx, ly, lz]);
    const err = Math.hypot(out[v * 3] - expected[0], out[v * 3 + 1] - expected[1], out[v * 3 + 2] - expected[2]);
    if (err > maxErr) maxErr = err;
  }
  return maxErr;
}

function measureGlbVsLivePoseParity(parsed, liveMesh, liveRig, liveBinding, liveTracks, sampleTime) {
  const meshNodeIdx = parsed.json.nodes.findIndex((n) => n.mesh !== undefined);
  const animOverrides = sampleGlbAnimation(parsed, 0, sampleTime);
  const glbPos = skinPositionsFromGlb(parsed, meshNodeIdx, animOverrides);

  const poseMap = new Map();
  for (const tr of liveTracks) {
    const kfs = tr.keyframes;
    let p;
    if (sampleTime <= kfs[0].time) p = kfs[0].transform;
    else if (sampleTime >= kfs.at(-1).time) p = kfs.at(-1).transform;
    else {
      for (let i = 0; i < kfs.length - 1; i++) {
        if (sampleTime >= kfs[i].time && sampleTime <= kfs[i + 1].time) {
          const a = (sampleTime - kfs[i].time) / (kfs[i + 1].time - kfs[i].time);
          p = {
            position: kfs[i].transform.position.map((v, j) => v + (kfs[i + 1].transform.position[j] - v) * a),
            quaternion: quatSlerp(kfs[i].transform.quaternion, kfs[i + 1].transform.quaternion, a),
            scale: kfs[i].transform.scale.map((v, j) => v + (kfs[i + 1].transform.scale[j] - v) * a)
          };
          break;
        }
      }
    }
    poseMap.set(tr.objectId, p);
  }
  const liveWorld = worldPoseMatrices(liveRig, poseMap);
  const liveIbm = inverseBindMatrices(liveRig);
  const liveIdx = new Map(liveRig.bones.map((b, i) => [b.id, i]));
  const liveSkin = liveBinding.boneIds.map((id) => {
    const bi = liveIdx.get(id);
    return multiply(liveWorld[bi], liveIbm[bi]);
  });

  let maxErr = 0;
  for (let v = 0; v < liveBinding.vertexCount; v++) {
    const base = v * liveBinding.influencesPerVertex;
    const p = [liveMesh.positions[v * 3], liveMesh.positions[v * 3 + 1], liveMesh.positions[v * 3 + 2]];
    let lx = 0, ly = 0, lz = 0;
    for (let k = 0; k < liveBinding.influencesPerVertex; k++) {
      const w = liveBinding.weights[base + k];
      if (w <= 0) continue;
      const tp = transformPoint(liveSkin[liveBinding.indices[base + k]], p);
      lx += tp[0] * w; ly += tp[1] * w; lz += tp[2] * w;
    }
    const err = Math.hypot(glbPos[v * 3] - lx, glbPos[v * 3 + 1] - ly, glbPos[v * 3 + 2] - lz);
    if (err > maxErr) maxErr = err;
  }
  return maxErr;
}

async function roundTripGlb(scene) {
  const exporter = new GLTFExporter();
  const ab = await exporter.parseAsync(scene.root, { binary: true, animations: scene.clips });
  const bytes = new Uint8Array(ab);
  // Independent parser + repo verifyBytes
  const parsed = parseGlbIndependent(bytes);
  verifyBytes(bytes, 'glb');
  // Three.js GLTFLoader readback
  const loader = new GLTFLoader();
  const loaded = await loader.parseAsync(ab, '');
  let loadedSkinned = null;
  loaded.scene.traverse((o) => { if (o.isSkinnedMesh) loadedSkinned = o; });
  assert.ok(loadedSkinned, 'GLTFLoader must recover SkinnedMesh');
  return { bytes, parsed, loaded, loadedSkinned };
}

// ---------------------------------------------------------------------------
// G5.15 Archetype round-trip tests
// ---------------------------------------------------------------------------

test('G5.15 blocky humanoid (rigid weights + moving backpack): GLB & binary FBX round-trip', async () => {
  const fixtures = getGap5Fixtures();
  const fx = fixtures.blockyHumanoid;
  const tracks = [
    makeSimpleRotTrack(fx.rig, 'torso', [0, 1, 0], [0, 35, 0], [0, 0.5, 1.0]),
    makeSimpleRotTrack(fx.rig, 'arm.L', [1, 0, 0], [0, -70, 0], [0, 0.5, 1.0]),
    makeSimpleRotTrack(fx.rig, 'pack', [1, 0, 0], [0, 20, 0], [0, 0.5, 1.0])
  ];
  const mat = { name: 'BlockyPlastic', color: [0.2, 0.5, 0.85], roughness: 0.4, metalness: 0.05 };
  const scene = buildThreeSceneFromFixture(fx, { tracks, clipName: 'WavePack', materialOpts: mat });

  const { parsed, loaded, loadedSkinned, bytes: glbBytes } = await roundTripGlb(scene);
  const glbMetrics = verifyGlbSkinRigIntegrity(parsed, fx.rig, 'WavePack', mat, { expectRigid: true });
  const glbPoseErr = measureGlbVsLivePoseParity(parsed, fx.mesh, fx.rig, fx.binding, tracks, 0.5);
  assert.ok(glbPoseErr < 1e-4, `blockyHumanoid GLB pose parity err=${glbPoseErr}`);

  // Confirm backpack vertices follow moving backpack bone rigidly
  const packSeg = fx.segments.find((s) => s.boneId === 'pack');
  const meshNodeIdx = parsed.json.nodes.findIndex((n) => n.mesh !== undefined);
  const restPos = skinPositionsFromGlb(parsed, meshNodeIdx, null);
  const animPos = skinPositionsFromGlb(parsed, meshNodeIdx, sampleGlbAnimation(parsed, 0, 0.5));
  let packDelta = 0;
  for (let v = packSeg.startVertex; v < packSeg.endVertex; v++) {
    packDelta = Math.max(packDelta, Math.hypot(
      animPos[v * 3] - restPos[v * 3],
      animPos[v * 3 + 1] - restPos[v * 3 + 1],
      animPos[v * 3 + 2] - restPos[v * 3 + 2]
    ));
  }
  assert.ok(packDelta > 0.1, `Expected backpack accessory to move with torso/pack bones, delta=${packDelta}`);

  // Audit reloaded GLB clip via existing skinned-clip-audit.mjs
  const audit = await auditImportedPoseClip(loaded.scene, loadedSkinned, loaded.animations[0]);
  assert.ok(audit.samples >= 12);

  // Binary FBX (Y-up scale 1 AND Z-up scale 0.5)
  const fbxBytesY = binaryFbx(scene.root, scene.clips, { axis: 'Y', scale: 1 });
  const fbxMetricsY = verifyBinaryFbxIntegrity(fbxBytesY, fx.rig, 'WavePack', fx.binding.vertexCount, { expectRigid: true });
  const fbxPoseErrY = measureFbxVsLivePoseParity(fbxBytesY, fx.mesh, fx.rig, fx.binding, tracks, 0.5, { axis: 'Y', scale: 1 });
  assert.ok(fbxPoseErrY < 1e-3, `blockyHumanoid FBX-Y pose parity err=${fbxPoseErrY}`);

  const fbxBytesZ = binaryFbx(scene.root, scene.clips, { axis: 'Z', scale: 0.5 });
  verifyBinaryFbxIntegrity(fbxBytesZ, fx.rig, 'WavePack', fx.binding.vertexCount, { expectRigid: true });
  const fbxPoseErrZ = measureFbxVsLivePoseParity(fbxBytesZ, fx.mesh, fx.rig, fx.binding, tracks, 0.5, { axis: 'Z', scale: 0.5 });
  assert.ok(fbxPoseErrZ < 1e-3, `blockyHumanoid FBX-Z pose parity err=${fbxPoseErrZ}`);

  console.log('[EXPORT-QA blockyHumanoid]', JSON.stringify({ glbBytes: glbBytes.byteLength, glbMetrics, glbPoseErr, fbxMetricsY, fbxPoseErrY, fbxPoseErrZ, packDelta }));
});

test('G5.15 organic humanoid (smooth 4-slot normalized weights): GLB & binary FBX round-trip', async () => {
  const fx = getGap5Fixtures().organicHumanoidA;
  const tracks = [
    makeSimpleRotTrack(fx.rig, 'elbow.L', [0, 0, 1], [0, 90, 20], [0, 0.5, 1.0]),
    makeSimpleRotTrack(fx.rig, 'knee.R', [1, 0, 0], [0, -60, 0], [0, 0.5, 1.0]),
    makeSimpleRotTrack(fx.rig, 'spine', [0, 1, 0], [0, 25, 0], [0, 0.5, 1.0])
  ];
  const mat = { name: 'OrganicSkin', color: [0.85, 0.65, 0.52], roughness: 0.55, metalness: 0.0 };
  const scene = buildThreeSceneFromFixture(fx, { tracks, clipName: 'Reach', materialOpts: mat });

  const { parsed, loaded, loadedSkinned, bytes: glbBytes } = await roundTripGlb(scene);
  const glbMetrics = verifyGlbSkinRigIntegrity(parsed, fx.rig, 'Reach', mat);
  const glbPoseErr = measureGlbVsLivePoseParity(parsed, fx.mesh, fx.rig, fx.binding, tracks, 0.5);
  assert.ok(glbPoseErr < 1e-4, `organicHumanoidA GLB pose parity err=${glbPoseErr}`);

  const audit = await auditImportedPoseClip(loaded.scene, loadedSkinned, loaded.animations[0]);
  assert.ok(audit.samples >= 12);

  const fbxBytes = binaryFbx(scene.root, scene.clips, { axis: 'Y', scale: 1 });
  const fbxMetrics = verifyBinaryFbxIntegrity(fbxBytes, fx.rig, 'Reach', fx.binding.vertexCount);
  const fbxPoseErr = measureFbxVsLivePoseParity(fbxBytes, fx.mesh, fx.rig, fx.binding, tracks, 0.5);
  assert.ok(fbxPoseErr < 1e-3, `organicHumanoidA FBX pose parity err=${fbxPoseErr}`);

  console.log('[EXPORT-QA organicHumanoidA]', JSON.stringify({ glbBytes: glbBytes.byteLength, glbMetrics, glbPoseErr, fbxMetrics, fbxPoseErr }));
});

test('G5.15 quadruped creature (multi-limb hierarchy): GLB & binary FBX round-trip', async () => {
  const fx = getGap5Fixtures().quadruped;
  const tracks = [
    makeSimpleRotTrack(fx.rig, 'fl_hip', [1, 0, 0], [0, 35, -20, 0], [0, 0.33, 0.66, 1.0]),
    makeSimpleRotTrack(fx.rig, 'br_hip', [1, 0, 0], [0, 35, -20, 0], [0, 0.33, 0.66, 1.0]),
    makeSimpleRotTrack(fx.rig, 'tail1', [0, 1, 0], [-20, 20, -20, 0], [0, 0.33, 0.66, 1.0]),
    makeSimpleRotTrack(fx.rig, 'neck', [1, 0, 0], [0, -18, 12, 0], [0, 0.33, 0.66, 1.0])
  ];
  const scene = buildThreeSceneFromFixture(fx, { tracks, clipName: 'Trot' });

  const { parsed, bytes: glbBytes } = await roundTripGlb(scene);
  const glbMetrics = verifyGlbSkinRigIntegrity(parsed, fx.rig, 'Trot');
  const glbPoseErr = measureGlbVsLivePoseParity(parsed, fx.mesh, fx.rig, fx.binding, tracks, 0.5);
  assert.ok(glbPoseErr < 1e-4, `quadruped GLB pose parity err=${glbPoseErr}`);

  const fbxBytes = binaryFbx(scene.root, scene.clips, { axis: 'Y', scale: 1 });
  const fbxMetrics = verifyBinaryFbxIntegrity(fbxBytes, fx.rig, 'Trot', fx.binding.vertexCount);
  const fbxPoseErr = measureFbxVsLivePoseParity(fbxBytes, fx.mesh, fx.rig, fx.binding, tracks, 0.5);
  assert.ok(fbxPoseErr < 1e-3, `quadruped FBX pose parity err=${fbxPoseErr}`);

  console.log('[EXPORT-QA quadruped]', JSON.stringify({ glbBytes: glbBytes.byteLength, glbMetrics, glbPoseErr, fbxMetrics, fbxPoseErr }));
});

test('G5.15 corrective half-angle follower baked tracks: GLB & binary FBX round-trip', async () => {
  const base = getGap5Fixtures().organicHumanoidA;
  const folRes = addHalfAngleFollower(base, 'elbow.L', { ratio: 0.5, bulgeScale: 0.12 });
  assert.ok(folRes.ok, 'addHalfAngleFollower should succeed');
  const doc = folRes.value;

  // Bind 20% of vertices near elbow.L to the follower bone (keeping 4-slot normalized)
  const stride = doc.binding.influencesPerVertex;
  const newBoneIds = doc.rig.bones.map((b) => b.id);
  const folIdx = newBoneIds.indexOf('elbow.L_half');
  const indices = new Uint16Array(doc.binding.vertexCount * stride);
  const weights = new Float32Array(doc.binding.vertexCount * stride);
  const elbowIdx = newBoneIds.indexOf('elbow.L');
  for (let v = 0; v < doc.binding.vertexCount; v++) {
    const b = v * stride;
    let shifted = false;
    for (let k = 0; k < stride; k++) {
      const bid = doc.binding.boneIds[doc.binding.indices[b + k]];
      indices[b + k] = newBoneIds.indexOf(bid);
      weights[b + k] = doc.binding.weights[b + k];
    }
    if (indices[b] === elbowIdx && weights[b] > 0.3) {
      const transfer = weights[b] * 0.25;
      weights[b] -= transfer;
      indices[b + stride - 1] = folIdx;
      weights[b + stride - 1] = transfer;
      shifted = true;
    }
    if (shifted) {
      // merge duplicate slot indices and normalize across all 4 slots simultaneously
      const map = new Map();
      for (let k = 0; k < stride; k++) {
        if (weights[b + k] > 0) map.set(indices[b + k], (map.get(indices[b + k]) ?? 0) + weights[b + k]);
      }
      const sorted = [...map.entries()].sort((a, c) => c[1] - a[1]).slice(0, stride);
      const sum = sorted.reduce((s, e) => s + e[1], 0);
      for (let k = 0; k < stride; k++) {
        indices[b + k] = sorted[k]?.[0] ?? 0;
        weights[b + k] = sorted[k] ? sorted[k][1] / sum : 0;
      }
    }
  }
  const binding = { vertexCount: doc.binding.vertexCount, influencesPerVertex: stride, boneIds: newBoneIds, indices, weights };
  assert.ok(validateSkinBinding(binding, doc.rig).ok);

  const srcTracks = [makeSimpleRotTrack(doc.rig, 'elbow.L', [0, 0, 1], [0, 120, 0], [0, 0.5, 1.0])];
  const bakeRes = bakeCorrectiveTracks(doc, srcTracks, { sampleRate: 30 });
  assert.ok(bakeRes.ok, 'bakeCorrectiveTracks should succeed');
  const bakedTracks = bakeRes.value;
  assert.ok(bakedTracks.some((t) => t.objectId === 'elbow.L_half'), 'Baked tracks must include follower bone');

  const scene = buildThreeSceneFromFixture(doc, { binding, tracks: bakedTracks, clipName: 'ElbowCorrective' });
  const { parsed, bytes: glbBytes } = await roundTripGlb(scene);
  const glbMetrics = verifyGlbSkinRigIntegrity(parsed, doc.rig, 'ElbowCorrective');
  const glbPoseErr = measureGlbVsLivePoseParity(parsed, doc.mesh, doc.rig, binding, bakedTracks, 0.5);
  assert.ok(glbPoseErr < 1e-4, `corrective GLB pose parity err=${glbPoseErr}`);

  // Confirm live follower transform matches baked GLB track at t=0.5 (60 deg half-angle + bulge scale!)
  const liveElbowPose = { 'elbow.L': srcTracks[0].keyframes[1].transform };
  const liveFol = evaluateFollowerTransforms(doc, liveElbowPose)['elbow.L_half'];
  assert.ok(liveFol.scale[0] > 1.05, 'Follower bulge scale should exceed 1.0 at 120° bend');

  const fbxBytes = binaryFbx(scene.root, scene.clips, { axis: 'Y', scale: 1 });
  const fbxMetrics = verifyBinaryFbxIntegrity(fbxBytes, doc.rig, 'ElbowCorrective', binding.vertexCount);
  const fbxPoseErr = measureFbxVsLivePoseParity(fbxBytes, doc.mesh, doc.rig, binding, bakedTracks, 0.5);
  assert.ok(fbxPoseErr < 1e-3, `corrective FBX pose parity err=${fbxPoseErr}`);

  console.log('[EXPORT-QA corrective]', JSON.stringify({ glbBytes: glbBytes.byteLength, glbMetrics, glbPoseErr, fbxMetrics, fbxPoseErr, bulgeScale: liveFol.scale[0] }));
});

test('G5.15 baked bone facial rig (face-rig.mjs): GLB & binary FBX round-trip', async () => {
  const fx = getGap5Fixtures().faceRig;
  const cfgRes = createFaceRigConfig(fx.rig, fx.extension.faceRig);
  assert.ok(cfgRes.ok, 'createFaceRigConfig should succeed');
  const keyframes = [
    { time: 0, values: { expressions: { neutral: 1 } } },
    { time: 0.5, values: { expressions: { smile: 0.8, blink: 1.0 }, controls: { jawOpen: 0.6, gazeYaw: 0.5 } } },
    { time: 1.0, values: { expressions: { surprise: 0.9 }, controls: { gazePitch: -0.4 } } }
  ];
  const bakeRes = bakeFaceRigClip(fx.rig, cfgRes.value, keyframes);
  assert.ok(bakeRes.ok, 'bakeFaceRigClip should succeed');
  const bakedTracks = bakeRes.value.tracks;
  const liveAtHalf = evaluateFaceRigPose(fx.rig, cfgRes.value, keyframes[1].values).value.pose;
  assert.ok(liveAtHalf.jaw, 'Face pose must include jaw bone');

  const scene = buildThreeSceneFromFixture(fx, { tracks: bakedTracks, clipName: 'FaceEmotes' });
  const { parsed, bytes: glbBytes } = await roundTripGlb(scene);
  const glbMetrics = verifyGlbSkinRigIntegrity(parsed, fx.rig, 'FaceEmotes');
  const glbPoseErr = measureGlbVsLivePoseParity(parsed, fx.mesh, fx.rig, fx.binding, bakedTracks, 0.5);
  assert.ok(glbPoseErr < 1e-4, `faceRig GLB pose parity err=${glbPoseErr}`);

  const fbxBytes = binaryFbx(scene.root, scene.clips, { axis: 'Y', scale: 1 });
  const fbxMetrics = verifyBinaryFbxIntegrity(fbxBytes, fx.rig, 'FaceEmotes', fx.binding.vertexCount);
  const fbxPoseErr = measureFbxVsLivePoseParity(fbxBytes, fx.mesh, fx.rig, fx.binding, bakedTracks, 0.5);
  assert.ok(fbxPoseErr < 1e-3, `faceRig FBX pose parity err=${fbxPoseErr}`);

  console.log('[EXPORT-QA faceRig]', JSON.stringify({ glbBytes: glbBytes.byteLength, glbMetrics, glbPoseErr, fbxMetrics, fbxPoseErr, faceBones: bakeRes.value.faceBoneCount }));
});

test('G5.15 Roblox-optimized export (roblox-optimize.mjs + preflight.mjs): GLB & binary FBX round-trip', async () => {
  const base = getGap5Fixtures().organicHumanoidA;
  // Build a deliberately unoptimized 6-influence binding with root weights + extra unused bone
  const bones = [
    ...base.rig.bones.map((b) => structuredClone(b)),
    { id: 'unused_helper', name: 'UnusedHelper', parentId: 'hips', restTransform: { position: [0, 0.1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ];
  const rigWithExtra = { ...base.rig, bones, boneIndexById: new Map(bones.map((b, i) => [b.id, i])) };
  // Move root to origin so Roblox preflight origin check is clean
  rigWithExtra.bones[0].restTransform.position = [0, 0, 0];
  rigWithExtra.bones[1].restTransform.position = [0, 1.12, 0];

  const vCount = base.binding.vertexCount;
  const srcStride = 6;
  const indices6 = new Uint16Array(vCount * srcStride);
  const weights6 = new Float32Array(vCount * srcStride);
  for (let v = 0; v < vCount; v++) {
    for (let k = 0; k < 4; k++) {
      indices6[v * srcStride + k] = base.binding.indices[v * 4 + k];
      weights6[v * srcStride + k] = base.binding.weights[v * 4 + k] * 0.9;
    }
    // Add minor 5th & 6th influences including root bone (index 0)
    indices6[v * srcStride + 4] = 0;
    weights6[v * srcStride + 4] = 0.06;
    indices6[v * srcStride + 5] = 2;
    weights6[v * srcStride + 5] = 0.04;
  }
  const rawDoc = {
    rig: rigWithExtra,
    mesh: base.mesh,
    binding: { vertexCount: vCount, influencesPerVertex: srcStride, boneIds: bones.map((b) => b.id), indices: indices6, weights: weights6 },
    extension: base.extension,
    tracks: [makeSimpleRotTrack(rigWithExtra, 'elbow.L', [0, 0, 1], [0, 75, 0], [0, 0.5, 1.0])]
  };

  const preAudit = auditRobloxCompatibility(rawDoc);
  assert.equal(preAudit.ok, false, 'Unoptimized 6-influence rig should fail Roblox audit');

  const optRes = optimizeForRoblox(rawDoc);
  assert.ok(optRes.ok, `optimizeForRoblox failed: ${optRes.issues.map((i) => i.message).join('; ')}`);
  const optDoc = optRes.value.doc;
  assert.ok(!optDoc.rig.bones.some((b) => b.id === 'unused_helper'), 'Unused helper bone should be pruned');
  assert.equal(optDoc.binding.influencesPerVertex, 4, 'Roblox optimized binding must use 4 influences');
  // Verify zero root weights remain
  const rootId = optDoc.rig.bones.find((b) => !b.parentId).id;
  const rootBi = optDoc.binding.boneIds.indexOf(rootId);
  for (let i = 0; i < optDoc.binding.indices.length; i++) {
    if (optDoc.binding.weights[i] > 1e-6) assert.notEqual(optDoc.binding.indices[i], rootBi, 'Root bone must have zero weight');
  }

  const scene = buildThreeSceneFromFixture(optDoc, { tracks: optDoc.tracks, clipName: 'RobloxReady' });
  const pf = preflight({ modelRoot: scene.root, animationTracks: new Map(), riggedMeshes: new Map(), importedClips: scene.clips }, 'roblox');
  assert.equal(pf.errors.length, 0, `Roblox preflight errors: ${pf.errors.join('; ')}`);

  const { parsed, bytes: glbBytes } = await roundTripGlb(scene);
  const glbMetrics = verifyGlbSkinRigIntegrity(parsed, optDoc.rig, 'RobloxReady');
  const glbPoseErr = measureGlbVsLivePoseParity(parsed, optDoc.mesh, optDoc.rig, optDoc.binding, optDoc.tracks, 0.5);
  assert.ok(glbPoseErr < 1e-4, `roblox GLB pose parity err=${glbPoseErr}`);

  const fbxBytes = binaryFbx(scene.root, scene.clips, { axis: 'Y', scale: 1 });
  const fbxMetrics = verifyBinaryFbxIntegrity(fbxBytes, optDoc.rig, 'RobloxReady', optDoc.binding.vertexCount);
  const fbxPoseErr = measureFbxVsLivePoseParity(fbxBytes, optDoc.mesh, optDoc.rig, optDoc.binding, optDoc.tracks, 0.5);
  assert.ok(fbxPoseErr < 1e-3, `roblox FBX pose parity err=${fbxPoseErr}`);

  console.log('[EXPORT-QA robloxOptimized]', JSON.stringify({
    beforeBones: optRes.value.beforeBoneCount,
    afterBones: optRes.value.afterBoneCount,
    glbBytes: glbBytes.byteLength,
    glbMetrics,
    glbPoseErr,
    fbxMetrics,
    fbxPoseErr
  }));
});

test('G5.15 ASCII FBX export readback & UV V-flip parity + malformed rejection', () => {
  const fx = getGap5Fixtures().blockyHumanoid;
  const uv = makeProceduralUv(fx.mesh.positions);
  const ascii = exportAsciiFbx([{
    name: 'BlockyStatic',
    positions: fx.mesh.positions,
    indices: fx.mesh.indices,
    uv,
    material: { name: 'MatA', color: [0.2, 0.4, 0.6], opacity: 0.9, metallic: 0.1, roughness: 0.5 }
  }], { name: 'Gap5Scene' });
  assert.ok(ascii.startsWith('; FBX 7.4.0 project file'));
  assert.match(ascii, /ObjectType: "Geometry" \{\n\t\tCount: 1/);
  assert.match(ascii, /ObjectType: "Model" \{\n\t\tCount: 1/);
  assert.match(ascii, /ObjectType: "Material" \{\n\t\tCount: 1/);
  assert.match(ascii, /LayerElementUV: 0/);
  assert.match(ascii, /C: "OO",100000,200000/);
  verifyBytes(new TextEncoder().encode(ascii), 'fbx');

  // Verify V coordinate was flipped (1 - v) for ASCII FBX UV convention
  const uvMatch = ascii.match(/UV: \*(\d+) \{\n\t+a: ([^\n]+)/);
  assert.ok(uvMatch, 'ASCII FBX missing UV array');
  assert.equal(Number(uvMatch[1]), uv.length);
  const exportedUv = uvMatch[2].split(',').map(Number);
  for (let i = 0; i < Math.min(12, uv.length); i += 2) {
    assert.ok(Math.abs(exportedUv[i] - uv[i]) < 1e-5);
    assert.ok(Math.abs(exportedUv[i + 1] - (1 - uv[i + 1])) < 1e-5);
  }

  // Malformed ASCII FBX rejections
  assert.throws(() => exportAsciiFbx([]));
  assert.throws(() => exportAsciiFbx([{ name: 'BadUV', positions: fx.mesh.positions, indices: fx.mesh.indices, uv: [0, 1] }]), /UV/);
  assert.throws(() => exportAsciiFbx([{ name: 'BadIdx', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 9] }]), /range/);
});

test('G5.15 malformed binary FBX skin exports are rejected instead of silent data loss', () => {
  const makeTriSkinned = (skinIndex, skinWeight) => {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
    g.computeVertexNormals();
    if (skinIndex) g.setAttribute('skinIndex', skinIndex);
    if (skinWeight) g.setAttribute('skinWeight', skinWeight);
    const m = new T.SkinnedMesh(g, new T.MeshStandardMaterial({ name: 'M' }));
    const rootBone = new T.Bone();
    rootBone.name = 'Root';
    m.add(rootBone);
    m.updateMatrixWorld(true);
    m.bind(new T.Skeleton([rootBone]));
    return m;
  };

  // >4 influences (itemSize 8) must be rejected, NOT silently drop slots 4..7
  const over4 = makeTriSkinned(
    new T.Uint16BufferAttribute(new Uint16Array(24), 8),
    new T.Float32BufferAttribute([
      0.2, 0.2, 0.2, 0.2, 0.05, 0.05, 0.05, 0.05,
      1, 0, 0, 0, 0, 0, 0, 0,
      1, 0, 0, 0, 0, 0, 0, 0
    ], 8)
  );
  assert.throws(() => binaryFbx(over4, []), /skin|influence/i);

  // Unassigned vertex (sum == 0) must be rejected
  const unassigned = makeTriSkinned(
    new T.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4),
    new T.Float32BufferAttribute([1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0], 4)
  );
  assert.throws(() => binaryFbx(unassigned, []), /unassigned|weight/i);

  // Negative weight must be rejected
  const negWeight = makeTriSkinned(
    new T.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4),
    new T.Float32BufferAttribute([1.5, -0.5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)
  );
  assert.throws(() => binaryFbx(negWeight, []), /negative|weight/i);

  // Out-of-range bone index must be rejected cleanly
  const badIdx = makeTriSkinned(
    new T.Uint16BufferAttribute([9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4),
    new T.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)
  );
  assert.throws(() => binaryFbx(badIdx, []), /bone index|range/i);

  // Non-finite weight must be rejected
  const nanWeight = makeTriSkinned(
    new T.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4),
    new T.Float32BufferAttribute([NaN, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)
  );
  assert.throws(() => binaryFbx(nanWeight, []), /finite|weight/i);

  // Missing skinIndex / skinWeight must be rejected cleanly
  const missingAttr = makeTriSkinned(null, null);
  assert.throws(() => binaryFbx(missingAttr, []), /skin/i);

  // Unnormalized skin weights (sum = 0.5) must be rejected
  const unnorm = makeTriSkinned(
    new T.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4),
    new T.Float32BufferAttribute([0.5, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)
  );
  assert.throws(() => binaryFbx(unnorm, []), /normaliz|sum|weight/i);

  const pfOver4 = preflight({ modelRoot: over4, animationTracks: new Map(), riggedMeshes: new Map(), importedClips: [] }, 'roblox');
  assert.ok(pfOver4.errors.some((e) => /four skin slots/i.test(e)), 'preflight must reject >4 skin slots');
  const pfUnassigned = preflight({ modelRoot: unassigned, animationTracks: new Map(), riggedMeshes: new Map(), importedClips: [] }, 'roblox');
  assert.ok(pfUnassigned.errors.some((e) => /Invalid bone indices or weights/i.test(e)), 'preflight must reject unassigned vertex');
});

test('G5.15 sibling skeleton with non-identity rest rotations (Y-up & Z-up 0.5x): GLB & FBX parity', async () => {
  const root = new T.Group();
  root.name = 'SiblingRoot';
  const g = new T.BufferGeometry();
  const pos = new Float32Array([0, 0, 0, 0.4, 0, 0, 0, 1.0, 0, 0.4, 1.0, 0]);
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setIndex(new T.BufferAttribute(new Uint32Array([0, 1, 2, 1, 3, 2]), 1));
  g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  g.setAttribute('skinIndex', new T.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0], 4));
  g.setAttribute('skinWeight', new T.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 0.3, 0.7, 0, 0, 0.3, 0.7, 0, 0], 4));
  g.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({ name: 'RestRotMat', roughness: 0.45, metalness: 0.2 });
  const m = new T.SkinnedMesh(g, mat);
  m.name = 'SiblingMesh';

  const b0 = new T.Bone();
  b0.name = 'Root';
  b0.position.set(0.1, 0.2, -0.05);
  b0.quaternion.setFromEuler(new T.Euler(0.2, -0.3, 0.1, 'ZYX'));
  const b1 = new T.Bone();
  b1.name = 'Child';
  b1.position.set(0, 0.8, 0);
  b1.quaternion.setFromEuler(new T.Euler(0.15, 0.35, -0.2, 'ZYX'));
  b0.add(b1);
  root.add(b0);
  root.add(m);
  root.updateMatrixWorld(true);
  m.bind(new T.Skeleton([b0, b1]));

  const qRest = b1.quaternion.toArray();
  const qBend = b1.quaternion.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 3)).toArray();
  const clip = new T.AnimationClip('RestRotBend', 1.0, [
    new T.QuaternionKeyframeTrack(`${b1.uuid}.quaternion`, [0, 0.5, 1.0], [...qRest, ...qBend, ...qRest])
  ]);

  const { parsed } = await roundTripGlb({ root, clips: [clip] });
  const liveRig = {
    bones: [
      { id: 'Root', name: 'Root', parentId: null, restTransform: { position: b0.position.toArray(), quaternion: b0.quaternion.toArray(), scale: [1, 1, 1] } },
      { id: 'Child', name: 'Child', parentId: 'Root', restTransform: { position: b1.position.toArray(), quaternion: b1.quaternion.toArray(), scale: [1, 1, 1] } }
    ]
  };
  const liveBinding = {
    vertexCount: 4,
    influencesPerVertex: 4,
    boneIds: ['Root', 'Child'],
    indices: new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0]),
    weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0.3, 0.7, 0, 0, 0.3, 0.7, 0, 0])
  };
  const liveTracks = [{
    objectId: 'Child',
    keyframes: [
      { time: 0, transform: { position: b1.position.toArray(), quaternion: qRest, scale: [1, 1, 1] } },
      { time: 0.5, transform: { position: b1.position.toArray(), quaternion: qBend, scale: [1, 1, 1] } },
      { time: 1.0, transform: { position: b1.position.toArray(), quaternion: qRest, scale: [1, 1, 1] } }
    ]
  }];
  verifyGlbSkinRigIntegrity(parsed, liveRig, 'RestRotBend', mat);
  const glbErr = measureGlbVsLivePoseParity(parsed, { positions: pos }, liveRig, liveBinding, liveTracks, 0.5);
  assert.ok(glbErr < 1e-4, `Sibling restRot GLB parity err=${glbErr}`);

  const fbxZ = binaryFbx(root, [clip], { axis: 'Z', scale: 0.5 });
  verifyBinaryFbxIntegrity(fbxZ, liveRig, 'RestRotBend', 4);
  const fbxErrZ = measureFbxVsLivePoseParity(fbxZ, { positions: pos }, liveRig, liveBinding, liveTracks, 0.5, { axis: 'Z', scale: 0.5 });
  assert.ok(fbxErrZ < 1e-3, `Sibling restRot FBX-Z parity err=${fbxErrZ}`);
  console.log('[EXPORT-QA siblingRestRot]', JSON.stringify({ glbErr, fbxErrZ, fbxBytes: fbxZ.byteLength }));
});

test('G5.15 verifyBytes rejects truncated or tampered GLB and FBX payloads', () => {
  assert.throws(() => verifyBytes(new Uint8Array([1, 2, 3]), 'glb'));
  assert.throws(() => verifyBytes(new TextEncoder().encode('not an fbx file'), 'fbx'));
  assert.throws(() => parseGlbIndependent(new Uint8Array(24)));
  assert.throws(() => parseBinaryFbxIndependent(new Uint8Array(32)));
});
