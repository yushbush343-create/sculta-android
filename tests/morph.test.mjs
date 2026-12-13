import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {shape,sample,clips,validate,faces} from '../app/src/main/assets/js/morph.mjs';
test('presets preserve basis and move vertices',()=>{
 const g=new T.BoxGeometry(2,2,2,12,12,12), original=g.attributes.position.array.slice();
 for(const name of ['jaw','blink','brow','smile','round']) assert.ok(shape(g,name,1).array.some(Boolean));
 assert.deepEqual(g.attributes.position.array,original);
});
test('linear and stepped weights, invalid snapshot rejection',()=>{
 const c={name:'Face',step:false,keyframes:[{time:0,values:[0]},{time:2,values:[1]}]};
 assert.deepEqual(sample(c,1),[.5]);
 assert.deepEqual(sample({...c,step:true},1),[0]);
 assert.throws(()=>validate({active:0,clips:[c]},2));
});
test('GLB animation targets mesh by UUID',()=>{
 const m=new T.Mesh(new T.BoxGeometry());
 faces.set(m,{active:0,clips:[{name:'Face',step:false,keyframes:[{time:0,values:[1]}]}]});
 const out=clips({modelRoot:m,animationTracks:new Map(),riggedMeshes:new Map()});
 assert.equal(out[0].tracks[0].name,m.uuid+'.morphTargetInfluences');
});
