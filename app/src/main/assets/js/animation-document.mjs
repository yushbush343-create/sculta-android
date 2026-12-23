import {createAnimationTrack} from './animation-core.mjs';

// Absolute TRS relative to the parent (root bones relative to the owning object).
// Bind is the pose at skin binding, rest is the authored neutral pose.
// A null metersPerUnit means unknown scale. Morph values are signed weights.
const header = {format:'sculta-animation', version:1, timeUnit:'seconds',
  quaternionOrder:'xyzw', transformSpace:'parent-local'};

function id(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128)
    throw new TypeError('Invalid animation ID.');
  return value;
}

function target(objectId, channelId) {
  return JSON.stringify([id(objectId), id(channelId)]);
}

function unique(set, key) {
  if (set.has(key)) throw new RangeError('Duplicate animation target.');
  set.add(key);
}

function checkPose(pose) {
  for (const [name,size] of [['position',3],['quaternion',4],['scale',3]]) {
    const v = pose?.[name];
    if (!Array.isArray(v) || v.length !== size || !Array.from(v).every(Number.isFinite))
      throw new TypeError('Invalid animation transform ' + name);
  }
  if (!Number.isFinite(Math.hypot(...pose.quaternion))) throw new RangeError('Quaternion overflow.');
}

function normalizePose(transform) {
  checkPose(transform);
  return createAnimationTrack('pose', [{time:0,transform}]).keyframes[0].transform;
}

function normalizeBones(bones) {
  const parents = new Map();
  const result = Array.from(bones, ({objectId,boneId,parentId,bind,rest}) => {
    const key = target(objectId,boneId);
    if (parents.has(key)) throw new RangeError('Duplicate bone ID.');
    parents.set(key, parentId === null ? null : target(objectId,parentId));
    return {objectId,boneId,parentId,bind:normalizePose(bind),rest:normalizePose(rest)};
  });
  const resolved = new Set();
  for (let key of parents.keys()) {
    const path = new Set();
    while (key !== null && !resolved.has(key)) {
      if (!parents.has(key)) throw new RangeError('Missing bone parent.');
      if (path.has(key)) throw new RangeError('Bone parent cycle.');
      path.add(key);
      key = parents.get(key);
    }
    for (const visited of path) resolved.add(visited);
  }
  return {result,resolved};
}

function morphKeys(keys) {
  const sorted = Array.from(keys, ({time,value}) => {
    if (!Number.isFinite(time) || time < 0 || time > 3600 || !Number.isFinite(value))
      throw new RangeError('Invalid morph key.');
    return {time,value};
  }).sort((a,b)=>a.time-b.time);
  for (let i=1; i<sorted.length; i++)
    if (sorted[i].time === sorted[i-1].time) throw new RangeError('Duplicate morph time.');
  return sorted;
}

export function createAnimationDocument({animationTracks=[], bones=[], boneTracks=[], morphTracks=[],
  metersPerUnit=null} = {}) {
  if (metersPerUnit !== null && (!Number.isFinite(metersPerUnit) || metersPerUnit <= 0))
    throw new RangeError('Invalid meters per unit.');
  if (![animationTracks,bones,boneTracks,morphTracks].every(Array.isArray) ||
      bones.length > 10000 || animationTracks.length + boneTracks.length + morphTracks.length > 500)
    throw new RangeError('Invalid animation arrays or track limit exceeded.');

  const {result,resolved} = normalizeBones(bones);
  // Object and morph keys share the project's 10,000. Rig keys have no project total, and a baked take exceeds that.
  const remaining = {keys: 10000, bone: 100000};
  function tracks(list, kind) {
    const seen = new Set();
    return Array.from(list, ({objectId,boneId,morphId,keyframes,step}) => {
      if (!Array.isArray(keyframes) || (remaining[kind === 'bone' ? 'bone' : 'keys'] -= keyframes.length) < 0)
        throw new RangeError('Invalid keys or keyframe limit exceeded.');
      if (step !== undefined && typeof step !== 'boolean') throw new TypeError('Invalid step flag.');
      if (kind === 'morph') {
        unique(seen,target(objectId,morphId));
        return {objectId,morphId,keyframes:morphKeys(keyframes),...(step ? {step} : {})};
      }
      if (kind === 'bone') {
        const key = target(objectId,boneId);
        if (!resolved.has(key)) throw new RangeError('Missing animation bone.');
        unique(seen,key);
      } else unique(seen,id(objectId));
      for (const key of keyframes) {
        if (!Number.isFinite(key.time)) throw new TypeError('Invalid key time.');
        checkPose(key.transform);
      }
      const track = createAnimationTrack(objectId,keyframes,step);
      return kind === 'bone' ? {...track,boneId} : track;
    });
  }
  return {...header,metersPerUnit,bones:result,animationTracks:tracks(animationTracks,'object'),
    boneTracks:tracks(boneTracks,'bone'),morphTracks:tracks(morphTracks,'morph')};
}

function validate(doc) {
  if (Object.entries(header).some(([key,value])=>doc?.[key] !== value))
    throw new TypeError('Unsupported animation document version or conventions.');
  for (const field of ['metersPerUnit','animationTracks','bones','boneTracks','morphTracks'])
    if (doc[field] === undefined) throw new TypeError('Missing animation field ' + field);
  return createAnimationDocument(doc);
}

export function serializeAnimationDocument(doc) {
  return JSON.stringify(validate(doc));
}

export function parseAnimationDocument(json) {
  const doc = JSON.parse(json);
  // Legacy input is the normalized animationTracks array from project-core.
  return Array.isArray(doc) ? createAnimationDocument({animationTracks:doc}) : validate(doc);
}
