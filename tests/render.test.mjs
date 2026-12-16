import test from 'node:test';
import assert from 'node:assert/strict';
import {settings,frames,dimensions,AnimationPNG} from '../app/src/main/assets/js/render-core.mjs';
import {createProject} from '../app/src/main/assets/js/project-core.mjs';
test('camera and lighting survive project normalization',()=>{
 const render=settings({fov:56,area:3,preset:'cool',alpha:true});
 const workspace={position:[1,1,1],target:[0,0,0],render};
 assert.deepEqual(createProject({name:'Render',script:'Box = box(1,1,1)',workspace}).workspace.render,render);
 for(const bad of [{area:Infinity},{size:9999},{preset:'prototype'},{alpha:1},{fov:-1}]){
   assert.throws(()=>settings(bad));
 }
});
test('animation timing and mobile output limits',()=>{
 assert.equal(frames(1,12),12);
 assert.throws(()=>frames(0,12));
 assert.throws(()=>frames(40,12));
 assert.deepEqual(dimensions(2048,.5),[1024,2048]);
 assert.deepEqual(dimensions(2048,2),[2048,1024]);
 const encoder=new AnimationPNG(2,6);
 assert.throws(()=>encoder.add(new Uint8Array(12)));
 assert.throws(()=>encoder.finish());
});
