import * as T from '../vendor/three/build/three.module.js';

function align(values) {
  const q = new T.Quaternion(), prev = new T.Quaternion();
  for (let i = 0; i < values.length; i += 4) {
    q.fromArray(values, i);
    if (q.lengthSq() < 1e-14) throw Error('Invalid zero rotation.');
    q.normalize();
    if (i && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    q.toArray(values, i);
    prev.copy(q);
  }
}

// Read neighbours from the unmodified samples so correction cannot cascade.
function filter(track, strength, threshold) {
  const {times, values} = track, n = track.getValueSize();
  const Point = n === 4 ? T.Quaternion : T.Vector3;
  const a = new Point(), b = new Point(), c = new Point();
  const out = values.slice();
  for (let i = 1; i < times.length - 1; i++) {
    a.fromArray(values, (i-1)*n);
    b.fromArray(values, i*n);
    c.fromArray(values, (i+1)*n);
    const t = (times[i]-times[i-1]) / (times[i+1]-times[i-1]);
    if (threshold) {
      if (a.distanceTo(b) <= threshold || b.distanceTo(c) <= threshold) continue;
      a.lerp(c,t);
      if (a.distanceTo(b) <= threshold) continue;
      a.toArray(out,i*n);
    } else if (n === 4) {
      b.slerp(a.slerp(c,t),strength/2).toArray(out,i*n);
    } else {
      b.lerp(a.lerp(c,t),strength/2).toArray(out,i*n);
    }
  }
  track.values = out;
}

export function cleanMotion(clip,{fps=30,smooth=0,spike=0,inPlace=false,root=''}={}) {
  if (![fps,smooth,spike].every(Number.isFinite) || fps<1 || fps>240 ||
      smooth<0 || smooth>1 || spike<0 || typeof inPlace !== 'boolean' || typeof root !== 'string')
    throw Error('Use 1–240 fps, smoothing from 0 to 1 and a nonnegative spike threshold.');
  const {duration,tracks} = clip;
  if (!Number.isFinite(duration) || duration<=0 || duration>3600 || !tracks?.length)
    throw Error('Select a nonempty motion up to one hour long.');
  const requested = duration*fps;
  const nearest = Math.round(requested);
  const frames = nearest>0 && Math.fround(nearest/fps)===Math.fround(duration)
    ? nearest : Math.ceil(requested);
  if ((frames+1)*tracks.length > 500000) throw Error('Lower the frame rate or shorten the clip.');
  const names = new Set();
  let count = 0;
  for (const track of tracks) {
    const {name,times,values} = track;
    const rotation = name.endsWith('.quaternion');
    if (!(rotation ? track instanceof T.QuaternionKeyframeTrack :
        /\.(position|scale)$/.test(name) && track instanceof T.VectorKeyframeTrack) ||
        track.getInterpolation() !== T.InterpolateLinear || track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline ||
        names.has(name)) throw Error('Cleanup requires unique linear transform tracks: '+name);
    names.add(name);
    count += times.length;
    if (!times.length || count>1000000 || values.length !== times.length*(rotation?4:3) ||
        !values.every(Number.isFinite) || !times.every((v,i)=>Number.isFinite(v) && v>=0 &&
          v<=Math.fround(duration) && (!i || v>times[i-1])))
      throw Error('Invalid or excessive keys on '+name);
  }
  const target = root.endsWith('.position') ? root : root+'.position';
  if (inPlace && (!root || !names.has(target))) throw Error('Choose a root with a position track.');
  // Avoid a short last interval that skews corner motion and smoothing.
  const grid = Float32Array.from({length:frames+1},(_,i)=>duration*i/frames);
  if (!grid.every((v,i)=>!i||v>grid[i-1])) throw Error('Clip too short to resample.');
  const output = tracks.map(source=>{
    const track = source.clone(), n = track.getValueSize();
    if (n===4) align(track.values);
    if (spike && track.name.endsWith('.position')) filter(track,1,spike);
    const sampler = track.createInterpolant();
    const values = new Float32Array(grid.length*n);
    for (let i=0;i<grid.length;i++) values.set(sampler.evaluate(grid[i]),i*n);
    track.times = grid.slice();
    track.values = values;
    if (smooth) filter(track,smooth,0);
    if (n===4) align(track.values);
    if (inPlace && track.name===target) {
      for (let i=3;i<values.length;i+=3) {
        track.values[i]=track.values[0];
        track.values[i+2]=track.values[2];
      }
    }
    return track;
  });
  return new T.AnimationClip(clip.name,duration,output,clip.blendMode);
}
