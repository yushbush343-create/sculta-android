import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.core.js';
import {createModifier,evaluateModifierStack as run,restoreModifiers,moveModifier} from '../app/src/main/assets/js/modifier-core.mjs';

function data(g){
  return {positions:Array.from(g.attributes.position.array),indices:Array.from(g.index.array),uv:Array.from(g.attributes.uv.array)};
}
const plane=data(new PlaneGeometry(2,2)),box=data(new BoxGeometry(2,2,2));
const target=data(new BoxGeometry(2,2,2).translate(1,0,0));
const mod=(type,params={})=>({...createModifier(type,type),...params});
function volume({positions:p,indices:t}) {
  let v=0;
  for(let i=0;i<t.length;i+=3) {
    const [a,b,c]=[t[i]*3,t[i+1]*3,t[i+2]*3];
    for(let j=0;j<3;j++) v+=p[a+j]*(p[b+(j+1)%3]*p[c+(j+2)%3]-p[b+(j+2)%3]*p[c+(j+1)%3]);
  }
  return v/6;
}
test('subdivision shares midpoints and preserves UVs',()=>{
  const m=run(plane,[mod('subdivision')]);
  assert.equal(m.indices.length,24);
  assert.equal(m.uv.length,18);
  assert.equal(plane.positions.length,12);
});
test('solidify seals a plane, array copies UVs and offset geometry',()=>{
  const m=run(plane,[mod('solidify',{thickness:.25}),mod('array',{count:3,offset:4})]);
  assert.equal(m.indices.length,108);
  assert.equal(m.uv.length,48);
  assert.equal(Math.max(...m.positions),9);
  assert.equal(volume(m),3);
});
test('boolean operations preserve correct solid volume and finite UVs',()=>{
  for(const [operation,expected] of [['subtract',4],['add',12],['intersect',4]]) {
    const m=run(box,[mod('boolean',{operation,target})]);
    assert.ok(Math.abs(volume(m)-expected)<1e-5);
    assert.equal(m.uv.length,m.positions.length/3*2);
    assert.ok(m.uv.every(Number.isFinite));
  }
  assert.throws(()=>run(plane,[mod('boolean',{target})]));
});
test('shrinkwrap blends to closest point on target triangles',()=>{
  const m=run(plane,[mod('shrinkwrap',{target:data(new PlaneGeometry(4,4).translate(0,0,2)),strength:.5})]);
  assert.equal(m.positions[2],1);
});
test('smooth changes positions and decimation reduces triangles while retaining UVs',()=>{
  const grid=data(new PlaneGeometry(2,2,8,8));
  const sm=run(grid,[mod('smooth')]);
  assert.notEqual(sm.positions[0],grid.positions[0]);
  const m=run(grid,[mod('decimate')]);
  assert.ok(m.indices.length<grid.indices.length);
  assert.equal(m.uv.length,m.positions.length/3*2);
});
test('reorder changes preview and serialized stack reproduces it',()=>{
  const first=[mod('smooth'),mod('subdivision')],next=moveModifier(first,'smooth',1);
  assert.notDeepEqual(run(plane,first).positions,run(plane,next).positions);
  const saved=restoreModifiers(JSON.parse(JSON.stringify({...plane,stack:next})));
  assert.deepEqual(run(saved.base,saved.stack),run(plane,next));
});
test('guard runaway growth, invalid targets and out of range settings',()=>{
  assert.throws(()=>run(box,[mod('array',{count:100000})]));
  assert.throws(()=>run(box,[mod('shrinkwrap',{target:{...target,indices:[0,1,1000]}})]));
  assert.throws(()=>run(box,[mod('subdivision',{levels:5})]));
  assert.throws(()=>run(box,[mod('subdivision',{levels:3}),mod('array',{count:32}),{...mod('array',{count:32}),id:'more'}]));
});
test('invalid target UVs and collapsed projections are rejected',()=>{
  assert.throws(()=>restoreModifiers({...plane,stack:[mod('boolean',{target:{...target,uv:[1]}})]}),/UV/);
  const far=data(new PlaneGeometry(1,1).translate(5,5,0));
  assert.throws(()=>run(plane,[mod('shrinkwrap',{target:far,strength:1})]),/collapse/);
});
