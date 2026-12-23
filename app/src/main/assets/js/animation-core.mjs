const MAX_KEYFRAMES = 10000;
const MAX_TIME = 60 * 60;

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be a finite number.`);
  return number;
}

function vector(value, length, label) {
  if (!Array.isArray(value) || value.length !== length) throw new TypeError(`${label} must contain ${length} numbers.`);
  return value.map((item) => finite(item, label));
}

function normalizeKeyframe(input) {
  if (!input || typeof input !== 'object') throw new TypeError('Keyframe data is required.');
  const time = finite(input.time, 'Keyframe time');
  if (time < 0 || time > MAX_TIME) throw new RangeError('Keyframe time must be between 0 and 3600 seconds.');
  const transform = input.transform;
  if (!transform || typeof transform !== 'object') throw new TypeError('Keyframe transform is required.');
  const quaternion = vector(transform.quaternion ?? [0, 0, 0, 1], 4, 'Quaternion');
  const length = Math.hypot(...quaternion);
  if (length < 1e-8) throw new RangeError('Quaternion cannot be zero.');
  const ease=input.ease;
  if(ease!=null&&(!Array.isArray(ease)||ease.length!==4||
    !ease.every(n=>Number.isFinite(n)&&n>=0&&n<=1))) throw new RangeError('Bézier handles need four values from 0 to 1.');
  return {
    time,
    ...(ease==null?{}:{ease:ease.slice()}),
    transform: {
      position: vector(transform.position ?? [0, 0, 0], 3, 'Position'),
      quaternion: Math.abs(length - 1) < 1e-7 ? quaternion : quaternion.map((value) => value / length),
      scale: vector(transform.scale ?? [1, 1, 1], 3, 'Scale')
    }
  };
}

export function createAnimationTrack(objectId, keyframes = [], step = false) {
  if (typeof objectId !== 'string' || !objectId.trim() || objectId.length > 128) {
    throw new TypeError('Animation target ID is required.');
  }
  if (!Array.isArray(keyframes) || keyframes.length > MAX_KEYFRAMES) throw new RangeError('Animation keyframes are invalid or exceed the limit.');
  const normalized = keyframes.map(normalizeKeyframe).sort((a, b) => a.time - b.time);
  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index - 1].time === normalized[index].time) throw new RangeError('A track cannot contain duplicate keyframe times.');
  }
  return { objectId, keyframes: normalized, ...(step === true ? {step:true} : {}) };
}

export function upsertKeyframe(track, input) {
  const current = createAnimationTrack(track?.objectId, track?.keyframes ?? [],track?.step);
  const keyframe = normalizeKeyframe(input);
  const oldKey=current.keyframes.find(k=>k.time===keyframe.time);
  if(input.ease===undefined&&oldKey?.ease)keyframe.ease=oldKey.ease.slice();
  const next = current.keyframes.filter((item) => item.time !== keyframe.time);
  if (next.length >= MAX_KEYFRAMES) throw new RangeError('Animation track has reached its keyframe limit.');
  next.push(keyframe);
  next.sort((a, b) => a.time - b.time);
  return { ...current, keyframes: next };
}

function slerp(a, b, t) {
  let end = [...b];
  let dot = a.reduce((sum, value, index) => sum + value * end[index], 0);
  if (dot < 0) {
    end = end.map((value) => -value);
    dot = -dot;
  }
  if (dot > 0.9995) {
    const result = a.map((value, index) => value + (end[index] - value) * t);
    const length = Math.hypot(...result) || 1;
    return result.map((value) => value / length);
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta = Math.sin(theta);
  const left = Math.sin((1 - t) * theta) / sinTheta;
  const right = Math.sin(t * theta) / sinTheta;
  return a.map((value, index) => value * left + end[index] * right);
}

export function bezierProgress([x1,y1,x2,y2],fraction) {
  if(fraction<=0)return 0;
  if(fraction>=1)return 1;
  const cubic=(a,b,t)=>3*a*t*(1-t)**2+3*b*t*t*(1-t)+t**3;
  let low=0,high=1;
  for(let i=0;i<28;i++){
    const mid=(low+high)/2;
    if(cubic(x1,x2,mid)<fraction)low=mid;else high=mid;
  }
  return cubic(y1,y2,(low+high)/2);
}

function between(leftKey,rightKey,at) {
  const fraction=(at-leftKey.time)/(rightKey.time-leftKey.time);
  const amount=leftKey.ease?bezierProgress(leftKey.ease,fraction):fraction;
  const lerp=(a,b)=>a.map((v,i)=>v+(b[i]-v)*amount);
  return {
    position:lerp(leftKey.transform.position,rightKey.transform.position),
    quaternion:slerp(leftKey.transform.quaternion,rightKey.transform.quaternion,amount),
    scale:lerp(leftKey.transform.scale,rightKey.transform.scale)
  };
}

// Bake only curved segments; linear and stepped keys keep their original sparse representation.
export function bakeAnimationKeys(track) {
  const keys=track.keyframes,baked=[];
  for(let i=0;i<keys.length;i++){
    const start=keys[i],end=keys[i+1];
    // The editable project keeps exact times. Float32 export can only encode
    // one pose at a rounded timestamp, so retain the last authored key there.
    if(baked.length&&Math.fround(baked.at(-1).time)===Math.fround(start.time)) baked[baked.length-1]=start;
    else baked.push(start);
    if(track.step||!start.ease||!end)continue;
    const count=Math.ceil((end.time-start.time)*30);
    if(baked.length+count>180000)throw new RangeError('Shorten Bézier tracks before exporting.');
    for(let f=1;f<count;f++){
      const time=start.time+(end.time-start.time)*f/count;
      if(Math.fround(time)<=Math.fround(baked.at(-1).time)||Math.fround(time)>=Math.fround(end.time))continue;
      baked.push({time,transform:between(start,end,time)});
    }
  }
  return baked;
}

// Compile a private snapshot once per edit. Callers may scrub in either direction.
export function compileAnimationTrack(track) {
  const normalized = createAnimationTrack(track?.objectId, track?.keyframes ?? [],track?.step);
  return time => sampleNormalized(normalized, time);
}

export function sampleAnimationTrack(track, time) {
  return compileAnimationTrack(track)(time);
}

function sampleNormalized(normalized, time) {
  const at = Math.max(0, finite(time, 'Playback time'));
  const keys = normalized.keyframes;
  if (!keys.length) return null;
  if (at <= keys[0].time) return structuredClone(keys[0].transform);
  if (at >= keys[keys.length - 1].time) return structuredClone(keys[keys.length - 1].transform);
  let low = 1, right = keys.length - 1;
  while (low < right) {
    const middle = (low + right) >>> 1;
    if (keys[middle].time < at) low = middle + 1;
    else right = middle;
  }
  const leftKey = keys[right - 1];
  const rightKey = keys[right];
  if(normalized.step) return structuredClone((at===rightKey.time?rightKey:leftKey).transform);
  if (at === rightKey.time) return structuredClone(rightKey.transform);
  return between(leftKey,rightKey,at);
}

export function animationDuration(tracks) {
  if (!Array.isArray(tracks)) throw new TypeError('Animation tracks must be an array.');
  return tracks.reduce((duration, track) => Math.max(duration, ...((track?.keyframes || []).map((key) => Number(key.time) || 0))), 0);
}

export function animationTimelineEnd(duration, minimum = 30) {
  const value = Number(duration);
  const floor = Number(minimum);
  if (!Number.isFinite(value) || !Number.isFinite(floor) || floor < 0) throw new TypeError('Timeline bounds must be finite and non-negative.');
  return Math.max(value, floor);
}
