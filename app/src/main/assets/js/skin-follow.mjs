// Makes a loose part follow a rigged body: it borrows the weights of the nearest skin and is moved back to the rest pose.
import * as THREE from '../vendor/three/build/three.module.js';

/** The rigged skin with the most points, or null. */
export function wearer(root) {
  let body = null;
  root.traverseVisible((m) => { if (m.isSkinnedMesh && !m.userData.scultaGarment && (!body || m.geometry.attributes.position.count > body.geometry.attributes.position.count)) body = m; });
  return body;
}

/** `positions` are world points in the current pose. */
export function skinToBody(body, positions, indices, material, uvs) {
  body.updateWorldMatrix(true, false); body.skeleton.bones[0].updateWorldMatrix(true, true);
  const { position, skinIndex, skinWeight } = body.geometry.attributes, skin = new Float32Array(3 * position.count), p = new THREE.Vector3(), box = new THREE.Box3();
  for (let i = 0; i < position.count; i++) { body.getVertexPosition(i, p).applyMatrix4(body.matrixWorld).toArray(skin, 3 * i); box.expandByPoint(p); }
  const cell = Math.max(...box.getSize(p).toArray()) / 40, grid = new Map(), key = (x, y, z) => `${x},${y},${z}`, at = (v, k) => Math.floor((v - box.min.getComponent(k)) / cell);
  for (let i = 0; i < position.count; i++) { const id = key(at(skin[3 * i], 0), at(skin[3 * i + 1], 1), at(skin[3 * i + 2], 2)); if (grid.has(id)) grid.get(id).push(i); else grid.set(id, [i]); }
  const distance = (i, q) => Math.hypot(skin[3 * i] - q[0], skin[3 * i + 1] - q[1], skin[3 * i + 2] - q[2]);
  const nearest = (q) => {
    const c = q.map(at);
    let found = [];
    for (let r = 1; r <= 3 && found.length < 4; r++) { found = []; for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) for (const i of grid.get(key(c[0] + x, c[1] + y, c[2] + z)) ?? []) found.push([distance(i, q), i]); }
    if (!found.length) for (let i = 0; i < position.count; i++) found.push([distance(i, q), i]);
    return found.sort((a, b) => a[0] - b[0]).slice(0, 4);
  };
  const bones = body.skeleton.bones.map((bone, i) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, body.skeleton.boneInverses[i])), n = positions.length / 3;
  const rest = new Float32Array(3 * n), slots = new Uint16Array(4 * n), weights = new Float32Array(4 * n), blend = new THREE.Matrix4(), unbind = body.bindMatrix.clone().invert();
  for (let i = 0; i < n; i++) {
    const q = [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]], sum = new Map();
    for (const [d, v] of nearest(q)) for (let k = 0; k < 4; k++) { const w = skinWeight.getComponent(v, k) / (d + 1e-3 * cell); if (w > 0) { const b = skinIndex.getComponent(v, k); sum.set(b, (sum.get(b) ?? 0) + w); } }
    const top = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4), total = top.reduce((s, x) => s + x[1], 0);
    blend.elements.fill(0);
    top.forEach(([b, w], k) => { slots[4 * i + k] = b; weights[4 * i + k] = w / total; for (let e = 0; e < 16; e++) blend.elements[e] += bones[b].elements[e] * w / total; });
    p.fromArray(q).applyMatrix4(blend.invert()).applyMatrix4(unbind).toArray(rest, 3 * i);
  }
  if (!rest.every(Number.isFinite)) throw Error('This pose is too squashed to dress. Try another pose.');
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(rest, 3)); g.setAttribute('skinIndex', new THREE.BufferAttribute(slots, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
  if (uvs) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  g.setIndex(new THREE.BufferAttribute(Uint32Array.from(indices), 1)); g.computeVertexNormals();
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.bind(body.skeleton, body.bindMatrix.clone());
  return mesh;
}

/** Puts the body in its rest pose, with limbs apart, and returns a function that brings the old pose back. */
export function restPose(body) {
  const { bones, boneInverses } = body.skeleton, old = bones.map((b) => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  const depth = (o) => { let d = 0; while ((o = o.parent)) d++; return d; };
  body.updateWorldMatrix(true, false);
  const base = body.matrixWorld.clone().multiply(body.bindMatrix.clone().invert()), local = new THREE.Matrix4();
  for (const i of bones.map((_, k) => k).sort((a, b) => depth(bones[a]) - depth(bones[b]))) {
    const bone = bones[i];
    bone.parent.updateWorldMatrix(true, false);
    local.copy(bone.parent.matrixWorld).invert().multiply(base).multiply(boneInverses[i].clone().invert()).decompose(bone.position, bone.quaternion, bone.scale);
    bone.updateMatrix(); bone.updateWorldMatrix(false, true);
  }
  return () => { for (const [b, p, q, s] of old) { b.position.copy(p); b.quaternion.copy(q); b.scale.copy(s); b.updateMatrix(); } bones[0].updateWorldMatrix(true, true); };
}
