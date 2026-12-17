// Phase 60: adapt the saved character to the same skinned FBX writer as the editor.
import * as T from '../vendor/three/build/three.module.js';
import { sampleEditable } from './animation-editor.mjs';
import { binaryFbx } from './binary-fbx.mjs';

function surface({ positions, indices, material }) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({
    name: material.name, color: new T.Color().fromArray(material.color),
    roughness: material.roughness, metalness: material.metallic, side: T.DoubleSide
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
  body.userData.scultaOriginalRig = rig.bones;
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
    root.add(part);
    if (mesh.name === 'Hair') bones.get('head')?.attach(part);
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
