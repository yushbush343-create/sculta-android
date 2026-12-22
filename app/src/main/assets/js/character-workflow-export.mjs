// Phase 60: adapt the saved character to the same skinned FBX writer as the editor.
import * as T from '../vendor/three/build/three.module.js';
import { markOriginalFaceDetail } from './original-face-motion.mjs';
import { sampleEditable } from './animation-editor.mjs';
import { binaryFbx } from './binary-fbx.mjs';
import { bindFollowers, followerTracks } from './followers.mjs';
import { shownIndices } from './human-wear.mjs';
import { bakeSprings, clipPose, springTracks } from './springs.mjs';

// Opaque pictures are stored as JPEG, which keeps projects and exports small. Fine skin relief stays lossless.
function picture(canvas, color, jpeg) {
  const texture = new T.CanvasTexture(canvas);
  if (jpeg) texture.userData.mimeType = 'image/jpeg';
  texture.flipY = false;
  texture.colorSpace = color ? T.SRGBColorSpace : T.NoColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function surface({ positions, indices, normals, material, uvs, colors, name, hidden = [] }, maps) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
  geometry.setIndex(new T.BufferAttribute(shownIndices(indices, hidden), 1));
  if(colors)geometry.setAttribute('color',new T.BufferAttribute(colors,3));
  if(uvs)geometry.setAttribute('uv',new T.BufferAttribute(uvs,2));
  if(normals)geometry.setAttribute('normal',new T.BufferAttribute(normals,3));
  else geometry.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({
    name: material.name, vertexColors: !!colors, color: new T.Color().fromArray(material.color),
    roughness: material.roughness, metalness: material.metallic, side: material.transparent ? T.FrontSide : T.DoubleSide,
    opacity: material.opacity ?? 1, transparent: material.transparent ?? material.blend ?? false, depthWrite: !material.transparent && !material.blend, alphaTest: material.cutout ?? 0
  });
  if (maps) {
    mat.map = picture(maps.map, true, !material.blend && !material.cutout);
    // The maps point up in the picture, as glTF asks.
    if (maps.normal) { mat.normalMap = picture(maps.normal, false, name !== 'Body'); mat.normalScale.set(1, -1); }
    if (maps.rough) mat.roughnessMap = mat.metalnessMap = picture(maps.rough, false, true);
  }
  return [geometry, mat];
}

function skinned(mesh, maps) {
  const part = new T.SkinnedMesh(...surface(mesh, maps));
  part.name = mesh.name;
  part.geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(mesh.influences.flatMap(i => i.boneIndices.map((b, k) => i.weights[k] ? b : 0)), 4));
  part.geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(mesh.influences.flatMap(i => i.weights), 4));
  return part;
}

// textures: canvases by mesh name from human-skin.mjs. Without them a mapped character is plain white.
export function buildCharacterExport(character, textures = {}) {
  const { rig, influences, clip, meshes } = character;
  if (!rig || !clip) throw new Error('Rig and animate the character before exporting.');
  const frameCount = Math.ceil(clip.duration * 30);
  if (!Number.isFinite(frameCount) || frameCount * clip.tracks.length * 3 > 180000) {
    throw new RangeError('Shorten the character animation before exporting.');
  }
  const root = new T.Group();
  root.name = character.spec.name;
  const body = skinned({ ...meshes[0], influences }, textures[meshes[0].name]);
  if (meshes[0].hidden?.length) body.userData.scultaCovered = meshes[0].hidden.flatMap(f => [...meshes[0].indices.subarray(3 * f, 3 * f + 3)]);
  body.userData.scultaAnimationId = 'original-character-body';
  if(character.spec?.skinAtlas===true)body.userData.scultaSkinAtlas=1;
  body.userData.scultaOriginalRig = rig.bones;
  if(character.facePoints)body.userData.scultaLandmarks=character.facePoints;
  root.add(body);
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
  // Bones that follow others: under their parent, carrying the bones that hang on them.
  for (const { id, parent, rest } of character.followers ?? []) {
    const bone = new T.Bone();
    bone.name = bone.userData.scultaBoneId = id;
    bone.userData.scultaFollower = true;
    bone.position.fromArray(rest);
    bones.get(parent).add(bone);
    bones.set(id, bone);
  }
  for (const { id, carries = [] } of character.followers ?? []) for (const child of carries) bones.get(id).add(bones.get(child));
  // Chains of loose parts: hair on the head, skirts on the hips.
  for (const { ids, parent, rest } of character.springs ?? []) ids.forEach((id, i) => {
    const bone = new T.Bone();
    bone.name = bone.userData.scultaBoneId = id;
    bone.userData.scultaFollower = true;
    bone.position.fromArray(rest[i]);
    bones.get(i ? ids[i - 1] : parent).add(bone);
    bones.set(id, bone);
  });
  // Studio drops influence on the root bone, so the weighted hips hang under an empty Root at the origin.
  // Appended last so existing skin indices stay valid.
  const rootBone = new T.Bone();
  rootBone.name = 'Root';
  body.add(rootBone);
  for (const bone of bones.values()) if (bone.parent === body) rootBone.add(bone);
  if (character.followers) {
    const holder = new T.Group();
    holder.name = 'Skeleton';
    holder.add(rootBone);
    root.add(holder);
    body.userData.scultaFollowers = character.followers;
  }
  root.updateMatrixWorld(true);
  const skeleton = new T.Skeleton([...bones.values(), rootBone]);
  body.bind(skeleton);

  for (const mesh of meshes.slice(1)) {
    const part = mesh.influences ? skinned(mesh, textures[mesh.name]) : new T.Mesh(...surface(mesh, textures[mesh.name]));
    if (mesh.item) part.userData.scultaWear = { id: mesh.id, kind: mesh.kind };
    if (mesh.roots) part.userData.scultaRoots = mesh.roots;
    part.name = mesh.name;
    markOriginalFaceDetail(part,mesh.name);
    root.add(part);
    if (mesh.influences) part.bind(skeleton);
    else if (mesh.attachment || mesh.name === 'Hair') bones.get(mesh.attachment ?? 'head')?.attach(part);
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
  const own = new Map(tracks.filter(t => t.name.endsWith('.quaternion')).map(t => [t.name.slice(0, -11), t]));
  tracks.push(...followerTracks(bindFollowers(body), bone => own.get(bone.uuid)));
  const made = new T.AnimationClip(clip.name, clip.duration, tracks);
  if (character.motion) made.userData = { loop: true, ...character.motion };
  if (character.springs) {
    body.userData.scultaSprings = { chains: character.springs };
    made.tracks.push(...springTracks(bakeSprings(body, clipPose(root, made), clip.duration)));
  }
  return { root, clips: [made] };
}

export function exportCharacterBinaryFbx(character, options) {
  const { root, clips } = buildCharacterExport(character);
  return binaryFbx(root, clips, options);
}
