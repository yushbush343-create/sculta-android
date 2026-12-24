import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeTextureRequest,generateTextureSet,blendTextureRegion,textureMetrics} from '../app/src/main/assets/js/ai-texture-core.mjs';
import {boundedImprove,materialReport} from '../app/src/main/assets/js/ai-inspect.mjs';
import {applyTextureSet} from '../app/src/main/assets/js/ai-texture.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';

test('semantic material requests are bounded and distinguish supported prompts from arbitrary invention',()=>{
  assert.equal(normalizeTextureRequest({prompt:'dark brushed copper',seed:3,size:128}).kind,'metal');
  assert.equal(normalizeTextureRequest({prompt:'oak wood floor',seed:0,size:128}).kind,'wood');
  assert.throws(()=>normalizeTextureRequest({prompt:'everything from Mars',seed:0,size:128}),/supported material/i);
  assert.throws(()=>normalizeTextureRequest({prompt:'oak wood',size:4096,seed:0}));
  assert.throws(()=>normalizeTextureRequest({prompt:'oak wood',size:128,seed:-1}));
});
test('PBR maps are deterministic, distinct, tileable and have unit normals',()=>{
 const request={prompt:'weathered rusty iron',size:128,seed:35};
 const a=generateTextureSet(request),b=generateTextureSet(request);
 assert.deepEqual(a,b);
 assert.notDeepEqual(a.maps.map,generateTextureSet({...request,seed:36}).maps.map);
 assert.notDeepEqual(a.maps.map,a.maps.roughnessMap);
 assert.notDeepEqual(a.maps.roughnessMap,a.maps.metalnessMap);
 assert.deepEqual(Object.keys(a.maps),['map','roughnessMap','metalnessMap','normalMap','aoMap','height']);
 for(const pixels of Object.values(a.maps)){
   assert.equal(pixels.length,128*128*4);
   for(let y=0;y<128;y++)assert.deepEqual(pixels.slice(y*128*4,y*128*4+4),pixels.slice((y*128+127)*4,(y*128+128)*4));
   for(let x=0;x<128;x++)assert.deepEqual(pixels.slice(x*4,x*4+4),pixels.slice((127*128+x)*4,(127*128+x+1)*4));
 }
 const n=a.maps.normalMap;
 for(let i=0;i<n.length;i+=4)assert.ok(Math.abs(Math.hypot(n[i]/127.5-1,n[i+1]/127.5-1,n[i+2]/127.5-1)-1)<.015);
 assert.equal(textureMetrics(a).maxEdgeDelta,0);
 assert.ok(textureMetrics(a).colorVariation>1);
});
test('reference color contributes deterministically and local mask preserves untouched pixels exactly',()=>{
 const ref=new Uint8ClampedArray(4*4*4);
 for(let i=0;i<ref.length;i+=4)ref.set([128,240,50,255],i);
 const request={prompt:'cotton cloth',size:128,seed:3};
 const a=generateTextureSet(request);
 const b=generateTextureSet(request,{reference:{width:4,height:4,data:ref}});
 assert.notDeepEqual(a.maps.map,b.maps.map);
 const mask=new Uint8ClampedArray(128*128).fill(0);
 mask.fill(255,128*30,128*50);
 const blended=blendTextureRegion(a,b,mask);
 assert.deepEqual(blended.maps.map.slice(0,128*30*4),a.maps.map.slice(0,128*30*4));
 assert.deepEqual(blended.maps.map.slice(128*30*4,128*50*4),b.maps.map.slice(128*30*4,128*50*4));
 assert.throws(()=>blendTextureRegion(a,b,new Uint8Array(3)));
});
test('material application performs one authorized surface swap; stale and invalid targets fail before mutation',()=>{
 const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
 const root=new T.Group();root.add(mesh);
 const original=mesh.material;
 const view={modelRoot:root,selectedObject:mesh,componentMode:'object',swapSurfaces(rows){assert.equal(rows.length,1);this.swaps=(this.swaps??0)+1;rows[0].mesh.material=rows[0].material;}};
 let granted=0, checkpoints=0;
 const host={view:()=>view,busy:()=>false,checkpoint:()=>checkpoints++};
 const set=generateTextureSet({prompt:'rough stone',size:128,seed:1});
 const factory=(pixels,size)=>new T.DataTexture(pixels,size,size);
 const result=applyTextureSet(host,set,{granted:()=>granted++,textureFactory:factory,expectedMesh:mesh});
 assert.equal(granted,1);assert.equal(view.swaps,1);assert.equal(checkpoints,1);
 assert.equal(original.map,null);assert.notEqual(mesh.material,original);
 assert.equal(mesh.material.map.colorSpace,T.SRGBColorSpace);
 assert.equal(mesh.material.roughnessMap.colorSpace,T.NoColorSpace);
 assert.equal(mesh.material.roughness,1);assert.equal(mesh.material.metalness,1);
 assert.equal(mesh.material.userData.scultaMaterialRecipe.kind,'stone');
 assert.equal(result.maps.length,5);
 assert.throws(()=>applyTextureSet(host,set,{textureFactory:factory,expectedMesh:new T.Mesh()}),/selection/i);
 assert.throws(()=>applyTextureSet(host,set,{textureFactory:factory,granted:()=>{throw Error('denied')}}),/denied/);
 assert.equal(view.swaps,1);
});
test('bounded automated improvement preserves original candidate on regression and stops on stall',async()=>{
 const initial={score:5,name:'a'};
 const result=await boundedImprove(initial,{maxIterations:5,measure:x=>x.score,propose:(x,i)=>i===0?{score:3,name:'b'}:{score:4,name:'worse'}});
 assert.equal(result.best.name,'b');assert.equal(result.reason,'stalled');assert.equal(initial.score,5);assert.equal(result.steps[1].accepted,false);
 assert.throws(()=>materialReport(null));
});
test('quality report and detached cleanup plan reject stale changes, commit exactly one improving surface',async()=>{
 const {planCleanup,applyCleanup,qualityReport}=await import('../app/src/main/assets/js/ai-inspect.mjs');
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,2,2,2],3));g.setIndex([0,1,2,0,1,2,0,0,1]);
 g.computeVertexNormals();
 const mesh=new T.Mesh(g,new T.MeshStandardMaterial());
 const root=new T.Group();root.add(mesh);
 const v={modelRoot:root,selectedObject:mesh,componentMode:'object',swapSurfaces(rows){this.swaps=(this.swaps??0)+1;mesh.geometry=rows[0].geometry;}};
 const host={view:()=>v,busy:()=>false,checkpoint(){}};
 const quality=qualityReport(host,'clean');
 assert.equal(quality.geometry.duplicateTriangles,1);assert.equal(quality.geometry.degenerateTriangles,1);
 const plan=await planCleanup(host,{intent:'Remove broken faces',maxIterations:2});
 assert.equal(mesh.geometry,g);
 assert.ok(plan.summary.improved);assert.equal(plan.summary.after.duplicateTriangles,0);assert.equal(plan.summary.after.degenerateTriangles,0);
 g.attributes.position.needsUpdate=true;
 assert.throws(()=>applyCleanup(host,plan),/changed/);plan.candidate.dispose();
 const next=await planCleanup(host,{intent:'Remove broken faces'});
 assert.throws(()=>applyCleanup(host,next,()=>{throw Error('not approved')}),/not approved/);assert.equal(mesh.geometry,g);
 const result=applyCleanup(host,next);
 assert.ok(result.improved);assert.equal(v.swaps,1);assert.equal(mesh.geometry.index.count,3);
});
test('remote material generation refuses without explicit consent or a capable configured worker',async()=>{
 const {workerMaterialPreview}=await import('../app/src/main/assets/js/ai-texture.mjs');
 let submits=0;
 const host={jobs:{providers:async()=>[{id:'sdxl-material',operations:['texture'],available:false,reason:'Model not installed.'}],submit(){submits++;}}};
 await assert.rejects(workerMaterialPreview(host,{prompt:'metal'}),/consent/i);
 await assert.rejects(workerMaterialPreview(host,{prompt:'metal'},{consent:true}),/not installed/);
 assert.equal(submits,0);
});
test('explicit intent checks are measured, bounded and world scale aware',async()=>{
 const {qualityReport,normalizeReviewConstraints,orbitDirections}=await import('../app/src/main/assets/js/ai-inspect.mjs');
 const g=new T.BoxGeometry(2,3,4),mesh=new T.Mesh(g,new T.MeshStandardMaterial()),root=new T.Group();root.add(mesh);mesh.scale.set(2,1,1);
 const v={modelRoot:root,selectedObject:mesh};const host={view:()=>v};
 const r=qualityReport(host,'box',{dimensions:[4,3,4],tolerance:.01,maxTriangles:10,requiredMaps:['map']});
 assert.deepEqual(r.worldDimensions,[4,3,4]);assert.equal(r.intentChecks.pass,false);
 assert.deepEqual(r.intentChecks.checks.map(c=>c.pass),[true,false,false]);
 assert.throws(()=>normalizeReviewConstraints({maxTriangles:-1}));assert.throws(()=>normalizeReviewConstraints({arbitrary:'x'}));assert.throws(()=>normalizeReviewConstraints({requiredMaps:['unknown']}));
 const dirs=orbitDirections(12);assert.equal(dirs.length,12);assert.deepEqual(dirs[0],[0,.35,1]);assert.ok(Math.abs(dirs[3][0]-1)<1e-12);
 assert.throws(()=>orbitDirections(100));
});
test('paired UV seams report actual physical edge color/scalar differences, ignoring tangent normal frames',async()=>{
 const {pairedSeamMetrics,periodicRegionMask}=await import('../app/src/main/assets/js/ai-texture-seams.mjs');
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,0,0,0,0,0,1,-1,0],3));
 g.setAttribute('uv',new T.Float32BufferAttribute([0,0,0,1,.1,.5,1,1,1,0,.9,.5],2));
 g.setIndex([0,1,2,3,4,5]);
 const a=generateTextureSet({prompt:'rough stone',seed:8,size:128});
 const seam=pairedSeamMetrics(g,a);assert.equal(seam.pairedEdges,1);assert.equal(seam.seams,1);assert.equal(seam.channels.map.maxDelta,0);
 const b={...a,maps:{...a.maps,map:a.maps.map.slice()}};for(let y=0;y<128;y++)b.maps.map[(y*128+127)*4]=255;
 assert.ok(pairedSeamMetrics(g,b).channels.map.maxDelta>0);
 const mask=new Uint8ClampedArray(128*128);mask.fill(255);mask[0]=0;mask[127]=150;
 const safe=periodicRegionMask(mask,128);assert.equal(safe[0],0);assert.equal(safe[127],0);assert.equal(safe[127*128],0);assert.equal(safe[127*128+127],0);
 const next=generateTextureSet({prompt:'cotton cloth',seed:7,size:128});
 const m=blendTextureRegion(a,next,safe);assert.equal(textureMetrics(m).maxEdgeDelta,0);assert.deepEqual(m.maps.map.slice(0,4),a.maps.map.slice(0,4));
});
