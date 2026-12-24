import test from 'node:test';
import assert from 'node:assert/strict';
import {bakeSelectedMaterial} from '../app/src/main/assets/js/ai-texture-bake.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
test('existing material bake preserves texture channels and geometry, with exact scalar values',()=>{
 const geo=new T.PlaneGeometry(),mat=new T.MeshStandardMaterial({color:0xff0000,roughness:.5,metalness:.25});
 const mesh=new T.Mesh(geo,mat);
 const result=bakeSelectedMaterial(mesh,mat,{size:256,prompt:'wood'});
 assert.deepEqual(Array.from(result.maps.map.slice(0,4)),[255,0,0,255]);
 assert.deepEqual(Array.from(result.maps.roughnessMap.slice(0,4)),[128,128,128,255]);
 assert.deepEqual(Array.from(result.maps.metalnessMap.slice(0,4)),[64,64,64,255]);
 assert.equal(mesh.geometry,geo);assert.equal(mesh.material,mat);assert.equal(mat.map,null);
});
