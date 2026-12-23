// Compact form of a rig bone track inside a project package: one array per channel,
// 8 decimals, and a channel that never changes stored once. Times stay exact.
// `keyframes` becomes an object, which builds that predate this refuse to load.
const CHANNELS = {position:3, quaternion:4, scale:3};
const round = v => Math.round(v * 1e8) / 1e8;

export function packTrack({keyframes, ...track}) {
  const packed = {packed:1, time:keyframes.map(k => k.time)};
  for (const name of Object.keys(CHANNELS)) {
    const rows = keyframes.map(k => k.transform[name].map(round));
    const constant = rows.every(r => r.every((v,i) => v === rows[0][i]));
    packed[name] = constant ? rows[0] ?? [] : rows.flat();
  }
  const eased = keyframes.flatMap((k,i) => k.ease ? [[i,k.ease]] : []);
  if (eased.length) packed.ease = Object.fromEntries(eased);
  return {...track, keyframes:packed};
}

// Values are validated afterwards by createAnimationTrack; this checks only the shape.
export function unpackTrack(track) {
  const data = track?.keyframes;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return track;
  const fail = () => { throw new TypeError('Packed animation keys are damaged.'); };
  const {time, ease = {}} = data;
  if (data.packed !== 1 || !Array.isArray(time) || time.length > 10000 ||
      Object.keys(ease).some(i => !time[i] && time[i] !== 0)) fail();
  for (const [name,size] of Object.entries(CHANNELS))
    if (!Array.isArray(data[name]) || (time.length && data[name].length !== size && data[name].length !== size * time.length)) fail();
  const row = (name,i) => {
    const size = CHANNELS[name], start = data[name].length === size ? 0 : i * size;
    return data[name].slice(start, start + size);
  };
  return {...track, keyframes:time.map((at,i) => ({time:at, ...(ease[i] ? {ease:ease[i]} : {}),
    transform:{position:row('position',i), quaternion:row('quaternion',i), scale:row('scale',i)}}))};
}
