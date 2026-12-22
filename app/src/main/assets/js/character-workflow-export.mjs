// Phase 60: adapt the saved character to the same skinned FBX writer as the editor.
import * as T from '../vendor/three/build/three.module.js';
import { markOriginalFaceDetail } from './original-face-motion.mjs';
import { sampleEditable } from './animation-editor.mjs';
import { binaryFbx } from './binary-fbx.mjs';

function surface({ positions, indices, material, uvs, colors, name }) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  if(colors)geometry.setAttribute('color',new T.BufferAttribute(colors,3));
  if(uvs)geometry.setAttribute('uv',new T.BufferAttribute(uvs,2));
  geometry.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({
    name: material.name, vertexColors: !!colors, color: new T.Color().fromArray(material.color),
    roughness: material.roughness, metalness: material.metallic, side: material.transparent ? T.FrontSide : T.DoubleSide,
    opacity: material.opacity ?? 1, transparent: material.transparent ?? false, depthWrite: !material.transparent
  });
  return [geometry, mat];
}

export function buildCharacterExport(character) {
  const { rig, influences, clip, meshes } = character;
  if (!rig || !clip) throw new Error('Rig and animate the character before exporting.');
  const frameCount = Math.ceil(clip.duration * 30);
  if (!Number.isFinite(frameCount) || frameCount * clip.tracks.length * 3 > 180000) {
    throw new RangeError('Shorten the character animation before exporting.');
  }
  const root = new T.Group();
  root.name = character.spec.name;
  const body = new T.SkinnedMesh(...surface(meshes[0]));
  body.name = meshes[0].name;
  body.userData.scultaAnimationId = 'original-character-body';
  if(character.spec?.skinAtlas===true)body.userData.scultaSkinAtlas=1;
  body.userData.scultaOriginalRig = rig.bones;
  if(character.facePoints)body.userData.scultaLandmarks=character.facePoints;
  root.add(body);
  body.geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(influences.flatMap(i => i.boneIndices), 4));
  body.geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(influences.flatMap(i => i.weights), 4));

  const bones = new Map();
  for (const { id, name, parentId, restTransform } of rig.bones) {
    const bone = new T.Bone();
    bone.name = name;
    bone.userData.scultaBoneId = id;
    bone.position.fromArray(restTransform.position);
    bone.quaternion.fromArray(restTransform.quaternion);
    bone.scale.fromArray(restTransform.scale);
    (parentId ? bones.get(parentId) : body).add(bone);
    bones.set(id, bone);
  }
  // Studio drops influence on the root bone, so the weighted hips hang under an empty Root at the origin.
  // Appended last so existing skin indices stay valid.
  const rootBone = new T.Bone();
  rootBone.name = 'Root';
  body.add(rootBone);
  for (const bone of bones.values()) if (bone.parent === body) rootBone.add(bone);
  root.updateMatrixWorld(true);
  body.bind(new T.Skeleton([...bones.values(), rootBone]));

  for (const mesh of meshes.slice(1)) {
    const part = new T.Mesh(...surface(mesh));
    part.name = mesh.name;
    markOriginalFaceDetail(part,mesh.name);
    root.add(part);
    if (mesh.attachment || mesh.name === 'Hair') bones.get(mesh.attachment ?? 'head')?.attach(part);
  }

  const tracks = [];
  for (const editable of clip.tracks) {
    const bone = bones.get(editable.track.objectId);
    if (!bone) throw new Error(`Missing animation bone: ${editable.track.objectId}.`);
    const keys = editable.track.keyframes;
    if (!keys.length) continue;
    // Bake the editor's actual pose, not the underlying linear track. Keep off-grid
    // keys and a sample just before each one so held poses still snap on the key.
    // Three stores key times as Float32, as does glTF. Collapse coincident
    // rounded samples here so the authored pose wins over a frame or guard.
    const samples=new Map();
    const mark=time=>samples.set(Math.fround(time),time);
    mark(0);mark(clip.duration);
    for(let i=0;i<frameCount;i++) mark(i/30);
    for(const {time} of keys) if(time>.0001) mark(time-.0001);
    for(const {time} of keys) mark(time);
    const times=[...samples.keys()].sort((a,b)=>a-b);
    const poses=times.map(time=>sampleEditable(editable,samples.get(time)));
    for (const [property, Track] of [
      ['position', T.VectorKeyframeTrack], ['quaternion', T.QuaternionKeyframeTrack], ['scale', T.VectorKeyframeTrack]
    ]) {
      tracks.push(new Track(`${bone.uuid}.${property}`, times, poses.flatMap(p => p[property])));
    }
  }
  return { root, clips: [new T.AnimationClip(clip.name, clip.duration, tracks)] };
}

export function exportCharacterBinaryFbx(character, options) {
  const { root, clips } = buildCharacterExport(character);
  return binaryFbx(root, clips, options);
}
