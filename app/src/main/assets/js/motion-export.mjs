// Gap 6 (G6.18): editor rig tracks → bone hierarchy and clip for glTF export and round-trip checks.
import * as T from '../vendor/three/build/three.module.js';

export function motionToObject({ rig, tracks, duration }, name = 'Motion') {
  const bones = new Map(), ids = new Map(), object = new T.Group(), clipTracks = [];
  for (const [i, def] of rig.bones.entries()) {
    const bone = new T.Bone();
    bone.name = T.PropertyBinding.sanitizeNodeName(def.id) || 'bone';
    while ([...ids.values()].includes(bone.name)) bone.name += '_' + i;
    bone.position.fromArray(def.restTransform.position);
    bone.quaternion.fromArray(def.restTransform.quaternion);
    bone.scale.fromArray(def.restTransform.scale);
    (def.parentId ? bones.get(def.parentId) : object).add(bone);
    bones.set(def.id, bone);
    ids.set(def.id, bone.name);
  }
  for (const track of tracks) {
    if (!track.keyframes.length) continue;
    const times = track.keyframes.map(k => k.time), bone = ids.get(track.objectId);
    for (const [field, Type] of [['position', T.VectorKeyframeTrack], ['quaternion', T.QuaternionKeyframeTrack], ['scale', T.VectorKeyframeTrack]])
      clipTracks.push(new Type(`${bone}.${field}`, times, track.keyframes.flatMap(k => k.transform[field])));
  }
  return { object, ids, clip: new T.AnimationClip(name, duration, clipTracks) };
}
