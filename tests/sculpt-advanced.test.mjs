import test from 'node:test';
import assert from 'node:assert/strict';
import {beginSculptStroke,applySculptBrushSample,applySculptMaskSample,pressureValue,strokeDabs,sculptPointerSamples} from '../app/src/main/assets/js/sculpt-core.mjs';
import {changeLayers,packLayers,restoreLayers,recordLayerStroke,compose,remapLayerSplits,sculptLayerTargetSet} from '../app/src/main/assets/js/sculpt-layers.mjs';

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
  assert.throws(()=>restoreLayers(saved,base),/invalid sculpt layers/i);
  saved.items[0].delta={sparse:'AAAA'};
  assert.throws(()=>restoreLayers(saved,compose(second)),/invalid sculpt layers/i);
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
test('layer editing protects other meshes using the same geometry and blocks unsupported topology changes',async()=>{
  const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
  const {ScultaViewport}=await import('../app/src/main/assets/js/viewport.mjs');
  const mesh=new T.Mesh(new T.PlaneGeometry()),other=mesh.clone();
  const modelRoot=new T.Group();
  modelRoot.add(mesh,other);
  const view=Object.assign(Object.create(ScultaViewport.prototype),{selectedObject:mesh,modelRoot,sculptMode:true,
    componentMode:'object',modifierStacks:new Map(),topologyByObject:new Map(),riggedMeshes:new Map(),activePointers:new Map(),
    sculptUndoHistory:[],sculptRedoHistory:[],onEditChange(){},describeEditState(){}});
  view.editLayer('add');
  assert.notEqual(mesh.geometry,other.geometry);
  assert.throws(()=>view.installUV(mesh),/Bake/);
  view.addSculptLevel();
  assert.equal(mesh.geometry.index.count,4*other.geometry.index.count);
  view.undoSculptStroke();
  assert.equal(mesh.geometry.index.count,other.geometry.index.count);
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

test('overlapping mirrored Grab preserves the fixed symmetry plane without freezing tangent motion',()=>{
 const initial=new Float32Array([1.25,0,0,.75,0,0,1,0,0,1,.2,0]);
 const params={center:[1.18,0,0],normal:[0,0,1],radius:.6,strength:.8,brush:'grab',
  grabDelta:[.2,.1,0],symmetry:['x'],symmetryOrigin:[1,0,0]};
 const positions=initial.slice();
 const stroke=beginSculptStroke('mirrored grab');
 applySculptBrushSample({...params,positions,stroke});
 assert.ok(positions[0]>1.25&&positions[3]<.75);
 assert.ok(Math.abs(positions[0]+positions[3]-2)<1e-7);
 assert.equal(positions[6],1);
 assert.equal(positions[9],1);
 assert.ok(positions[7]>0&&positions[10]>.2);
 const unsymmetrical=initial.slice();
 applySculptBrushSample({...params,symmetry:[],positions:unsymmetrical,stroke:beginSculptStroke('grab')});
 assert.ok(unsymmetrical[6]>1);
});
test('mirrored brush pins exactly stored coordinates on a fractional plane, not neighboring vertices',()=>{
 const x=Math.fround(.1),near=Math.fround(.100001);
 const positions=new Float32Array([x,0,0,near,0,0,.2,0,0]);
 applySculptBrushSample({positions,stroke:beginSculptStroke('fractional plane'),
  center:[.125,0,0],normal:[0,0,1],radius:.5,brush:'grab',
  grabDelta:[.1,.1,0],symmetry:['x'],symmetryOrigin:[.1,0,0]});
 assert.equal(positions[0],x);
 assert.ok(positions[1]>0);
 assert.ok(positions[3]>near);
});
test('inactive shape dabs validate their inputs but do not query or update dense brush candidates',()=>{
 const positions=new Float32Array(12),stroke=beginSculptStroke('inactive');
 let queries=0,updates=0;
 const spatialIndex={positions,query(){queries++;return [0,1];},update(){updates++;}};
 const base={positions,stroke,spatialIndex,center:[0,0,0],normal:[0,0,1],radius:1};
 assert.deepEqual(applySculptBrushSample({...base,pressure:0}),{changedCount:0,touchedVertexCount:0});
 assert.deepEqual(applySculptBrushSample({...base,strength:0}),{changedCount:0,touchedVertexCount:0});
 assert.equal(stroke.sampleCount,2);
 assert.equal(queries,0);
 assert.equal(updates,0);
 assert.throws(()=>applySculptBrushSample({...base,pressure:0,alpha:'stamp'}),/draw a custom alpha/i);
 assert.throws(()=>applySculptBrushSample({...base,strength:0,spatialIndex:{positions:positions.slice()}}),
  /spatial index must match/i);
 assert.throws(()=>applySculptBrushSample({...base,pressure:0,brush:'smooth'}),/neighbor list/i);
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

function form(brush,points,options={}){
 const positions=Float32Array.from(points);
 applySculptBrushSample({positions,stroke:beginSculptStroke('form'),center:[0,0,0],normal:[0,0,1],
  radius:1,strength:.65,brush,...options});
 return positions;
}
test('sharp draw concentrates a dab and clay strips use a directional footprint',()=>{
 const points=[0,0,0,.6,0,0,0,.6,0];
 const round=form('draw',points),sharp=form('draw-sharp',points);
 assert.equal(sharp[2],round[2]);
 assert.ok(sharp[5]>0&&sharp[5]<round[5]);
 const strip=form('clay-strip',points,{grabDelta:[.2,0,0]});
 assert.ok(strip[5]>0);assert.equal(strip[8],0);
 const turned=form('clay-strip',points,{grabDelta:[0,.2,0]});
 assert.equal(turned[5],0);assert.ok(turned[8]>0);
});

test('nudge and relax act tangentially without giving up mask protection',()=>{
 const points=[0,0,.2,.5,0,0,0,.5,0];
 const nudge=form('nudge',points,{grabDelta:[.2,0,.5],vertexMask:new Float32Array([0,1,0])});
 assert.ok(nudge[0]>0);assert.equal(nudge[2],Math.fround(.2));assert.equal(nudge[3],.5);
 const relax=form('relax',points,{neighbors:[[1,2],[],[]]});
 const smooth=form('smooth',points,{neighbors:[[1,2],[],[]]});
 assert.ok(relax[0]>0&&relax[1]>0);
 assert.equal(relax[2],Math.fround(.2));assert.ok(smooth[2]<.2);
});

test('layer caps repeated buildup within one stroke while fold raises and lowers opposite sides',()=>{
 const base=[0,0,0,.5,0,0,0,.5,0],layer=Float32Array.from(base),draw=Float32Array.from(base);
 const sample={center:[0,0,0],normal:[0,0,1],radius:1,strength:1};
 for(const [positions,brush] of [[layer,'layer'],[draw,'draw']]){
  const stroke=beginSculptStroke(brush);
  for(let i=0;i<8;i++)applySculptBrushSample({...sample,positions,brush,stroke});
 }
 assert.ok(layer[2]>.1&&layer[2]<.18&&draw[2]>layer[2]+.3);
 const fold=form('fold',[0,.35,0,0,-.35,0,0,0,0],{grabDelta:[.2,0,0]});
 assert.ok(fold[2]>0&&fold[5]<0);assert.equal(fold[8],0);
});

test('bevel chisel follows a sloped cutting plane and radial bulge expands across axes',()=>{
 const points=[-.4,0,.3,.4,0,.3,0,0,-.2];
 const chisel=form('chisel',points,{grabDelta:[.2,0,0]});
 assert.ok(chisel[2]<chisel[5]&&chisel[5]<.3);
 assert.equal(chisel[8],Math.fround(-.2));
 const bulge=form('bulge',points);
 assert.ok(bulge[0]<-.4&&bulge[3]>.4&&bulge[2]>.3);
});

test('dimple lowers its center and raises a rim, without touching the far ring',()=>{
 const dimple=form('dimple',[0,0,0,.58,0,0,.95,0,0]);
 assert.ok(dimple[2]<0&&dimple[5]>0);assert.equal(dimple[8],0);
});

test('snake hook stretches the leading side and detail sharpening is bounded',()=>{
 const points=[-.4,0,0,.4,0,0,0,.6,0];
 const hook=form('snake-hook',points,{grabDelta:[.3,0,0]});
 assert.ok(hook[3]-.4>hook[0]+.4);
 const sharpen=form('sharpen',[0,0,.25,.5,0,0,0,.5,0],{neighbors:[[1,2],[],[]]});
 assert.ok(sharpen[2]>.25&&sharpen[2]<.45);
});

test('taper narrows raised forms while plateau pushes vertices toward a higher plane',()=>{
 const points=[.4,0,.45,.4,0,-.25,0,0,0];
 const taper=form('taper',points);
 assert.ok(taper[0]<.4);assert.equal(taper[2],Math.fround(.45));
 assert.equal(taper[3],Math.fround(.4));
 const plateau=form('plateau',[0,0,0,.2,0,.3,0,.4,.16]);
 assert.ok(plateau[2]>0&&plateau[2]<.16&&plateau[5]<.3&&plateau[5]>.16);
 assert.equal(plateau[8],Math.fround(.16));
});

test('rake alternates raised and cut grooves, curl rotates and lifts one side',()=>{
 const rake=form('rake',[0,0,0,0,.15,0,.6,0,0],{grabDelta:[.2,0,0]});
 assert.ok(rake[2]>0&&rake[5]<0&&rake[8]>0);
 const curl=form('curl',[0,.35,0,0,-.35,0,0,0,0],{grabDelta:[.2,0,0]});
 assert.notEqual(curl[0],0);assert.notEqual(curl[3],0);
 assert.ok(curl[2]>0);assert.equal(curl[5],0);
});

test('feature polish does not average across a ninety degree normal break',async()=>{
 const positions=[0,0,0,.5,0,0,0,.5,0],neighbors=[[1,2],[],[]];
 const vertexNormals=new Float32Array([0,0,1,0,0,1,0,1,0]);
 const polish=form('polish',positions,{neighbors,vertexNormals});
 assert.ok(polish[0]>0);assert.equal(polish[1],0);
 assert.throws(()=>form('polish',positions,{neighbors}),/vertex normals/i);
 const {SCULPT_BRUSH_LIBRARY}=await import('../app/src/main/assets/js/sculpt-brush-library.mjs');
 assert.equal(SCULPT_BRUSH_LIBRARY.length,30);
 assert.equal(new Set(SCULPT_BRUSH_LIBRARY.map(x=>x.id)).size,30);
});

test('named layer locks protect shape edits without changing visible composition or opacity control',()=>{
 const base=new Float32Array(9);
 let state=changeLayers(null,base,'add');
 state=recordLayerStroke(state,{vertexIndices:[1],before:[0,0,0],after:[0,0,1]});
 const named=changeLayers(state,base,'rename','Edge wear');
 const locked=changeLayers(named,base,'lock',true);
 assert.equal(locked.items[0].name,'Edge wear');assert.equal(locked.items[0].locked,true);
 assert.deepEqual(compose(locked),compose(named));
 assert.throws(()=>recordLayerStroke(locked,{vertexIndices:[1],before:[0,0,1],after:[0,0,2]}),/locked/i);
 assert.throws(()=>changeLayers(locked,base,'remove'),/unlock/i);
 const half=changeLayers(locked,base,'opacity',.5);
 assert.equal(compose(half)[5],.5);
 const saved=packLayers(half);
 assert.deepEqual(packLayers(restoreLayers(saved,compose(half))),saved);
 assert.throws(()=>restoreLayers({...saved,items:[{...saved.items[0],locked:'yes'}]},compose(half)),/invalid sculpt layers/i);
});

test('sculpt layer names avoid duplicates and legacy unnamed layers still restore',()=>{
 const base=new Float32Array(9),legacy={active:0,base:Array.from(base),items:[{opacity:1,delta:Array.from(base)}]};
 const state=restoreLayers(legacy,base);
 assert.deepEqual(compose(state),base);
 assert.equal(packLayers(state).version,3);
 assert.equal(restoreLayers(packLayers(state),base).items[0].name,undefined);
 const named=changeLayers(state,base,'rename','Weathering');
 const two=changeLayers(named,base,'add');
 assert.throws(()=>changeLayers(two,base,'rename','weathering'),/already.*use|duplicate/i);
});

test('duplicate layer starts hidden and unlocked, and later dabs do not mutate its source',()=>{
 const base=new Float32Array(9);
 let state=changeLayers(null,base,'add');
 state=recordLayerStroke(state,{vertexIndices:[0],before:[0,0,0],after:[0,0,1]});
 state=changeLayers(state,base,'rename','A very long sculpt detail name!!');
 state=changeLayers(state,base,'lock',true);
 const copy=changeLayers(state,base,'duplicate');
 assert.deepEqual(compose(copy),compose(state));
 assert.equal(copy.active,1);assert.equal(copy.items[1].opacity,0);
 assert.ok(!copy.items[1].locked&&copy.items[1].name!==copy.items[0].name&&copy.items[1].name.length<=32);
 let edit=changeLayers(copy,base,'opacity',1);
 edit=recordLayerStroke(edit,{vertexIndices:[0],before:[0,0,2],after:[0,0,3]});
 assert.equal(edit.items[0].delta[2],1);assert.equal(edit.items[1].delta[2],2);
 assert.deepEqual(packLayers(restoreLayers(packLayers(copy),compose(copy))),packLayers(copy));
});

test('merge down keeps the visible weighted result and refuses locked layers and unstable cancellation',()=>{
 const base=new Float32Array([1,2,3]), stroke=(n)=>({vertexIndices:[0],before:[0,0,0],after:[0,0,n]});
 let state=changeLayers(null,base,'add');
 state=recordLayerStroke(state,stroke(2));
 state=changeLayers(state,base,'opacity',.5);
 state=changeLayers(state,base,'add');
 state=recordLayerStroke(state,stroke(-1));
 state=changeLayers(state,base,'opacity',.25);
 const merged=changeLayers(state,base,'merge');
 assert.deepEqual(compose(merged),compose(state));assert.equal(merged.active,0);
 assert.deepEqual(merged.items.map(x=>[x.name,x.opacity]),[['Layer 1',1]]);
 assert.throws(()=>changeLayers(merged,base,'merge'),/layer below/i);
 assert.throws(()=>changeLayers(changeLayers(state,base,'lock',true),base,'merge'),/unlock/i);
 const unstable={base:new Float32Array([1e12]),active:1,items:[
   {name:'Base correction',opacity:1,delta:new Float32Array([-1e12])},
   {name:'Small detail',opacity:1,delta:new Float32Array([1])},
 ]};
 assert.equal(compose(unstable)[0],1);
 assert.throws(()=>changeLayers(unstable,unstable.base,'merge'),/precision/i);
});

test('layer snapshots retain signed zeros and reject malformed compact buffers',()=>{
 const base=Float32Array.of(-0,1,0,-0,0,2);
 const state=changeLayers(null,base,'add');
 assert.deepEqual(compose(state),base);
 const packed=JSON.parse(JSON.stringify(packLayers(state)));
 assert.equal(packed.version,3);
 assert.deepEqual(compose(restoreLayers(packed,base)),base);
 const v2={...packed,version:2,items:[{opacity:1,delta:Buffer.alloc(base.byteLength).toString('base64')}]};
 assert.deepEqual(compose(restoreLayers(v2,base)),base);
 assert.throws(()=>restoreLayers({...packed,base:'aaa'},base),/invalid sculpt layers/i);
 assert.throws(()=>restoreLayers({...packed,version:4},base),/invalid sculpt layers/i);
});

test('brush and mask validation do not copy the full mask through iteration',()=>{
 const positions=Float32Array.of(0,0,0,.4,0,0,0,.4,0);
 const mask=new Float32Array(3);
 mask[Symbol.iterator]=()=>{throw Error('Do not spread the full mask buffer on a dab.');};
 const input={positions,center:[0,0,0],radius:1,normal:[0,0,1]};
 assert.ok(applySculptBrushSample({...input,stroke:beginSculptStroke('mesh'),vertexMask:mask}).changedCount>0);
 assert.ok(applySculptMaskSample({...input,stroke:beginSculptStroke('mask'),mask}).changedCount>0);
});

test('splitting a sculpt layer by mask keeps its visible shape and creates editable weighted parts',()=>{
 const base=Float32Array.of(1,1,1,2,2,2,3,3,3),delta=Float32Array.of(0,0,.5,0,0,.5,0,0,.5);
 const state={base,active:0,items:[{name:'Weathering',opacity:.5,delta}]};
 const mask=Float32Array.of(0,.25,1),old=compose(state);
 const result=changeLayers(state,old,'splitMask',mask);
 assert.deepEqual(compose(result),old);
 assert.equal(result.active,1);
 assert.deepEqual(result.items.map(item=>[item.name,item.opacity]),[['Weathering',.5],['Weathering mask',.5]]);
 assert.deepEqual([...result.items[1].delta],[0,0,0,0,0,.125,0,0,.5]);
 assert.deepEqual([...result.items[0].delta],[0,0,.5,0,0,.375,0,0,0]);
 const hidden=compose(changeLayers(result,old,'opacity',0));
 assert.equal(hidden[2],old[2]);assert.equal(hidden[8],3);
 assert.deepEqual(restoreLayers(packLayers(result),old),result);
 assert.deepEqual(compose(state),old);
 assert.throws(()=>changeLayers(state,old,'splitMask',Float32Array.of(0,0,0)),/both parts/i);
 assert.throws(()=>changeLayers(state,old,'splitMask',Float32Array.of(0,NaN,1)),/valid.*mask/i);
 assert.throws(()=>changeLayers(changeLayers(state,old,'lock',true),old,'splitMask',mask),/unlock/i);
});

test('muting sculpt layers restores prior opacity after reopening without affecting locked edits',()=>{
 const base=Float32Array.of(1,2,3);
 const state={base,active:0,items:[{opacity:.35,locked:true,name:'Edge detail',delta:Float32Array.of(0,0,2)}]};
 const before=compose(state);
 const hidden=changeLayers(state,before,'toggleVisibility');
 assert.deepEqual(compose(hidden),base);
 const reopened=restoreLayers(packLayers(hidden),base);
 const shown=changeLayers(reopened,base,'toggleVisibility');
 assert.deepEqual(compose(shown),before);
 assert.equal(shown.items[0].opacity,.35);
 assert.equal(shown.items[0].locked,true);
 const custom=changeLayers(hidden,base,'opacity',.2);
 assert.equal(changeLayers(changeLayers(custom,base,'toggleVisibility'),base,'toggleVisibility').items[0].opacity,.2);
 const another=changeLayers(state,before,'duplicate');
 assert.deepEqual(compose(another),before);
 assert.equal(changeLayers(another,before,'toggleVisibility').items[1].opacity,.35);
});

test('coalesced pen sampling retains pressure changes, filters other pointers and bounds per-move work',()=>{
 const pen=(x,pressure,pointerId=7)=>({pointerType:'pen',pointerId,clientX:x,clientY:1,pressure});
 const end={...pen(12,.5),getCoalescedEvents:()=>[pen(2,0),pen(7,.7,8),pen(12,.4)]};
 assert.deepEqual(sculptPointerSamples(end),[pen(2,0),pen(12,.4),end]);
 const repeated={...end,getCoalescedEvents:()=>[pen(2,.2),pen(12,.5)]};
 assert.deepEqual(sculptPointerSamples(repeated),[pen(2,.2),repeated]);
 const dense={...end,getCoalescedEvents:()=>Array.from({length:500},(_,i)=>pen(i/50,.2))};
 const sampled=sculptPointerSamples(dense);
 assert.equal(sampled.length,4);
 assert.equal(sampled[0].clientX,0);
 assert.equal(sampled.at(-1),dense);
 const touch={...end,pointerType:'touch',getCoalescedEvents:()=>{throw Error('do not read touch samples');}};
 assert.deepEqual(sculptPointerSamples(touch),[touch]);
});

test('a layer can move in the stack without changing its identity, lock, or sculpt',()=>{
 const base=Float32Array.of(0,0,0,1,1,1),state={base,active:1,items:[
  {name:'Upper detail',delta:Float32Array.of(0,0,.5,0,0,0),opacity:1},
  {name:'Lower detail',delta:Float32Array.of(0,0,0,0,0,.25),opacity:.5,locked:true}
 ]};
 const moved=changeLayers(state,base,'move',-1);
 assert.equal(moved.active,0);
 assert.equal(moved.items[0],state.items[1]);
 assert.deepEqual(compose(moved),compose(state));
 assert.deepEqual(changeLayers(moved,base,'move',1),state);
 assert.throws(()=>changeLayers(moved,base,'move',-1),/stack/i);
 const unstable={base:Float32Array.of(1e12,0,0),active:1,items:[
  {name:'Correction',opacity:1,delta:Float32Array.of(-1e12,0,0)},
  {name:'Fine shape',opacity:1,delta:Float32Array.of(1,0,0)}
 ]};
 assert.throws(()=>changeLayers(unstable,unstable.base,'move',-1),/precision/i);
});

test('mirrored layer copies follow the validated base topology and leave the visible sculpt unchanged',()=>{
 const base=Float32Array.of(-1,-1,0,0,-1,0,1,-1,0,-1,1,0,0,1,0,1,1,0);
 const indices=Uint32Array.of(0,1,4,0,4,3,2,4,1,2,5,4);
 const delta=new Float32Array(base.length);delta[0]=.25;delta[2]=.5;delta[3]=.125;
 const state={base,active:0,items:[{name:'Scar',delta,opacity:.6,locked:true}]};
 const copy=changeLayers(state,compose(state),'mirrorX',indices);
 assert.deepEqual(compose(copy),compose(state));
 assert.equal(copy.active,1);
 assert.equal(copy.items[0],state.items[0]);
 assert.equal(copy.items[1].opacity,0);
 assert.equal(copy.items[1].hiddenOpacity,.6);
 assert.equal(copy.items[1].delta[6],-.25);
 assert.equal(copy.items[1].delta[8],.5);
 assert.equal(copy.items[1].delta[3],-.125);
 const asymmetric={...state,base:base.slice()};asymmetric.base[6]+=.2;
 assert.throws(()=>changeLayers(asymmetric,compose(asymmetric),'mirrorX',indices),/mirrored vertex/i);
 assert.equal(state.items.length,1);
});

test('a sculpt layer can be exported as a neutral base plus one relative shape without baking the stack',async()=>{
 const {sculptLayerShape}=await import('../app/src/main/assets/js/sculpt-layers.mjs');
 const base=Float32Array.of(0,0,0,1,1,1),main=Float32Array.of(0,0,.5,0,0,0),other=Float32Array.of(0,0,0,0,0,.25);
 const state={base,active:0,items:[{name:'Expression',delta:main,opacity:.5},{name:'Other detail',delta:other,opacity:1}]};
 const visible=compose(state),result=sculptLayerShape(state);
 assert.equal(result.name,'Expression');
 assert.deepEqual(result.base,Float32Array.of(0,0,0,1,1,1.25));
 assert.deepEqual(result.delta,main);
 assert.notEqual(result.delta,main);
 assert.deepEqual(compose(state),visible);
 assert.throws(()=>sculptLayerShape({...state,items:[{name:'Empty shape',delta:new Float32Array(6),opacity:1}]}),/sculpt detail/i);
 const unstable={base:Float32Array.of(1e12,0,0),active:0,items:[
  {name:'Small shape',opacity:1,delta:Float32Array.of(1,0,0)},
  {name:'Correction',opacity:1,delta:Float32Array.of(-1e12,0,0)}
 ]};
 assert.throws(()=>sculptLayerShape(unstable),/precision/i);
});

test('layer stroke patches retain only touched deltas and replay exact state in both directions',async()=>{
 const {captureLayerDab,applyLayerDab}=await import('../app/src/main/assets/js/sculpt-layers.mjs');
 const base=new Float32Array(120000),before=changeLayers(null,base,'add');
 const stroke={vertexIndices:Uint32Array.of(3,21),before:[0,0,0,0,0,0],after:[.12,0,.2,0,0,-.4]};
 const after=recordLayerStroke(before,stroke),patch=captureLayerDab(before,after,stroke.vertexIndices);
 assert.equal(patch.vertices.byteLength+patch.before.byteLength+patch.after.byteLength,56);
 assert.deepEqual(applyLayerDab(after,patch,'undo'),before);
 assert.deepEqual(applyLayerDab(before,patch,'redo'),after);
 const stale=recordLayerStroke(after,{vertexIndices:[3],before:[.12,0,.2],after:[.3,0,.5]});
 assert.throws(()=>applyLayerDab(stale,patch,'undo'),/no longer matches/i);
 assert.notDeepEqual(stale.items[0].delta,after.items[0].delta);
});

test('layer split history independently interpolates locked hidden detail and rejects invalid ancestry',()=>{
 const base=new Float32Array([0,0,0,4,0,0,0,4,0]);
 const delta=new Float32Array([0,0,0,0,0,2,0,0,4]);
 const layer={name:'Hidden',opacity:0,hiddenOpacity:.5,locked:true,delta};
 const state={base,active:0,items:[layer]},parents=new Uint32Array([0,1,2,3]);
 const next=remapLayerSplits(state,parents,15,'redo');
 assert.deepEqual(next.base.slice(9),new Float32Array([2,0,0,1,2,0]));
 assert.deepEqual(next.items[0].delta.slice(9),new Float32Array([0,0,1,0,0,2.5]));
 assert.deepEqual({...next.items[0],delta},layer);
 assert.deepEqual(compose(next),next.base);
 assert.deepEqual(remapLayerSplits(next,parents,9,'undo'),state);
 assert.throws(()=>remapLayerSplits(state,new Uint32Array([3,1,2,3]),15,'redo'),/split parents/);
 assert.throws(()=>remapLayerSplits(state,parents,12,'redo'),/topology changed/);
});

test('standalone sculpt targets retain the neutral base and full hidden deltas without sharing buffers',()=>{
 const base=Float32Array.of(0,1,2),delta=Float32Array.of(0,.5,0);
 const state={base,active:1,items:[{name:'Hidden',opacity:0,locked:true,delta},
  {name:'Empty',opacity:1,delta:new Float32Array(3)}]};
 const out=sculptLayerTargetSet(state);
 assert.deepEqual(out,{base,targets:[{name:'Hidden',delta}]});
 out.base[0]=9;out.targets[0].delta[1]=9;
 assert.equal(base[0],0);assert.equal(delta[1],.5);
 const huge=Math.fround(3.4e38);
 assert.throws(()=>sculptLayerTargetSet({base:Float32Array.of(huge),items:[{delta:Float32Array.of(huge)}]}),/full strength/);
 assert.throws(()=>sculptLayerTargetSet({...state,items:[state.items[1]]}),/sculpt at least one/i);
});

test('bounded coalesced pen sampling reserves its middle slot for an off-center pressure peak',()=>{
 const pen=(x,pressure,pointerId=9)=>({pointerType:'pen',pointerId,clientX:x,clientY:1,pressure});
 const batch=[pen(1,.1),pen(2,1,8),pen(3,.92),pen(4,.15),pen(5,.25),pen(6,.3),pen(7,.32),pen(8,0)];
 const end={...pen(8,0),getCoalescedEvents:()=>batch};
 assert.deepEqual(sculptPointerSamples(end),[batch[0],batch[2],end]);
 const dense=Array.from({length:30000},(_,i)=>pen(i,.2));
 let reads=0;
 const wrapped=new Proxy(dense,{get(target,prop,receiver){
  if(typeof prop==='string'&&/^\d+$/.test(prop))reads++;
  return Reflect.get(target,prop,receiver);
 }});
 const move={...pen(29999,.2),getCoalescedEvents:()=>wrapped};
 assert.ok(sculptPointerSamples(move).length<=4);
 assert.ok(reads<=36,`Sample reads: ${reads}`);
});

test('indexed neighbor brushes stage changes while reading the same pre-dab mesh',()=>{
 const p=new Float32Array([0,0,0,.3,0,.3,.7,0,0, 1,0,.2, 2,0,1]);
 const clone=p.slice(),rows=[[1],[0,2],[1,3],[2,4],[3]];
 const callbacks=[],writes=[];
 const grid={positions:p,query:()=>[0,1,2,3],update(ids){writes.push(...ids);}};
 const config={brush:'smooth',center:[.4,0,0],normal:[0,0,1],radius:.9,strength:.65,neighbors:rows};
 const original=beginSculptStroke('slow'),staged=beginSculptStroke('staged');
 const expected=applySculptBrushSample({...config,positions:clone,stroke:original});
 const actual=applySculptBrushSample({...config,positions:p,stroke:staged,spatialIndex:grid,
   onVertexMoved:id=>callbacks.push(id)});
 assert.deepEqual(p,clone);
 assert.deepEqual(actual,expected);
 assert.deepEqual(staged.before,original.before);
 assert.deepEqual(callbacks,writes);
});

test('a viewport-prepared protection mask is checked once per stroke and invalidated on buffer replacement',async()=>{
 const {prepareStrokeProtection}=await import('../app/src/main/assets/js/sculpt-core.mjs');
 const positions=Float32Array.of(-1,0,0,0,0,0,1,0,0),mask=Float32Array.of(1,0,0);
 const stroke=beginSculptStroke('prepared');
 let scans=0;
 Object.defineProperty(mask,'some',{value(fn){scans++;return Float32Array.prototype.some.call(this,fn);}});
 prepareStrokeProtection(stroke,mask,3);
 const dab={positions,stroke,vertexMask:mask,center:[0,0,0],normal:[0,0,1],radius:.3};
 applySculptBrushSample(dab);applySculptBrushSample(dab);
 assert.equal(scans,1);
 assert.throws(()=>applySculptBrushSample({...dab,vertexMask:Float32Array.of(NaN,0,0)}),/finite 0–1/);
});

test('eight authored layers round-trip independently and refuse a ninth',()=>{
 const base=Float32Array.of(0,0,0,1,0,0,0,1,0);
 let state=null;
 for(let i=0;i<8;i++){
  state=changeLayers(state,base,'add');
  state=changeLayers(state,base,'rename','Pass '+(i+1));
  const before=compose(state).slice(0,3);
  const after=before.slice();after[2]+=(i+1)/64;
  state=recordLayerStroke(state,{vertexIndices:Uint32Array.of(0),before,after});
  if(i%2===0)state=changeLayers(state,base,'opacity',.5);
 }
 const saved=packLayers(state);
 assert.deepEqual(packLayers(restoreLayers(saved,compose(state))),saved);
 assert.deepEqual(sculptLayerTargetSet(state).targets.map(v=>v.name),Array.from({length:8},(_,i)=>'Pass '+(i+1)));
 assert.throws(()=>changeLayers(state,base,'add'),/more than eight/i);
 assert.throws(()=>restoreLayers({...saved,items:[...saved.items,saved.items[0]]},compose(state)),/invalid sculpt layers/i);
});

test('sparse layer save keeps exact Float32 words and rejects corrupt slot records',()=>{
 const base=new Float32Array(129),sparse=base.slice(),dense=base.map((_,i)=>i/64);
 sparse[1]=-0;sparse[83]=-1/16;
 const state={active:1,base,items:[{opacity:0,delta:sparse,locked:true,hiddenOpacity:.35},{opacity:1,delta:dense}]};
 const packed=packLayers(state);
 assert.equal(packed.version,3);
 assert.equal(typeof packed.items[1].delta,'string');
 assert.ok(packed.items[0].delta.sparse.length<32);
 const result=restoreLayers(packed,compose(state));
 assert.deepEqual(result,state);
 assert.equal(Object.is(result.items[0].delta[1],-0),true);
 for(const records of [
  Uint32Array.of(129,0x80000000), // invalid index
  Uint32Array.of(2,0x80000000,2,0x40000000), // duplicate slot
  Uint32Array.of(2,0x7f800000), // non-finite word
  Uint32Array.of(2) // truncated value
 ]){
  const bad={...packed,items:[{...packed.items[0],delta:{sparse:Buffer.from(records.buffer).toString('base64')}},packed.items[1]]};
  assert.throws(()=>restoreLayers(bad,compose(state)),/invalid sculpt layers/i);
 }
});

test('layer stroke recomposition can update only touched vertices with exact rounding',async()=>{
 const {composeLayerVertices}=await import('../app/src/main/assets/js/sculpt-layers.mjs');
 const base=Float32Array.of(-0,1e12,.1,0,2,3,4,5,6);
 const items=[
  {opacity:1,delta:Float32Array.of(-0,1,.33,0,0,0,0,0,0)},
  {opacity:.35,delta:Float32Array.of(0,-1e12,-.08,0,0,0,0,0,0)}
 ];
 const state={base,active:0,items},full=compose(state),previous=base.slice();
 composeLayerVertices(previous,state,Uint32Array.of(0));
 assert.deepEqual(previous,full);
 const snapshot=previous.slice();
 const invalid={...state,items:[...items,{opacity:1,delta:Float32Array.of(0,0,0,0,0,Infinity,0,0,0)}]};
 assert.throws(()=>composeLayerVertices(previous,invalid,Uint32Array.of(0,1)),/invalid sculpt layer/i);
 assert.deepEqual(previous,snapshot);
});

test('all brush frames respect reflected vertices at coincident XY centers in either axis order',async()=>{
 const {SCULPT_BRUSH_LIBRARY}=await import('../app/src/main/assets/js/sculpt-brush-library.mjs');
 const initial=new Float32Array([.2,.1,.03,-.2,.1,.03,.2,-.1,.03,-.2,-.1,.03]);
 for(const {id:brush} of SCULPT_BRUSH_LIBRARY){
  const run=symmetry=>{
   const positions=initial.slice();
   applySculptBrushSample({positions,stroke:beginSculptStroke(brush),brush,symmetry,
    center:[0,0,0],normal:[0,0,1],radius:1,strength:.5,grabDelta:[.1,.2,0],
    neighbors:[[1,2],[0,3],[3,0],[2,1]],vertexNormals:new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1])});
   return positions;
  };
  const p=run(['x','y']);
  assert.deepEqual(p,run(['y','x']),brush);
  for(let i=1;i<4;i++)for(let j=0;j<3;j++)
   assert.equal(p[3*i+j],p[j]*(j<2&&i&(1<<j)?-1:1),brush);
 }
});
