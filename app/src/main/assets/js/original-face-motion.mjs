// Fitted performance shapes for the separate, head-bound facial detail meshes.
import { Float32BufferAttribute } from '../vendor/three/build/three.module.js';
import { labels } from './performance-face.mjs';

const eyes = new Set(['Sclera', 'Iris', 'Pupil', 'Cornea']);
const mouth = new Set(['Lips', 'Mouth', 'Teeth']);
const tag = 'scultaOriginalFaceDetail';

export function markOriginalFaceDetail(part, name) {
  if (eyes.has(name) || mouth.has(name)) part.userData[tag] = name;
}

export function eachOriginalFaceDetail(body, handle) {
  // Do not target a mesh just because it happens to share an object or material name.
  if (body.userData.scultaAnimationId !== 'original-character-body') return;
  body.traverse(part => {
    const kind = part.userData[tag];
    if (part.isMesh && (eyes.has(kind) || mouth.has(kind))) handle(part, kind);
  });
}

export function fitOriginalFaceDetails(body, marks) {
  // A previous Sculta version produced the same seven meshes without the tag.
  // Retrofit only the complete generated set under this original rig's head.
  if (body.userData.scultaAnimationId === 'original-character-body') {
    const head = body.skeleton?.bones.find(b => b.userData.scultaBoneId === 'head' || b.name === 'head');
    const oldParts = [...eyes, ...mouth].map(name =>
      head?.children.find(part => part.isMesh && part.name === name && part.material?.name === name));
    if (oldParts.every(Boolean)) for (const part of oldParts) markOriginalFaceDetail(part, part.name);
  }
  eachOriginalFaceDetail(body, (part, kind) => {
    const old = part.geometry, g = old.clone(), src = g.attributes.position;
    const attrs = labels.map(name => {
      const a = new Float32BufferAttribute(new Float32Array(src.count * 3), 3);
      a.name = name;
      return a;
    });
    const scale = marks.right[0] - marks.left[0];
    const eyeCenters = eyePatchCenters(src);
    for (let i = 0; i < src.count; i++) {
      if (eyes.has(kind)) {
        const side = src.getX(i) < eyeCenters.middle ? 0 : 1;
        const height = src.getY(i) - eyeCenters.y[side];
        attrs[side].setXYZ(i, 0, -.96 * height, -.20 * scale);
      } else {
        const x = src.getX(i) - marks.mouth[0], y = src.getY(i) - marks.mouth[1];
        const corner = Math.min(1, (Math.abs(x) / (.9 * scale)) ** 1.5);
        const tooth = kind === 'Teeth';
        attrs[3].setXYZ(i, .16 * x, scale * .15 * corner, 0);
        attrs[4].setXYZ(i, 0, -scale * .13 * corner, 0);
        if (!tooth) attrs[5].setXYZ(i, 0, Math.min(0, y) * 1.8, 0);
        attrs[6].setXYZ(i, .24 * x, tooth ? 0 : -.25 * y, 0);
        attrs[7].setXYZ(i, -.35 * x, tooth ? 0 : .7 * y, .055 * scale);
        attrs[8].setXYZ(i, 0, tooth ? .02 * scale : -.95 * y, tooth ? -.08 * scale : 0);
        attrs[9].setXYZ(i, -.08 * x, -scale * .04 * corner, 0);
      }
    }
    g.morphTargetsRelative = true;
    g.morphAttributes.position = attrs;
    g.computeBoundingSphere();
    part.geometry = g;
    part.updateMorphTargets();
    // Only dispose if the previous geometry wasn't instanced/shared.
    let shared = false, root = body;
    while (root.parent) root = root.parent;
    root.traverse(node => { if (node.geometry === old) shared = true; });
    if (!shared) old.dispose();
  });
}

function eyePatchCenters(src) {
  // Both patches use the fitted eye shape, but iris/pupil bounds are smaller.
  // Derive their common centre from each patch's neutral geometry.
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < src.count; i++) {
    minX = Math.min(minX, src.getX(i)); maxX = Math.max(maxX, src.getX(i));
  }
  const middle = (minX + maxX) / 2, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let i = 0; i < src.count; i++) {
    const side = src.getX(i) < middle ? 0 : 1;
    lo[side] = Math.min(lo[side], src.getY(i)); hi[side] = Math.max(hi[side], src.getY(i));
  }
  return { middle, y: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2] };
}

export function syncOriginalFaceDetails(body, performance) {
  if (!performance) return;
  const values = body.morphTargetInfluences?.slice(performance.start, performance.start + labels.length);
  if (values?.length !== labels.length) return;
  eachOriginalFaceDetail(body, part => {
    if (part.morphTargetInfluences?.length === labels.length) part.morphTargetInfluences = values.slice();
  });
}
