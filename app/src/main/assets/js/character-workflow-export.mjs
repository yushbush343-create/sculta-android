// Phase 60: adapt the saved character to the same skinned FBX writer as the editor.
import * as T from '../vendor/three/build/three.module.js';
import { markOriginalFaceDetail } from './original-face-motion.mjs';
import { sampleEditable } from './animation-editor.mjs';
import { binaryFbx } from './binary-fbx.mjs';

function surface({ positions, indices, material, uvs, name }) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  if(uvs)geometry.setAttribute('uv',new T.BufferAttribute(uvs,2));
  geometry.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({
    name: material.name, color: new T.Color().fromArray(material.color),
    roughness: material.roughness, metalness: material.metallic, side: material.transparent ? T.FrontSide : T.DoubleSide,
    opacity: material.opacity ?? 1, transparent: material.transparent ?? false, depthWrite: !material.transparent
  });
  if(name==='Hair'&&uvs&&typeof document!=='undefined'){
    const image=document.createElement('canvas');
    image.width=32;image.height=64;
    const context=image.getContext('2d'),pixels=context.createImageData(image.width,image.height);
    for(let y=0;y<64;y++)for(let x=0;x<32;x++){
      const t=1-y/63,edge=(x+.5)/32,grain=.47+.53*Math.sin((x+Math.sin(y*.1)*.55)*2.35)**2;
      const fade=Math.min(1,edge*9,(1-edge)*9,(1-t)*5);
      const i=(y*32+x)*4;
      pixels.data.set([255,255,255,Math.round(255*grain*fade)],i);
    }
    context.putImageData(pixels,0,0);
    mat.map=new T.CanvasTexture(image);
    mat.map.colorSpace=T.SRGBColorSpace;
    mat.alphaTest=.38;
  }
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
  root.updateMatrixWorld(true);
  body.bind(new T.Skeleton([...bones.values()]));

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
    const times = [...new Set([
      0, clip.duration, ...Array.from({ length: frameCount }, (_, i) => i / 30),
      ...keys.flatMap(({ time }) => time > .0001 ? [time - .0001, time] : [time])
    ])].sort((a, b) => a - b);
    const poses = times.map(time => sampleEditable(editable, time));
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
