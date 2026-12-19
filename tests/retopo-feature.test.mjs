import test from 'node:test';
import assert from 'node:assert/strict';
import {inspect} from '../app/src/main/assets/js/retopo.mjs';

test('feature-guided voxel quads pull vertices toward sharp corners without replacing the cage topology',async()=>{
 const {BoxGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const source=new BoxGeometry(2,2,2);
 const base=voxelQuadCage(source),fit=voxelQuadCage(source,{featureFit:true});
 const error=(cage,corner)=>Math.min(...cage.points.map(p=>Math.hypot(...p.map((v,i)=>v-corner[i]))));
 assert.deepEqual(fit.faces,base.faces);
 for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]){
  const corner=[x,y,z];
  assert.ok(error(fit,corner)<error(base,corner)*.1,'Every fitted corner should be closer to the source planes.');
 }
 assert.equal(inspect(fit).winding,0);
});

test('feature fitting leaves a smooth torus unmodified and does not combine with spacing relaxation',async()=>{
 const {TorusGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const source=new TorusGeometry(2,.6,12,16);
 const base=voxelQuadCage(source),fit=voxelQuadCage(source,{featureFit:true});
 assert.equal(fit.fittedFeatures,0);
 assert.deepEqual(fit.points,base.points);
 assert.deepEqual(fit.faces,base.faces);
 assert.throws(()=>voxelQuadCage(source,{relax:true,featureFit:true}),/either sharp features or voxel relaxation/i);
});
