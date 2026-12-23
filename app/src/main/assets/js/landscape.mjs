import {Mesh,MeshStandardMaterial,PlaneGeometry,BufferGeometry,Float32BufferAttribute} from '../vendor/three/build/three.module.js';
import {generate,defaults} from './landscape-core.mjs';
import {expandTerrainNode} from './gap19-terrain.mjs';

function build({width,heights,points,spec}){
  const grid=new PlaneGeometry(12,12,width-1,width-1).rotateX(-Math.PI/2);
  heights.forEach((h,i)=>grid.attributes.position.setY(i,h));
  grid.computeVertexNormals();
  const land=new Mesh(grid,new MeshStandardMaterial({color:0x98ad74,roughness:1}));
  land.name='Landscape';
  land.userData.scultaLandscape=spec;
  // Batch cones by tile so frustum culling works without requiring instanced GLB support.
  const tiles=new Map();
  for(const {x,y,z,index} of points){
    const key=Math.min(3,Math.floor((x+6)/3))+4*Math.min(3,Math.floor((z+6)/3));
    if(!tiles.has(key)) tiles.set(key,[]);
    const vertices=tiles.get(key),r=.15+(index%5)*.02;
    for(let i=0;i<6;i++){
      const edge=k=>[x+r*Math.cos(k*Math.PI/3),y-.08,z+r*Math.sin(k*Math.PI/3)];
      vertices.push(...edge(i),x,y+4*r,z,...edge(i+1),...edge(i),...edge(i+1),x,y-.08,z);
    }
  }
  for(const [key,vertices] of tiles){
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new Float32BufferAttribute(vertices,3));
    geometry.computeVertexNormals();
    const trees=new Mesh(geometry,new MeshStandardMaterial({color:0x215e47,roughness:.95}));
    trees.name='Grove_'+key;
    land.add(trees);
  }
  return land;
}

const el=id=>document.getElementById('land-'+id);
const key='sculta.landscapes.v1';
let terrainInsert;
export function insertAddonTerrainNode(group){if(!terrainInsert)throw Error('Landscape editor unavailable.');return terrainInsert(group);}
export function bindLandscape(view,create){
  let current,reference;
  const undo=[],canvas=el('map'),ctx=canvas.getContext('2d');
  const report=text=>el('status').textContent=text;
  const params=['seed','trees','spacing','detail','credit'];
  window.addEventListener('land-reference',e=>{reference=e.detail;});
  terrainInsert=group=>{preview(expandTerrainNode(read(),group));report('Addon node expanded into editable terrain graph. '+el('status').textContent);document.getElementById('landscape').open=true;return true;};
  function preview(input,remember=true){
    const start=performance.now(),result=generate(input);
    if(current&&remember){undo.push(current.spec);if(undo.length>32) undo.shift();}
    current=result;
    const {spec,width,heights,points}=result;
    for(const k of params) el(k).value=spec[k];
    el('graph').value=JSON.stringify({nodes:spec.nodes,output:spec.output},null,2);
    const cell=canvas.width/width;
    heights.forEach((h,i)=>{
      const l=Math.max(12,Math.min(90,40+12*h));
      ctx.fillStyle='hsl(185,25%,'+l+'%)';
      ctx.fillRect(i%width*cell,Math.floor(i/width)*cell,cell+1,cell+1);
    });
    ctx.fillStyle='#b0ff70';
    for(const {index} of points){
      ctx.beginPath();ctx.arc((index%width+.5)*cell,(Math.floor(index/width)+.5)*cell,3,0,2*Math.PI);ctx.fill();
    }
    report(points.length+' trees · '+(2*spec.detail**2+points.length*12)+' triangles · '+Math.round(performance.now()-start)+' ms preview'+
      (points.length<spec.trees?' · Reduce spacing to fit more trees.':''));
    el('undo').disabled=!undo.length;
  }
  function read(){
    const {nodes,output}=JSON.parse(el('graph').value);
    const input={...current.spec,nodes,output};
    for(const k of params) input[k]=k==='credit'?el(k).value:el(k).valueAsNumber??Number(el(k).value);
    return input;
  }
  const guard=fn=>async event=>{try{await fn(event);}catch(e){report(e.message);}};
  for(const k of params) el(k).onchange=guard(()=>preview(read()));
  el('apply').onclick=guard(()=>preview(read()));
  el('undo').onclick=guard(()=>preview(undo.pop(),false));
  function stamp(x,y){
    const b={x,y,height:el('height').valueAsNumber,radius:el('radius').valueAsNumber/100};
    preview({...read(),brushes:[...current.spec.brushes,b]});
  }
  canvas.onclick=guard(e=>stamp(e.offsetX/canvas.clientWidth,e.offsetY/canvas.clientHeight));
  el('stamp').onclick=guard(()=>stamp(el('x').valueAsNumber/100,el('z').valueAsNumber/100));
  el('reference').onclick=guard(()=>{
    if(!reference) throw Error('Trace an image in Vessel first.');
    preview({...read(),reference,nodes:[{id:'image',op:'reference'},{id:'relief',op:'scale',input:'image',value:2}],output:'relief'});
  });
  el('read').onclick=guard(()=>{
    const spec=view()?.modelRoot?.getObjectByName('Landscape')?.userData.scultaLandscape;
    if(!spec) throw Error('Open a landscape project first.');
    preview(spec);
  });
  function library(){return new Map(JSON.parse(localStorage.getItem(key)??'[]'));}
  function list(items){
    el('library').replaceChildren(...Array.from(items.keys(),name=>new Option(name,name)));
    el('open').disabled=el('remove').disabled=!items.size;
  }
  el('save').onclick=guard(()=>{
    const name=el('name').value.trim(),items=library();
    if(!name||items.has(name)||items.size>=32) throw Error('Use a new name. Up to 32 presets.');
    items.set(name,generate(read()).spec);
    localStorage.setItem(key,JSON.stringify([...items]));
    list(items);el('library').value=name;report('Preset saved on this device.');
  });
  el('open').onclick=guard(()=>preview(library().get(el('library').value)));
  el('remove').onclick=guard(()=>{
    const name=el('library').value,items=library();
    if(!confirm('Delete preset '+name+'?')) return;
    items.delete(name);localStorage.setItem(key,JSON.stringify([...items]));list(items);
  });
  el('create').onclick=guard(async()=>{
    const mesh=build(generate(read()));
    try{if(await create(mesh)) report('Landscape created. Save the project to keep the recipe.');}
    finally{mesh.traverse(m=>{m.geometry.dispose();m.material.dispose();});}
  });
  preview(defaults);
  try{list(library());}catch{report('Preset storage unavailable. You can still create a landscape.');}
}
