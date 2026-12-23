import {graph,node,freeId,validTitle,validateGraph} from './surface-graph.mjs';
export {makeGroup,expandGroup} from './surface-graph.mjs';

const key='sculta.shader.library.v1';
function check(name,value){
  if(!validTitle(name))throw Error('Use a name of 1–32 letters, spaces or numbers.');
  if(value?.type==='group')validateGraph(graph([value,node('surface',freeId([value]))]));
  else validateGraph(value);
}
export function loadLibrary(storage){
  const entries=new Map();
  const raw=storage.getItem(key);
  if(!raw)return entries;
  if(raw.length>1048576)throw Error('Shader library exceeds 1 MiB.');
  const rows=JSON.parse(raw);
  if(!Array.isArray(rows)||rows.length>32)throw Error('Invalid shader library.');
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==2)continue;
    try{check(...row);entries.set(...row);}catch{/* Quarantine invalid entries. */}
  }
  return entries;
}
export function storeEntry(storage,name,value){
  const entries=loadLibrary(storage);
  if(value===null)entries.delete(name);
  else{
    check(name,value);
    if(entries.has(name))throw Error('Name exists. Choose another name.');
    if(entries.size>=32)throw Error('Remove a preset first. The library holds 32 items.');
    entries.set(name,value);
  }
  const raw=JSON.stringify([...entries]);
  if(raw.length>1048576)throw Error('The library holds up to 1 MiB.');
  storage.setItem(key,raw);
  return entries;
}

// Read only a bounded PNG created from the base paint. Never fetch a URL
// supplied by a project, and check the header before asking the codec to run.
export async function referenceImage(base,saved){
  const canvas=document.createElement('canvas');
  const size=Math.min(512,base.width);
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d');
  if(saved!==undefined){
    if(typeof saved!=='string'||saved.length>1500000||!saved.startsWith('data:image/png;base64,iVBORw0KGgo'))
      throw Error('Invalid graph reference.');
    const bytes=Uint8Array.from(atob(saved.slice(22,54)),s=>s.charCodeAt(0));
    const header=new DataView(bytes.buffer);
    if(header.getUint32(16)!==size||header.getUint32(20)!==size)throw Error('Invalid graph reference dimensions.');
    const img=new Image();
    img.src=saved;
    await img.decode();
    ctx.drawImage(img,0,0);
  }else ctx.drawImage(base,0,0,size,size);
  return {image:ctx.getImageData(0,0,size,size),png:saved??canvas.toDataURL()};
}
