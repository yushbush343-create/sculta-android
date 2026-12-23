import test from 'node:test';
import assert from 'node:assert/strict';
import {Mesh,PlaneGeometry,BoxGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {unwrap} from '../app/src/main/assets/js/uv.mjs';
import {geometryMaps,fieldBinding} from '../app/src/main/assets/js/surface-fields.mjs';

function fold(g){
  const m=g.toNonIndexed();
  const packed=unwrap(g,[],false,128);
  m.attributes.uv.array.set(packed.uv);
  return new Mesh(m);
}
test('mesh fields distinguish face exposure, orientation, surface curvature and real recesses',async()=>{
  const plane=new Mesh(new PlaneGeometry());
  plane.rotation.x=-Math.PI/2;
  const flat=await geometryMaps(plane,64);
  const center=(32*64+32)*4;
  assert.deepEqual([...flat.slice(center,center+4)],[0,255,255,255]);
  plane.rotation.x=Math.PI/2;
  const bottom=await geometryMaps(plane,64);
  assert.deepEqual([...bottom.slice(center,center+4)],[0,255,0,255]);
  const box=fold(new BoxGeometry());
  const edge=await geometryMaps(box,128);
  assert(edge.some((v,i)=>i%4===0&&v>20),'box edge has no curvature');
  const floor=new PlaneGeometry().toNonIndexed(),cover=new PlaneGeometry().translate(0,0,.05).toNonIndexed();
  for(const [name,attr] of Object.entries(floor.attributes)){
    const joined=new Float32Array([...attr.array,...cover.attributes[name].array]);
    if(name==='uv')for(let i=0;i<joined.length;i+=2)joined[i]=joined[i]*.46+(i<attr.array.length?.01:.53);
    floor.setAttribute(name,new attr.constructor(joined,attr.itemSize));
  }
  const recess=await geometryMaps(new Mesh(floor),64);
  assert(recess[(32*64+16)*4+1]<64);
  assert.equal(recess[(32*64+48)*4+1],255);
});
test('field reuse is bounded to a single mesh revision, supports abort and rejects UV aliases',async()=>{
  const plane=new Mesh(new PlaneGeometry());
  const binding=fieldBinding(plane);
  assert(binding.valid());
  plane.rotateX(.3);
  assert(!binding.valid());
  const next=fieldBinding(plane);
  plane.geometry.attributes.position.needsUpdate=true;
  assert(!next.valid());
  const ctrl=new AbortController();
  ctrl.abort();
  await assert.rejects(geometryMaps(plane,64,ctrl.signal),{name:'AbortError'});
  await assert.rejects(geometryMaps(new Mesh(new BoxGeometry()),64),/overlap/i);
  await assert.rejects(geometryMaps(plane,8192),/resolution/i);
});
test('world up survives dilation and changed geometry is rejected during baking',async()=>{
  const plane=new Mesh(new PlaneGeometry());
  plane.rotation.x=-Math.PI/2;
  const uv=plane.geometry.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,.25+.5*uv.getX(i),.25+.5*uv.getY(i));
  const fields=await geometryMaps(plane,64);
  assert.deepEqual([...fields.slice((32*64+14)*4,(32*64+15)*4)],[0,255,255,255]);
  await assert.rejects(geometryMaps(plane,64,undefined,()=>{plane.position.y++;}),/changed/i);
});
test('weather graph variants expose editable geometry masks and only request mesh inputs where connected',async()=>{
  const {weathered}=await import('../app/src/main/assets/js/surface-weather.mjs');
  const {shader,editGraph}=await import('../app/src/main/assets/js/surface-graph.mjs');
  const g=weathered();
  const plan=shader(g,'map');
  assert.equal(plan.fields,true);
  for(const id of ['dirt','rust','wear','scratch','dust'])assert(plan.order.includes(id));
  assert.equal(shader(g,'aoMap').fields,true);
  const cleared=editGraph(g,{id:'out',port:'map',from:'paint'});
  assert.equal(shader(cleared,'map').fields,false);
  assert.deepEqual(shader(JSON.parse(JSON.stringify(g)),'map'),plan);
});
