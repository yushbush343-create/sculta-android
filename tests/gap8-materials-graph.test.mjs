import test from 'node:test';
import assert from 'node:assert/strict';
import { compileGraph, serializeGraph, validateGraph } from '../app/src/main/assets/js/vfx-graph.mjs';
import { evaluateMaterial, applyMaterialDriver, materialUniforms } from '../app/src/main/assets/js/vfx-materials.mjs';
const n = (id, type, params = {}) => ({ id, type, params, x: 0, y: 0 });
const e = (a,b) => ({from:a.split(':'),to:b.split(':')});
const g = (nodes, edges = []) => ({version:1,nodes,edges,subgraphs:{}});
test('G8.18 emitter material graph drives a deterministic animated material independent of particles', () => {
  const graph = g([n('t','time'),n('r','remap'),n('d','materialDissolve'),n('p','parameter',{name:'opacity',value:.5}),n('a','materialAlpha'),
    n('s','combine',{y:.25}),n('uv','materialUVOffset'),n('tint','materialTint',{value:[2,.5,.25]}),n('dist','materialDistortion',{value:.25}),n('glow','materialEmissive',{value:2})],
    [e('t:time','r:value'),e('r:out','d:value'),e('p:out','a:value'),e('t:time','s:x'),e('s:out','uv:value')]);
  assert.deepEqual(validateGraph(graph), []);
  const plan = compileGraph(JSON.parse(serializeGraph(graph))), other = compileGraph(graph,{opacity:.8});
  const driver = plan.material(.75, 1/60);
  assert.deepEqual(driver,{dissolve:.75, alpha:.5, uvOffset:[.75,.25],tint:[2,.5,.25],distortion:.25,emissive:2});
  assert.equal(other.material(.1,1/60).alpha,.8);
  assert.deepEqual(plan.material(.75,1/60),driver);
  plan.setParameter('opacity',.2); assert.equal(plan.material(.1,1/60).alpha,.2);
  const m = {id:'x',distortion:{strength:.8}};
  const applied = evaluateMaterial(m,.5,.75,0,driver);
  assert.deepEqual(applied.tint,[2,.5,.25]); assert.equal(applied.dissolve,.75);
  assert.equal(applied.alpha,.5); assert.equal(applied.emissive,2); assert.equal(applied.distortion,.2);
  assert.deepEqual(applied.uvScroll,[.75,.25]);
  const uniforms = materialUniforms(m);
  applyMaterialDriver(uniforms,driver);
  assert.deepEqual(uniforms.vfxDriverTint.value,[2,.5,.25,.5]);
  assert.deepEqual(uniforms.vfxDriverEffects.value,[.75,.25,2,0]);
  assert.deepEqual(uniforms.vfxDriverOffset.value,[.75,.25]);
  applyMaterialDriver(uniforms,null);
  assert.deepEqual(uniforms.vfxDriverTint.value,[1,1,1,1]);
  assert.deepEqual(uniforms.vfxDriverEffects.value,[0,1,0,0]);
  assert.deepEqual(uniforms.vfxDriverOffset.value,[0,0]);
});
test('material outputs reject particle-local state and reset a disabled write', () => {
  const graph=g([n('p','particle'),n('a','materialAlpha')],[e('p:alpha','a:value')]);
  assert.ok(validateGraph(graph).some(d=>d.code==='particle-in-material'));
  const plan=compileGraph(g([n('a','materialAlpha',{value:.2,when:false})]));
  assert.deepEqual(plan.material(0,1/60),{});
});
