import test from 'node:test';
import assert from 'node:assert/strict';
import {BufferGeometry,BufferAttribute} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {startLevels,subdivide,commitDetail,rebaseCoarseLayers} from '../app/src/main/assets/js/multires.mjs';
import {compose,restoreLayers,packLayers} from '../app/src/main/assets/js/sculpt-layers.mjs';

function tetra(){
 const g=new BufferGeometry();
 g.setAttribute('position',new BufferAttribute(Float32Array.of(1,1,1,-1,-1,1,-1,1,-1,1,-1,-1),3));
 g.setIndex([0,2,1,0,1,3,0,3,2,1,2,3]);
 return g;
}

test('coarse sculpt rebase preserves smooth and linear detail plus the authored layer through history',()=>{
 const state=startLevels(tetra());
 subdivide(state,'smooth');
 const mid=state.levels[1].geometry.attributes.position.array;
 mid[2]+=.0625;commitDetail(state,1);
 const intermediate=mid.slice();
 subdivide(state);
 const top=state.levels[2].geometry.attributes.position.array;
 top[20]+=.125;
 const original={base:top.slice(),items:[{opacity:.75,delta:new Float32Array(top.length),locked:true}],active:0};
 original.items[0].delta[28]=.25;
 top.set(compose(original));commitDetail(state,2);
 const before=top.slice();
 const coarse=state.levels[0].geometry.attributes.position.array;
 coarse[0]+=.5;
 const changed=rebaseCoarseLayers(state,0,original);
 const after=top.slice();
 assert.equal(changed.items,original.items);
 assert.notDeepEqual(changed.base,original.base);
 assert.deepEqual(restoreLayers(packLayers(changed),after).items[0].delta,original.items[0].delta);

 // Independent rebuild: preserve both unlayered detail offsets in new subdivisions.
 const expected=startLevels(tetra());
 expected.levels[0].geometry.attributes.position.array[0]+=.5;
 subdivide(expected,'smooth');
 const midExpected=expected.levels[1].geometry.attributes.position.array;
 midExpected[2]+=.0625;assert.deepEqual(mid,midExpected);
 subdivide(expected);
 const expectedBase=expected.levels[2].geometry.attributes.position.array;
 expectedBase[20]+=.125;assert.deepEqual(changed.base,expectedBase);
 assert.deepEqual(after,compose({...original,base:expectedBase}));

 coarse[0]-=.5;
 const restored=rebaseCoarseLayers(state,0,changed,original.base);
 assert.deepEqual(top,before);
 assert.deepEqual(mid,intermediate);
 coarse[0]+=.5;
 rebaseCoarseLayers(state,0,restored,changed.base);
 assert.deepEqual(top,after);
});

test('an invalid layer result cannot partially overwrite a finer level',()=>{
 const state=startLevels(tetra());subdivide(state);subdivide(state);
 const mid=state.levels[1].geometry.attributes.position.array;
 const top=state.levels[2].geometry.attributes.position.array;
 const beforeMid=mid.slice(),beforeTop=top.slice(),last=state.levels[2].detail.slice();
 const invalid={base:new Float32Array(top.length).fill(3e38),items:[
   {opacity:1,delta:new Float32Array(top.length).fill(3e38)}
 ],active:0};
 state.levels[0].geometry.attributes.position.array[0]+=.5;
 assert.throws(()=>rebaseCoarseLayers(state,0,invalid),/Invalid sculpt layer result/);
 assert.deepEqual(mid,beforeMid);
 assert.deepEqual(top,beforeTop);
 assert.deepEqual(state.levels[2].detail,last);
});

test('coarse layer history stores changed fine-base vertices and recovers both bases exactly',async()=>{
 const {captureLayerBasePatch,applyLayerBasePatch}=await import('../app/src/main/assets/js/sculpt-layers.mjs');
 const before=new Float32Array(12000);
 before[2]=-0;
 const after=before.slice();
 after[2]=0;
 after[5]=.15;
 const patch=captureLayerBasePatch(before,after);
 assert.equal(patch.vertices.byteLength+patch.before.byteLength+patch.after.byteLength,56);
 assert.deepEqual(applyLayerBasePatch(after,patch,'undo'),before);
 assert.deepEqual(applyLayerBasePatch(before,patch,'redo'),after);
 const stale=after.slice();stale[2]=.3;
 assert.throws(()=>applyLayerBasePatch(stale,patch,'undo'),/no longer matches/i);
 const full=Float32Array.from(before,()=>.5),dense=captureLayerBasePatch(before,full);
 assert.equal(dense.vertices,undefined);
 assert.deepEqual(applyLayerBasePatch(full,dense,'undo'),before);
});
