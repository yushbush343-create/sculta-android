import test from 'node:test';
import assert from 'node:assert/strict';
import {beginSculptStroke,applySculptBrushSample,pressureValue,strokeDabs} from '../app/src/main/assets/js/sculpt-core.mjs';
import {changeLayers,packLayers,restoreLayers,recordLayerStroke,compose} from '../app/src/main/assets/js/sculpt-layers.mjs';

function sample(brush,extra={}) {
  const positions=new Float32Array([.25,0,.2, -.25,0,.2, 0,0,-.1]);
  const before=positions.slice();
  applySculptBrushSample({positions,stroke:beginSculptStroke('m'),center:[0,0,0],normal:[0,0,1],
    radius:1,strength:.8,brush,grabDelta:[.2,0,0],vertexMask:new Float32Array([0,1,0]),...extra});
  assert.deepEqual(positions.slice(3,6),before.slice(3,6));
  return positions;
}
test('scrape only lowers peaks, rotation preserves radius and elastic follows drag',()=>{
  const scrape=sample('scrape');
  assert.ok(scrape[2]<.2 && scrape[2]>0);
  assert.equal(scrape[8],Math.fround(-.1));
  const twist=sample('rotate');
  assert.ok(twist[1]>0 && Math.abs(Math.hypot(twist[0],twist[1])-.25)<1e-6);
  assert.ok(sample('elastic')[0]>.25);
});
test('alphas modulate displacement without bypassing masks',()=>{
  assert.equal(sample('draw',{alpha:'ring'})[8],Math.fround(-.1));
  assert.ok(sample('draw',{alpha:'round'})[8]>0);
  assert.notDeepEqual(sample('draw',{alpha:'ridges'}),sample('draw'));
});
test('pen curves preserve endpoints and ignore synthetic finger pressure',()=>{
  assert.equal(pressureValue('pen',.25,'soft'),.5);
  assert.equal(pressureValue('pen',.25,'firm'),.0625);
  assert.equal(pressureValue('pen',0,'linear'),0);
  assert.equal(pressureValue('touch',.001,'firm'),1);
});
test('spacing fills short gaps but caps repeated dabs on long segments',()=>{
  assert.deepEqual(strokeDabs([0,0,0],[.5,0,0],.25),[[.25,0,0],[.5,0,0]]);
  assert.deepEqual(strokeDabs([0,0,0],[.1,0,0],.25),[]);
  assert.ok(strokeDabs([0,0,0],[100,0,0],.01).length<=8);
});
test('layer mixing, deletion, validation and persistence keep the original base',()=>{
  const base=new Float32Array(9);
  const first=changeLayers(null,base,'add');
  const stroke={vertexIndices:[1],before:[0,0,0],after:[0,0,2]};
  const drawn=recordLayerStroke(first,stroke);
  const faded=changeLayers(drawn,base,'opacity',.5);
  assert.equal(compose(faded)[5],1);
  assert.equal(compose(first)[5],0);
  const second=recordLayerStroke(changeLayers(faded,base,'add'),stroke);
  assert.equal(compose(second)[5],3);
  const saved=JSON.parse(JSON.stringify(packLayers(second)));
  const state=restoreLayers(saved,compose(second));
  assert.equal(compose(changeLayers(state,base,'remove'))[5],1);
  saved.items[0].delta.pop();
  assert.throws(()=>restoreLayers(saved,base));
});

test('custom alpha samples the tangent plane with mirrored handedness',()=>{
  const stamp=new Uint8Array(32*32);
  for(let y=0;y<32;y++) stamp.fill(255,y*32+16,y*32+32);
  const positions=new Float32Array([.25,0,0,-.25,0,0,0,.5,0]);
  applySculptBrushSample({positions,stroke:beginSculptStroke('m'),center:[0,0,0],normal:[0,0,1],
    radius:1,strength:.8,brush:'draw',alpha:'stamp',stamp});
  assert.ok(positions[2]>0);
  assert.equal(positions[5],0);
});
test('layer editing protects other meshes using the same geometry and blocks topology changes',async()=>{
  const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
  const {ScultaViewport}=await import('../app/src/main/assets/js/viewport.mjs');
  const mesh=new T.Mesh(new T.PlaneGeometry()),other=mesh.clone();
  const modelRoot=new T.Group();
  modelRoot.add(mesh,other);
  const view=Object.assign(Object.create(ScultaViewport.prototype),{selectedObject:mesh,modelRoot,sculptMode:true,
    sculptUndoHistory:[],sculptRedoHistory:[],onEditChange(){},describeEditState(){}});
  view.editLayer('add');
  assert.notEqual(mesh.geometry,other.geometry);
  assert.throws(()=>view.addSculptLevel(),/Bake/);
  assert.throws(()=>view.setComponentMode('face'),/Bake/);
  assert.throws(()=>view.addModifier('mirror'),/Bake/);
});

test('reflected rotation reverses handedness, and cancellation restores both sides',async()=>{
  const {cancelSculptStroke}=await import('../app/src/main/assets/js/sculpt-core.mjs');
  const positions=new Float32Array([1.2,0,0,-1.2,0,0,0,2,0]);
  const initial=positions.slice(),stroke=beginSculptStroke('m');
  applySculptBrushSample({positions,stroke,brush:'rotate',symmetry:['x'],center:[1,0,0],
    normal:[0,0,1],radius:.5,strength:.8});
  assert.ok(positions[1]>0);
  assert.equal(positions[0],-positions[3]);
  assert.equal(positions[1],positions[4]);
  cancelSculptStroke(positions,stroke);
  assert.deepEqual(positions,initial);
});

test('invalid rotation settings cannot corrupt vertices',()=>{
  assert.throws(()=>sample('rotate',{rotation:NaN}),/rotation/);
});

test('fill raises dents without lowering peaks, deflate moves inward, and spread preserves depth',()=>{
 const fill=sample('fill');
 assert.equal(fill[2],Math.fround(.2));
 assert.ok(fill[8]>-.1&&fill[8]<0);
 const normals=new Float32Array([0,0,1,0,0,1,0,0,1]);
 const deflate=sample('deflate',{vertexNormals:normals});
 assert.ok(deflate[2]<.2&&deflate[8]<-.1);
 const spread=sample('spread');
 assert.ok(spread[0]>.25);
 assert.equal(spread[2],Math.fround(.2));assert.equal(spread[8],Math.fround(-.1));
});

test('one brush library supplies labels and execution capabilities',async()=>{
 const {SCULPT_BRUSH_LIBRARY,sculptBrushDefinition}=await import('../app/src/main/assets/js/sculpt-brush-library.mjs');
 const ids=SCULPT_BRUSH_LIBRARY.map(x=>x.id);
 assert.equal(new Set(ids).size,ids.length);
 assert.deepEqual(ids.slice(0,5),['draw','clay','smooth','inflate','grab']);
 for(const id of ['fill','deflate','spread']){
  assert.ok(ids.includes(id));
  assert.match(sculptBrushDefinition(id).label,/^[A-Z]/);
 }
 assert.equal(sculptBrushDefinition('smooth').needsNeighbors,true);
 assert.equal(sculptBrushDefinition('elastic').needsDrag,true);
 assert.equal(sculptBrushDefinition('draw').needsDrag,false);
});
