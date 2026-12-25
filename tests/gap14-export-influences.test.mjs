import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {collectSkinInfluences} from '../app/src/main/assets/js/skin-influences.mjs';

test('a second influence set keeps its weights under the GLTFLoader spelling',()=>{
  const g=new T.BufferGeometry().setFromPoints([new T.Vector3()]);
  const set=(name,values,Type=Float32Array)=>g.setAttribute(name,new T.BufferAttribute(new Type(values),4));
  set('skinIndex',[0,1,2,3],Uint16Array);set('skinWeight',[.2,.2,.2,.2]);
  set('joints_1',[4,0,0,0],Uint16Array);set('weights_1',[.2,0,0,0]);
  const groups=collectSkinInfluences(g,5);
  assert.deepEqual(groups.map(x=>x.vertices.length),[1,1,1,1,1]);
});
