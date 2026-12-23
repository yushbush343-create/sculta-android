import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {validateGraph,editGraph,shader} from '../app/src/main/assets/js/surface-graph.mjs';
import {physical,readPhysical,finishFor,portableMaterial,physicalStudio} from '../app/src/main/assets/js/surface-physical.mjs';

test('graph extension reads existing version 1 surfaces and validates optical controls',()=>{
  const legacy={version:1,nodes:[{id:'out',type:'surface',x:0,y:0,params:{relief:1},links:{}}]};
  validateGraph(legacy);
  assert.equal(finishFor(legacy).transmission,0);
  assert.throws(()=>editGraph(legacy,{id:'out',param:'ior',value:.7}),/ior/);
  assert.throws(()=>editGraph(legacy,{id:'out',param:'sheen',value:1.2}),/sheen/);
  assert.throws(()=>editGraph(legacy,{id:'out',param:'anisotropy',value:-.5}),/anisotropy/);
  assert.throws(()=>editGraph(legacy,{id:'out',param:'fiberAngle',value:200}),/fiberAngle/);
  for(const create of Object.values(physicalStudio)){
    const g=validateGraph(JSON.parse(JSON.stringify(create())));
    for(const key of ['map','normalMap','aoMap','metalnessMap','roughnessMap'])assert.ok(shader(g,key).source);
  }
});

test('physical changes preserve maps and factors, undo fully and export simplified independent glass',()=>{
  const base=new T.MeshStandardMaterial({map:new T.Texture(),color:0x668856,roughness:.61});
  const before=readPhysical(base);
  const glass=physical(base,finishFor(physicalStudio.glass()));
  assert.equal(glass.map,base.map);
  assert.ok(glass.isMeshPhysicalMaterial&&glass.defines.PHYSICAL!==undefined);
  assert.ok(glass.transmission>.8&&glass.thickness>0&&glass.ior>1.4);
  const simple=portableMaterial(glass);
  assert.ok(!simple.isMeshPhysicalMaterial&&simple.isMeshStandardMaterial);
  assert.ok(simple.transparent&&simple.opacity<.5&&simple.opacity>0);
  assert.equal(glass.opacity,1);
  assert.equal(simple.map,base.map);
  assert.deepEqual(readPhysical(physical(glass,before)),before);
  const hair=physical(base,finishFor(physicalStudio.hair()));
  assert.ok(hair.anisotropy>.5);
  assert.equal(hair.anisotropyRotation,0,'the highlight must run across the vertical grooves');
  // The previous 90-degree setting still works for existing graphs.
  physical(hair,finishFor(editGraph(physicalStudio.hair(),{id:'out',param:'fiberAngle',value:90})));
  assert.ok(Math.abs(hair.anisotropyRotation-Math.PI/2)<1e-7);
  const silk=physical(hair,finishFor(physicalStudio.silk()));
  assert.ok(silk.sheen>.3&&silk.transmission===0);
  assert.equal(base.color.getHex(),0x668856);
});

test('braided cards need the hair texture and anisotropy rotated together across U',()=>{
  const graph=physicalStudio.hairAcross();
  const layout=graph.nodes.find(n=>n.type==='transform');
  assert.equal(layout.params.degrees,90);
  assert.equal(finishFor(graph).fiberAngle,90);
  for(const key of ['map','normalMap','aoMap','roughnessMap']){
    assert.ok(shader(graph,key).order.includes(layout.id));
  }
});
