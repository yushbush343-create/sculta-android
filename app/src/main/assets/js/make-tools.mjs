import * as T from '../vendor/three/build/three.module.js';
import {ready} from './library.mjs';
import {placeBeside} from './starter-models.mjs';
import {SHAPE_KINDS,drawMesh,shapeMesh} from './sketch-core.mjs';
import {TREE_KINDS,textMesh,treeMesh,scatterMesh} from './make-core.mjs';

const SEASONS={summer:['#5b4636','#8b6b4f','#2f5d27','#8fbf4d'],autumn:['#4d3a2d','#7d6048','#a33a12','#f0b030'],blossom:['#4a3733','#7a5c55','#e58fb0','#fff0f5'],snow:['#4e4a48','#8a8482','#b9cddb','#ffffff']};
const FONTS=['sans','serif'],fonts={};
let mcp=null;
/** sculta_add_text, sculta_add_tree and sculta_scatter. */
export const runMakeTool=(name,args)=>{ if(!mcp) throw Error('The make tools are not ready.'); return mcp(name,args); };

function build(data,material,name) {
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(data.positions,3));
  g.setAttribute('normal',new T.Float32BufferAttribute(data.normals,3));
  if(data.uv) g.setAttribute('uv',new T.Float32BufferAttribute(data.uv,2));
  g.setIndex(data.indices);
  const mesh=new T.Mesh(g,material);
  mesh.name=name+'_'+mesh.uuid.slice(0,8);
  return mesh;
}
function paint(color,name) {
  if(!/^#[0-9a-f]{6}$/i.test(color)) throw Error('Color looks like #ff8800.');
  return new T.MeshStandardMaterial({color,roughness:.45,name});
}
function treeMaterial(season) {
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d'),[barkLow,barkHigh,leafLow,leafHigh]=SEASONS[season];
  canvas.width=canvas.height=64;
  for(const [x,low,high] of [[0,barkLow,barkHigh],[32,leafLow,leafHigh]]) {
    const fade=ctx.createLinearGradient(0,64,0,0); fade.addColorStop(0,low); fade.addColorStop(1,high);
    ctx.fillStyle=fade; ctx.fillRect(x,0,32,64);
  }
  const map=new T.CanvasTexture(canvas); map.colorSpace=T.SRGBColorSpace;
  return new T.MeshStandardMaterial({map,roughness:.85,side:T.DoubleSide,name:'Tree'});
}

export function bindMakeTools(view,busy,checkpoint,refresh) {
  const panel=document.getElementById('make'),el=id=>document.getElementById('make-'+id);
  let pending=false;
  const status=text=>{ el('status').textContent=text; };
  const reach=v=>{ const b=new T.Box3().setFromObject(v.modelRoot); return b.isEmpty()?1:Math.max(...b.getSize(new T.Vector3()).toArray())||1; };
  const finish=v=>{ v.fit(); refresh(); checkpoint(); };
  const facts=(mesh,extra)=>({success:true,name:mesh.name,uuid:mesh.uuid,triangles:mesh.geometry.index.count/3,position:mesh.position.toArray(),...extra});

  async function text({text,font='sans',size,share=.3,depth,bevel,color='#d9d4ff'}) {
    if(!FONTS.includes(font)) throw Error('Choose '+FONTS.join(' or ')+'.');
    let v=view(); ready(v); const root=v.modelRoot;
    fonts[font]??=await fetch(new URL(`../fonts/droid-${font}-bold.json`,import.meta.url)).then(r=>{ if(!r.ok) throw Error('Could not read the font.'); return r.json(); });
    if(root!==view()?.modelRoot) throw Error('Scene changed. Try again.');
    ready(v);
    const data=textMesh(fonts[font],{text,size:size??reach(v)*share,depth,bevel});
    const mesh=build(data,paint(color,'Text'),'Text');
    placeBeside(v,mesh); v.insertLibraryMesh(mesh); finish(v);
    return facts(mesh);
  }
  function tree({kind='oak',season='summer',seed=Math.floor(Math.random()*1e6),leaves=1,size,share=1.2}) {
    if(!Object.hasOwn(SEASONS,season)) throw Error('Choose '+Object.keys(SEASONS).join(', ')+'.');
    const v=view(); ready(v);
    const mesh=build(treeMesh({kind,seed,leaves,size:size??reach(v)*share}),treeMaterial(season),kind[0].toUpperCase()+kind.slice(1)+'_tree');
    placeBeside(v,mesh); v.insertLibraryMesh(mesh); finish(v);
    return facts(mesh,{seed});
  }
  function part(v,id,label) {
    const mesh=v.modelRoot.getObjectByProperty('uuid',id);
    if(!mesh?.isMesh||!mesh.visible) throw Error(`Choose a visible part for the ${label}.`);
    const g=mesh.geometry,{position,normal,uv}=g.attributes;
    if(mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.morphTargetInfluences?.length||Array.isArray(mesh.material)||!normal) throw Error(`The ${label} must be a plain part with one material and no rig.`);
    if(position.count>200000) throw Error(`The ${label} is too detailed. Decimate it first.`);
    const read=(a,n)=>{ const out=[]; for(let i=0;i<a.count;i++) for(let k=0;k<n;k++) out.push(a.getComponent(i,k)); return out; };
    mesh.updateWorldMatrix(true,false);
    return {mesh,positions:read(position,3),normals:read(normal,3),uv:uv&&read(uv,2),indices:g.index?Array.from(g.index.array):Array.from({length:position.count},(_,i)=>i),matrix:mesh.matrixWorld.toArray()};
  }
  function scatter({source,ground,...options}) {
    const v=view(); ready(v);
    if(source===ground) throw Error('Choose two different parts: what to copy and where to put it.');
    const a=part(v,source,'part to copy'),data=scatterMesh(a,part(v,ground,'surface'),options);
    const mesh=build(data,a.mesh.material.clone(),'Scatter');
    v.modelRoot.updateWorldMatrix(true,false); mesh.applyMatrix4(v.modelRoot.matrixWorld.clone().invert());
    v.insertLibraryMesh(mesh); finish(v);
    return facts(mesh,{copies:data.copies});
  }
  function shape({color='#8fc7d6',size,share=.6,...options}) {
    const v=view(); ready(v);
    const material=paint(color,'Shape'),mesh=build(shapeMesh({...options,size:size??reach(v)*share}),material,options.kind[0].toUpperCase()+options.kind.slice(1));
    placeBeside(v,mesh); v.insertLibraryMesh(mesh); finish(v);
    return facts(mesh);
  }
  function draw({color='#8fc7d6',...options}) {
    const v=view(); ready(v);
    const material=paint(color,'Drawing'),mesh=build(drawMesh(options),material,'Drawing');
    if(!options.stay) placeBeside(v,mesh);
    v.insertLibraryMesh(mesh); finish(v);
    return facts(mesh);
  }
  const tools={sculta_add_shape:shape,sculta_draw:draw,sculta_add_text:text,sculta_add_tree:tree,sculta_scatter:scatter};
  mcp=async(name,args)=>{
    if(pending) throw Error('Wait for the current operation.');
    pending=true;
    try { return await tools[name](args); } finally { pending=false; }
  };
  const press=(id,name,read,done,say=status)=>(document.getElementById('sketch-'+id)??el(id)).addEventListener('click',async()=>{
    if(busy()) return say('Wait for the current operation.');
    try { say(done(await mcp(name,read()))+' Undo removes it.'); lists(); }
    catch(error) { say(error?.message||'That did not work.'); }
  });
  const number=id=>el(id).valueAsNumber;
  press('text-add','sculta_add_text',()=>({text:el('text').value,font:el('font').value,color:el('color').value,share:number('text-size')/100,depth:number('depth')/100}),r=>`Text added, ${r.triangles.toLocaleString('en')} triangles.`);
  press('tree-add','sculta_add_tree',()=>({kind:el('kind').value,season:el('season').value,leaves:number('leaves')/100,share:number('tree-size')/100}),r=>`Tree added, ${r.triangles.toLocaleString('en')} triangles. Tap again for a different one.`);
  press('scatter-add','sculta_scatter',()=>({source:el('source').value,ground:el('ground').value,count:number('count'),scale:number('scale')/100,upright:el('upright').checked,seed:Math.floor(Math.random()*1e6)}),r=>`${r.copies} copies placed.`+(r.copies<number('count')?' No room for more at this size.':''));
  function lists() {
    const items=(view()?.sceneItems??[]).filter(i=>i.type==='Mesh');
    for(const id of ['source','ground']) {
      const old=el(id).value;
      el(id).replaceChildren(...items.map((item,i)=>new Option((i+1)+' · '+item.name,item.id)));
      if(items.some(i=>i.id===old)) el(id).value=old; else if(id==='source'&&items.length) el(id).value=items.at(-1).id;
    }
  }
  bindSketch(press,reach,view);
  panel.addEventListener('toggle',()=>{ if(panel.open) lists(); });
  for(const id of ['source','ground']) el(id).addEventListener('pointerdown',lists);
  el('kind').append(...TREE_KINDS.map(k=>new Option(k[0].toUpperCase()+k.slice(1),k)));
  el('season').append(...Object.keys(SEASONS).map(k=>new Option(k[0].toUpperCase()+k.slice(1),k)));
}

// The drawing pad. Points are kept as 0 to 1 across the pad, with y pointing down.
function bindSketch(press,reach,view) {
  const el=id=>document.getElementById('sketch-'+id),pad=el('pad'),ctx=pad.getContext('2d'),strokes=[];
  let live=null;
  const say=text=>{ el('status').textContent=text; },number=id=>el(id).valueAsNumber;
  const all=()=>el('mirror').checked?strokes.flatMap(s=>s.every(([x])=>Math.abs(x-.5)<.01)?[s]:[s,s.map(([x,y])=>[1-x,y])]):strokes;
  function show() {
    const n=pad.width,wide=el('mode').value==='solid'?6:Math.max(4,2*n*(number('radius')||1)/100);
    ctx.clearRect(0,0,n,n); ctx.lineCap=ctx.lineJoin='round'; ctx.lineWidth=2; ctx.strokeStyle='#3a3550';
    ctx.beginPath(); ctx.moveTo(n/2,0); ctx.lineTo(n/2,n); ctx.stroke();
    ctx.strokeStyle=el('color').value; ctx.lineWidth=wide;
    for(const s of all()) { ctx.beginPath(); ctx.moveTo(s[0][0]*n,s[0][1]*n); for(const p of s) ctx.lineTo(p[0]*n,p[1]*n); if(el('mode').value==='solid') ctx.closePath(); ctx.stroke(); }
  }
  // Ramer-Douglas-Peucker: drop the points a straight line already covers.
  function simple(s,slack=.006) {
    if(s.length<3) return s;
    const [a,b]=[s[0],s.at(-1)],l=Math.hypot(b[0]-a[0],b[1]-a[1]);let far=0,at=0;
    s.forEach((p,i)=>{ const d=l?Math.abs((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]))/l:Math.hypot(p[0]-a[0],p[1]-a[1]); if(d>far) { far=d; at=i; } });
    return far<=slack?[a,b]:[...simple(s.slice(0,at+1),slack).slice(0,-1),...simple(s.slice(at),slack)];
  }
  const point=e=>{ const r=pad.getBoundingClientRect(); return [(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height].map(x=>Math.min(1,Math.max(0,x))); };
  // A quick stroke would otherwise count as a fling, and the browser swallows the tap after one.
  pad.addEventListener('touchstart',e=>e.preventDefault(),{passive:false});
  pad.addEventListener('pointerdown',e=>{
    if(live||!e.isPrimary) return;
    if(strokes.length>=20) return say('That is 20 strokes. Make it 3D or clear the drawing.');
    e.preventDefault(); pad.setPointerCapture(e.pointerId); live=[point(e)]; strokes.push(live); show();
  });
  pad.addEventListener('pointermove',e=>{ if(!live||!e.isPrimary) return; const p=point(e),q=live.at(-1); if(Math.hypot(p[0]-q[0],p[1]-q[1])>.004) { live.push(p); show(); } });
  const lift=e=>{ if(!live||!e.isPrimary) return; strokes[strokes.length-1]=simple(live); live=null; show(); };
  pad.addEventListener('pointerup',lift); pad.addEventListener('pointercancel',lift);
  for(const id of ['mode','mirror','radius','color']) el(id).addEventListener('input',show);
  el('back').addEventListener('click',()=>{ strokes.pop(); show(); });
  el('clear').addEventListener('click',()=>{ strokes.length=0; show(); });
  press('draw','sculta_draw',()=>{
    const scale=reach(view())*number('size')/100,mode=el('mode').value;
    if(!(scale>0)||!(number('radius')>0)) throw Error('Thickness and size must be more than zero.');
    return {mode,strokes:all().map(s=>s.map(([x,y])=>[(x-.5)*scale,(1-y)*scale])),radius:scale*number('radius')/100,depth:scale*number('radius')/100*2,color:el('color').value};
  },r=>`Drawing added, ${r.triangles.toLocaleString('en')} triangles.`,say);
  press('add','sculta_add_shape',()=>({kind:el('kind').value,count:Number.isFinite(number('count'))?number('count'):undefined,thickness:number('thickness')/100,seed:Math.floor(Math.random()*1e6),color:el('color').value}),r=>`Shape added, ${r.triangles.toLocaleString('en')} triangles.`,say);
  el('kind').append(...SHAPE_KINDS.map(k=>new Option(k[0].toUpperCase()+k.slice(1),k)));
  show();
}
