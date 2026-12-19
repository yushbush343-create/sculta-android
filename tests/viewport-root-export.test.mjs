import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

test('project GLB retains animated identity root but can omit an unanimated loader wrapper',async()=>{
 const root=new T.Group(),child=new T.Object3D();
 root.name='Scene wrapper';
 root.add(child);
 const seen=[];
 const view=Object.assign(Object.create(ScultaViewport.prototype),{
   modelRoot:root,projectOutfits:new WeakMap(),importedClips:[],
   projectExporter:{parse(scene,done,reject,options){seen.push({scene,options});done(new ArrayBuffer(1));}}
 });
 for(const name of [child.uuid+'.position',root.uuid+'.position','.position']){
   const track=new T.VectorKeyframeTrack(name,[0,1],[0,0,0,0,1,0]);
   view.importedClips=[new T.AnimationClip('Move',1,[track])];
   await view.encodeGlb({project:true});
   assert.equal(view.importedClips[0].tracks[0].name,name);
   assert.equal(child.parent,root);
 }
 assert.ok(seen[0].scene.isScene);
 assert.deepEqual(seen[0].scene.children,[child]);
 assert.equal(seen[1].scene,root);
 assert.equal(seen[2].scene,root);
});
