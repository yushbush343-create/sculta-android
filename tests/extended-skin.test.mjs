import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {collectSkinInfluences} from '../app/src/main/assets/js/skin-influences.mjs';

function geometry(){
 const g=new T.BufferGeometry();
 for(const [key,data,width] of [
  ['position',new Float32Array([0,0,0,1,0,0]),3],
  ['skinIndex',new Uint16Array([0,1,2,3,0,1,0,0]),4],
  ['skinWeight',new Float32Array([.25,.25,.125,.125,.5,.5,0,0]),4],
  ['JOINTS_1',new Uint16Array([4,5,0,0,0,0,0,0]),4],
  ['WEIGHTS_1',new Float32Array([.125,.125,0,0,0,0,0,0]),4]
 ])g.setAttribute(key,new T.BufferAttribute(data,width));
 return g;
}
test('combined skin sets retain all joints and sum once per vertex',()=>{
 const g=geometry();
 const clusters=collectSkinInfluences(g,6);
 assert.deepEqual(clusters[4],{vertices:[0],weights:[.125]});
 assert.deepEqual(clusters[0],{vertices:[0,1],weights:[.25,.5]});
 assert.equal(clusters.flatMap(c=>c.vertices).length,8);
});
test('invalid second sets are refused without changing geometry',()=>{
 for(const corrupt of [
  g=>g.deleteAttribute('WEIGHTS_1'),g=>g.attributes.WEIGHTS_1.setX(0,.5),
  g=>g.attributes.JOINTS_1.setX(0,6),g=>g.attributes.WEIGHTS_1.setX(0,NaN),
  g=>g.attributes.JOINTS_1.setY(0,4)
 ]){
  const g=geometry();corrupt(g);
  const before=g.attributes.skinWeight.array.slice();
  assert.throws(()=>collectSkinInfluences(g,6),/skin|joint/i);
  assert.deepEqual(g.attributes.skinWeight.array,before);
 }
});
