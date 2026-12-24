import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as preview from '../app/src/main/assets/js/gap18-preview-textures.mjs';
import {mipRGB,splitETC} from '../app/src/main/assets/js/surface-cache.mjs';
const bytes=(w,h)=>{let result=4*w*h;while(w>1||h>1){w=Math.max(1,w>>1);h=Math.max(1,h>>1);result+=4*w*h;}return result;};
const bitmap=async(_t,width,height)=>({width,height,close(){this.closed=true;}});
function texture(width=1024,height=1024){const t=new T.Texture({width,height});t.colorSpace=T.SRGBColorSpace;return t;}
function scene(mats){const root=new T.Group(),meshes=mats.map((m,i)=>{const mesh=new T.Mesh(new T.BoxGeometry(2,2,2),m);mesh.position.x=i*4;root.add(mesh);return mesh;});root.updateMatrixWorld(true);return {root,meshes};}
const fullPlan=texture=>({texture,maxDimension:256,importance:1});
test('fair texture plan lowers residency for all large eligible maps rather than starving most sources',()=>{
 const maps=Array.from({length:10},()=>texture());
 const planned=preview.planTextureResidency(maps.map(fullPlan),bytes(128,128)*10);
 assert.equal(planned.size,10);assert.ok([...planned.values()].every(d=>d.width===128&&d.height===128));
 assert.ok([...planned.values()].reduce((n,p)=>n+p.bytes,0)<=bytes(128,128)*10);
});
test('projected texture tier promotes nearby meshes and keeps distant meshes coarse',async()=>{
 const a=texture(),b=texture(),camera=new T.PerspectiveCamera(45,1,.01,1000);
 camera.position.z=10;camera.updateMatrixWorld(true);
 const {root,meshes}=scene([new T.MeshStandardMaterial({map:a}),new T.MeshStandardMaterial({map:b})]);
 meshes[1].position.set(0,0,-100);root.updateMatrixWorld(true);
 const near=preview.projectedTextureTier(T,meshes[0],camera,400,512),far=preview.projectedTextureTier(T,meshes[1],camera,400,512);
 assert.ok(near>=128&&far<near,{near,far});
 const cache=new preview.PreviewTextureCache(T,{resize:bitmap});
 await cache.schedule(root,null,{maxDimension:512,camera,viewportHeight:400});
 await cache.schedule(root,null,{maxDimension:512,camera,viewportHeight:400});
 let dims=[];cache.render(root,null,()=>{dims=meshes.map(o=>o.material.map.image.width);});
 assert.ok(dims[0]>dims[1]);assert.ok(cache.stats().bytes<2*bytes(512,512));
});
test('all safe standard channels swap independently, shared selected/data/deformation aliases protect original',async()=>{
 const color=texture(),normal=texture(),rough=texture(),emissive=texture();
 normal.colorSpace=rough.colorSpace=T.NoColorSpace;
 const mat=new T.MeshStandardMaterial({map:color,normalMap:normal,roughnessMap:rough,metalnessMap:rough,emissiveMap:emissive});
 const {root,meshes}=scene([mat]);
 const cache=new preview.PreviewTextureCache(T,{resize:bitmap});
 for(let i=0;i<4;i++)await cache.schedule(root,null,{maxDimension:128});
 cache.render(root,null,()=>{
  assert.equal(mat.map.image.width,128);assert.equal(mat.normalMap.image.width,128);assert.equal(mat.roughnessMap.image.width,128);
  assert.equal(mat.roughnessMap,mat.metalnessMap);assert.equal(mat.emissiveMap.image.width,128);assert.equal(mat.normalMap.colorSpace,T.NoColorSpace);
 });
 assert.equal(mat.map,color);assert.equal(mat.normalMap,normal);assert.equal(mat.roughnessMap,rough);assert.equal(mat.emissiveMap,emissive);
 const other=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({map:rough}));root.add(other);
 await cache.schedule(root,other,{maxDimension:128});cache.render(root,other,()=>assert.equal(mat.roughnessMap,rough));
});
test('compressed mip suffix uploads only resident levels and drops discarded backing bytes',async()=>{
 const map=texture(),mat=new T.MeshStandardMaterial({map}),{root}=scene([mat]);
 const encode=async(t,image)=>splitETC(new Uint8Array(43704),image.width);
 const cache=new preview.PreviewTextureCache(T,{resize:bitmap,compress:encode});
 await cache.schedule(root,null,{maxDimension:256,compression:true});
 let full;cache.render(root,null,()=>{full=mat.map;assert.ok(full.isCompressedTexture);assert.equal(full.mipmaps.length,9);});
 assert.equal(cache.stats().bytes,43704);
 await cache.schedule(root,null,{maxDimension:128,compression:true});
 let coarse;cache.render(root,null,()=>{coarse=mat.map;assert.equal(coarse.image.width,128);assert.equal(coarse.mipmaps.length,8);});
 assert.notEqual(full,coarse);assert.equal(cache.stats().bytes,10936);assert.equal(coarse.mipmaps[0].data.buffer.byteLength,10936);
 assert.equal(mat.map,map);assert.equal(map.image.width,1024);
});
test('malformed or alpha-incompatible compressed mip output falls back to uncompressed safely',async()=>{
 const map=texture(),mat=new T.MeshStandardMaterial({map}),{root}=scene([mat]);
 const cache=new preview.PreviewTextureCache(T,{resize:bitmap,compress:async()=>[{width:256,height:256,data:new Uint8Array(5)}]});
 await cache.schedule(root,null,{maxDimension:256,compression:true});
 cache.render(root,null,()=>assert.equal(mat.map.isCompressedTexture,undefined));assert.equal(cache.stats().bytes,bytes(256,256));
});
test('native mip builder can avoid double flip for an already GPU-oriented bitmap',()=>{
 const n=128,data=new Uint8ClampedArray(n*n*4).fill(255);
 for(let i=0;i<n*n/2;i++)data[i*4]=0;
 const inverted=mipRGB({width:n,height:n,data});
 const kept=mipRGB({width:n,height:n,data},{flipY:false});
 assert.equal(inverted[0],255);assert.equal(kept[0],0);assert.equal(kept.at(-1),255);
});

test('abort during native encode releases stale derivative and leaves authored source intact',async()=>{
 const map=texture(),mat=new T.MeshStandardMaterial({map}),{root}=scene([mat]);
 let encode,signal,created;
 const cache=new preview.PreviewTextureCache(T,{resize:async(t,w,h)=>created=await bitmap(t,w,h),compress:async(_t,_image,abort)=>new Promise(resolve=>{encode=resolve;signal=abort;})});
 const pending=cache.schedule(root,null,{maxDimension:256,compression:true});
 await new Promise(r=>setImmediate(r));assert.equal(cache.stats().active,1);
 cache.clear();assert.equal(signal.aborted,true);encode(splitETC(new Uint8Array(43704),256));await pending;
 assert.equal(cache.stats().entries,0);assert.equal(cache.stats().bytes,0);assert.ok(created.closed);
 assert.equal(mat.map,map);
});

test('repeated selected/full-quality render must invalidate source eviction',async()=>{
 const map=texture(),mat=new T.MeshStandardMaterial({map}),{root,meshes}=scene([mat]);
 const cache=new preview.PreviewTextureCache(T,{resize:bitmap});let disposed=0;
 map.addEventListener('dispose',()=>disposed++);
 await cache.schedule(root,null,{maxDimension:128});
 cache.render(root,null,()=>{}, {evictSource:true});assert.equal(disposed,1);
 cache.render(root,meshes[0],()=>assert.equal(mat.map,map), {evictSource:true});
 cache.render(root,null,()=>{}, {evictSource:true});assert.equal(disposed,2);
});

test('failed encoder, even when it rejects, leaves usable RGBA resident mip',async()=>{
 const map=texture(),mat=new T.MeshStandardMaterial({map}),{root}=scene([mat]);
 const cache=new preview.PreviewTextureCache(T,{resize:bitmap,compress:async()=>{throw Error('Native read unavailable');}});
 await cache.schedule(root,null,{maxDimension:256,compression:true});
 cache.render(root,null,()=>assert.equal(mat.map.image.width,256));
 assert.equal(cache.stats().compressed,0);assert.equal(cache.stats().bytes,bytes(256,256));
});

test('promoting a compressed source restores a larger independent mip chain',async()=>{
 const map=texture(),mat=new T.MeshStandardMaterial({map}),{root}=scene([mat]);let calls=[];
 const cache=new preview.PreviewTextureCache(T,{resize:bitmap,compress:async(_t,img)=>{calls.push(img.width);return splitETC(new Uint8Array(img.width===128?10936:43704),img.width);}});
 await cache.schedule(root,null,{maxDimension:128,compression:true});
 await cache.schedule(root,null,{maxDimension:256,compression:true});
 assert.equal(cache.stats().bytes,43704);assert.deepEqual(calls,[128,256]);
 await cache.schedule(root,null,{maxDimension:64,compression:true});
 assert.equal(cache.stats().bytes,2744);assert.deepEqual(calls,[128,256]);
});
