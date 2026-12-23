// The Procedural motion settings a Sculta project keeps: the last bake and the behaviours saved by name.
// What the settings say is checked when they are baked (procedural-motion.mjs); here only their shape and size.
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const settings=v=>object(v)&&Array.isArray(v.segments)&&v.segments.length>=1&&v.segments.length<=32&&v.segments.every(object);

export function proceduralData(data){
  if(data==null) return {};
  const saved=data.saved??[],names=new Set();
  if(data.version!==1||!(data.last==null||settings(data.last))||!Array.isArray(saved)||saved.length>16||
    !saved.every(b=>object(b)&&typeof b.name==='string'&&b.name.trim()&&b.name.length<=40&&!names.has(b.name)&&names.add(b.name)&&settings(b.settings))||
    JSON.stringify(data).length>65536) throw Error('Invalid procedural motion settings.');
  return {procedural:structuredClone({version:1,...(data.last?{last:data.last}:{}),saved:saved.map(({name,settings})=>({name,settings}))})};
}
