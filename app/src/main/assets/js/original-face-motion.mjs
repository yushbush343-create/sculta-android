// Fitted performance shapes for the separate, head-bound facial detail meshes.
import { Float32BufferAttribute } from '../vendor/three/build/three.module.js';
import { fittedSlots, labels } from './performance-face.mjs';
import { faceDepth } from './character-face-geometry.mjs';

// Lower-jaw line (in head heights) and tongue color of the mouth interior in projects saved with the first generated body.
const LOWER = -.0105, TONGUE = [.5, .125, .125];

const eyes = new Set(['Sclera', 'Iris', 'Pupil', 'Cornea']);
const mouth = new Set(['Lips', 'Mouth', 'Teeth']);
const extra = new Set(['Eyes', 'Lashes', 'Beard']); // The sculpted base in human.mjs: eyeballs stay still, lashes follow the lids, a beard its roots.
const tag = 'scultaOriginalFaceDetail';

export function markOriginalFaceDetail(part, name) {
  if (eyes.has(name) || mouth.has(name) || extra.has(name)) part.userData[tag] = name;
}

const detail = part => part?.isMesh && [eyes, mouth, extra].some(set => set.has(part.userData[tag]));

// Do not target a mesh just because it happens to share an object or material name: it hangs from the body's own bones or shares them.
export function ownsOriginalFaceDetail(body, part) {
  if (body.userData.scultaAnimationId !== 'original-character-body' || !detail(part)) return false;
  for (let parent = part.parent; parent; parent = parent.parent) if (parent === body) return true;
  return Boolean(part.isSkinnedMesh && body.isSkinnedMesh && part.skeleton.bones.includes(body.skeleton.bones[0]));
}

export function eachOriginalFaceDetail(body, handle) {
  (body.parent ?? body).traverse(part => { if (ownsOriginalFaceDetail(body, part)) handle(part, part.userData[tag]); });
}

// Roots and corners of a grown beard, unless its mesh was changed since.
export function grownBeard(body) {
  let beard = null;
  eachOriginalFaceDetail(body, (part, kind) => {
    const list = kind === 'Beard' && part.userData.scultaRoots;
    if (Array.isArray(list) && list.reduce((n, v, i) => i % 6 ? n : n + 2 * v, 0) === part.geometry.attributes.position.count) beard = { roots: list, positions: part.geometry.attributes.position.array };
  });
  return beard;
}

export function fitOriginalFaceDetails(body, marks, blinkTargets = [], ready = null, names = labels) {
  if (ready) {
    eachOriginalFaceDetail(body, (part, kind) => {
      if (!ready[kind] || part.geometry.attributes.position.count * 3 !== ready[kind][0].length) return;
      const g = part.geometry.clone();
      g.morphTargetsRelative = true;
      g.morphAttributes.position = names.map((name, i) => Object.assign(new Float32BufferAttribute(ready[kind][i], 3), { name }));
      g.computeBoundingSphere();
      part.geometry = g;
      part.updateMorphTargets();
    });
    return;
  }
  // A previous Sculta version produced the same seven meshes without the tag.
  // Retrofit only the complete generated set under this original rig's head.
  if (body.userData.scultaAnimationId === 'original-character-body') {
    const head = body.skeleton?.bones.find(b => b.userData.scultaBoneId === 'head' || b.name === 'head');
    const oldParts = [...eyes, ...mouth].map(name =>
      head?.children.find(part => part.isMesh && part.name === name && part.material?.name === name));
    if (oldParts.every(Boolean)) for (const part of oldParts) markOriginalFaceDetail(part, part.name);
  }
  const scale = marks?.right?.[0] - marks?.left?.[0];
  let skin;
  function depth(side,x,y) {
    if(!skin) {
      const p=body.geometry.attributes.position;
      const indices=body.geometry.index
        ? Uint32Array.from({length:body.geometry.index.count},(_,i)=>body.geometry.index.getX(i))
        : Uint32Array.from({length:p.count},(_,i)=>i);
      skin={indices,positions:[0,1].map(side=>{
        const target=blinkTargets[side];
        return Float32Array.from({length:p.count*3},(_,i)=>{
          const v=Math.floor(i/3),axis=i%3;
          return p.getComponent(v,axis)+(target?.getComponent(v,axis)??0);
        });
      })};
    }
    return faceDepth(skin.positions[side],skin.indices,x,y);
  }
  // Colored teeth mark the full mouth interior; older projects keep their flat patches and shapes.
  let interior = false;
  eachOriginalFaceDetail(body, (part, kind) => { if (kind === 'Teeth' && part.geometry.attributes.color) interior = true; });
  const headH = marks?.fitScale / .44;
  eachOriginalFaceDetail(body, (part, kind) => {
    const old = part.geometry, g = old.clone(), src = g.attributes.position;
    const attrs = labels.map(name => {
      const a = new Float32BufferAttribute(new Float32Array(src.count * 3), 3);
      a.name = name;
      return a;
    });
    const eyeCenters = eyes.has(kind) ? eyePatchCenters(src) : null;
    for (let i = 0; i < src.count; i++) {
      if (eyes.has(kind)) {
        const side = src.getX(i) < eyeCenters.middle ? 0 : 1;
        const y=src.getY(i),z=src.getZ(i),dy=-.96*(y-eyeCenters.y[side]);
        const closedSkin=depth(side,src.getX(i),y+dy);
        // Move all four eye layers behind the closed lid, including the cornea.
        // Add a margin for the triangles that span more than one skin triangle.
        const dz=Number.isFinite(closedSkin)
          ? Math.min(-.04*scale,closedSkin-z-.15*scale) : -.25*scale;
        attrs[side].setXYZ(i,0,dy,dz);
      } else if (interior) {
        // Match the lower lip, whose rim follows the AA shape in performance-face.mjs.
        if (src.getY(i) - marks.mouth[1] < LOWER * headH * .97) {
          const tongue = kind === 'Teeth' && old.attributes.color.getX(i) === TONGUE[0];
          attrs[5].setY(i, -(tongue ? .013 : .030) * headH);
        }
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
    // A detail triangle can cross the eyelid ridge even with all corners
    // occluded. Measure its closed centroid and recess the whole patch
    // uniformly by the worst residual so neighboring faces remain joined.
    if(eyeCenters && g.index){
      const clearance=[0,0];
      for(let i=0;i<g.index.count;i+=3){
        const ids=[0,1,2].map(k=>g.index.getX(i+k));
        const side=src.getX(ids[0])<eyeCenters.middle?0:1;
        const [x,y,z]=[0,1,2].map(axis=>ids.reduce((sum,v)=>
          sum+src.getComponent(v,axis)+attrs[side].getComponent(v,axis),0)/3);
        const lid=depth(side,x,y);
        if(Number.isFinite(lid))clearance[side]=Math.max(clearance[side],z-lid+.01*scale);
      }
      for(let i=0;i<src.count;i++){
        const side=src.getX(i)<eyeCenters.middle?0:1;
        attrs[side].setZ(i,attrs[side].getZ(i)-clearance[side]);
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
  const slots = fittedSlots(performance), values = slots.map(i => body.morphTargetInfluences?.[i]);
  if (values.some(v => v === undefined)) return;
  eachOriginalFaceDetail(body, part => {
    if (part.morphTargetInfluences?.length === slots.length) part.morphTargetInfluences = values.slice();
  });
}
