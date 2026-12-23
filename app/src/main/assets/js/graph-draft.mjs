const TYPES=['clip','blend','additive','transition','machine','states','space'];

export function inputsOf(node){
  if(node.type==='clip')return [];
  if(node.type==='states')return [...node.inputs];
  if(node.type==='space')return node.rows.flat();
  return [node.a,node.b];
}

// Point clip nodes at their clip by name and length, since clips can be added or removed.
export function resolveClips(draft,clips){
  const next=structuredClone(draft);
  for(const n of next.nodes){
    if(n.type!=='clip')continue;
    const same=c=>c&&c.name===n.source.name&&Math.abs(c.duration-n.source.duration)<1e-4;
    if(n.source){
      if(!same(clips[n.clip])){
        let found=clips.flatMap((c,i)=>same(c)?[i]:[]);
        if(found.length>1)found=found.filter(i=>clips[i].tracks.length===n.source.tracks);
        if(found.length===1)n.clip=found[0];
        else{n.lost=true;continue;}
      }
      delete n.lost;
    }
    const c=clips[n.clip];
    if(c)n.source={name:c.name,duration:c.duration,tracks:c.tracks.length};
  }
  return next;
}

// Structural validation also permits an incomplete graph while connecting sockets.
export function graphDraft(data) {
  if (data == null) return {};
  const bad = () => {throw Error('Invalid animation graph draft.');};
  const list = (v,max) => Array.isArray(v) && v.length <= max;
  if (data.version !== 1 || !Array.isArray(data.nodes) || !data.nodes.length ||
      data.nodes.length > 32 || typeof data.name !== 'string' || data.name.length > 64 ||
      !Number.isFinite(data.duration) || data.duration <= 0 || data.duration > 3600 ||
      data.fps !== 30 || JSON.stringify(data).length > 32768) bad();
  const parameters = data.parameters ?? {};
  if (typeof parameters !== 'object' || Array.isArray(parameters) || Object.keys(parameters).length > 16 ||
      !Object.values(parameters).every(Number.isFinite)) bad();
  const curves = data.curves ?? {};
  if (typeof curves !== 'object' || Array.isArray(curves) || !Object.entries(curves).every(([name,keys]) =>
      Object.hasOwn(parameters,name) && list(keys,64) && keys.length && keys.every((k,i) =>
        k && Number.isFinite(k.time) && k.time >= 0 && Number.isFinite(k.value) && (!i || k.time > keys[i-1].time)))) bad();
  const ids = new Set();
  for (const node of data.nodes) {
    if (!node || typeof node.id !== 'string' || !/^[a-z]\d*$/.test(node.id) || ids.has(node.id) ||
        !TYPES.includes(node.type) ||
        ![node.x,node.y].every(n=>Number.isFinite(n)&&n>=0&&n<=4096) ||
        (node.type==='clip' && (!Number.isInteger(node.clip)||node.clip<0)) ||
        (node.group!=null && typeof node.group!=='string') ||
        (node.mask!=null && !(list(node.mask,512) && node.mask.every(m=>typeof m==='string')))) bad();
    if (node.type==='states') {
      if (!list(node.inputs,8) || !node.inputs.includes(node.initial) || !list(node.transitions,32) ||
          !list(node.events,64) || !node.transitions.every(t=>t&&typeof t==='object') ||
          !node.events.every(e=>e&&Number.isFinite(e.time)&&Number.isFinite(e.value)&&typeof e.param==='string')) bad();
    } else if (node.type==='space') {
      if (!list(node.xs,8) || (node.ys!=null&&!list(node.ys,8)) || !list(node.rows,8) ||
          !node.rows.every(r=>list(r,8))) bad();
    } else if (node.type!=='clip') {
      if (typeof node.a!=='string'||typeof node.b!=='string') bad();
      if (node.type==='machine' && (!Number.isFinite(node.exit)||!Number.isFinite(node.stop))) bad();
      if (node.type==='transition'||node.type==='machine') {
        if (!Number.isFinite(node.start)||!Number.isFinite(node.duration)) bad();
      } else if (!Number.isFinite(node.weight) && !Object.hasOwn(parameters,node.weight)) bad();
    }
    ids.add(node.id);
  }
  if (!ids.has(data.output)) bad();
  for (const node of data.nodes) if (!inputsOf(node).every(id=>ids.has(id))) bad();
  return {graphDraft:structuredClone(data)};
}
