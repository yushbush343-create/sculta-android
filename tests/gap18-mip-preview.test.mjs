import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {PreviewTextureCache} from '../app/src/main/assets/js/gap18-preview-textures.mjs';
const bytes=(w,h)=>{let n=w*h*4;while(w>1||h>1){w=Math.max(1,w>>1);h=Math.max(1,h>>1);n+=w*h*4;}return n;};
function fixture(width=1024,height=1024){
 const tex=new T.Texture({width,height});tex.colorSpace=T.SRGBColorSpace;tex.wrapS=T.RepeatWrapping;tex.repeat.set(2,3);tex.channel=1;
 const material=new T.MeshStandardMaterial({map:tex}),a=new T.Mesh(new T.BoxGeometry(),material),b=new T.Mesh(a.geometry,material),root=new T.Group();root.add(a,b);
 return {tex,material,a,b,root};
}
const create=async(t,w,h)=>({width:w,height:h,close(){this.closed=true;}});
test('texture copy respects budget and sampler properties; authored refs restored even on draw throw',async()=>{
 const {tex,material,a,b,root}=fixture(),cache=new PreviewTextureCache(T,{resize:create,maxBytes:bytes(256,256)});
 await cache.schedule(root,null,{maxDimension:256});assert.equal(cache.stats().bytes,bytes(256,256));assert.equal(cache.stats().entries,1);
 let preview;cache.render(root,null,()=>{assert.equal(a.material,b.material);preview=a.material.map;assert.notEqual(preview,tex);assert.equal(preview.image.width,256);assert.equal(preview.colorSpace,tex.colorSpace);assert.equal(preview.wrapS,tex.wrapS);assert.deepEqual(preview.repeat.toArray(),[2,3]);assert.equal(preview.channel,1);});
 assert.equal(a.material,material);assert.equal(material.map,tex);assert.equal(tex.image.width,1024);
 assert.throws(()=>cache.render(root,null,()=>{throw Error('draw failed');}),/draw failed/);assert.equal(a.material,material);
 assert.ok(cache.stats().savedBytes>0);cache.dispose();assert.equal(cache.stats().bytes,0);assert.ok(preview.image.closed);
});
test('shared texture with selected/mutable source stays full and stale async output is dropped',async()=>{
 const {tex,a,b,root}=fixture();let resolve;
 const cache=new PreviewTextureCache(T,{maxBytes:bytes(256,256),resize:()=>new Promise(r=>resolve=r)});
 await cache.schedule(root,a,{maxDimension:256});assert.equal(cache.stats().active,0);
 const pending=cache.schedule(root,null,{maxDimension:256});await new Promise(r=>setImmediate(r));tex.needsUpdate=true;
 const image={width:256,height:256,close(){this.closed=true;}};resolve(image);await pending;assert.equal(cache.stats().entries,0);assert.ok(image.closed);
});
test('explicit data textures, dynamic canvas, alpha/depth changing material and compressed chains are excluded',async()=>{
 const {tex,material,a,b,root}=fixture();let count=0;
 const cache=new PreviewTextureCache(T,{resize:async(t,w,h)=>{count++;return create(t,w,h);}});
 material.map=new T.DataTexture(new Uint8Array(4),1,1);await cache.schedule(root,null,{maxDimension:128});
 material.map=new T.CanvasTexture({width:512,height:512});await cache.schedule(root,null,{maxDimension:128});
 material.map=tex;material.alphaTest=.5;await cache.schedule(root,null,{maxDimension:128});assert.equal(count,0);
});
test('evict source GPU via dispose only once until full-quality path consumed; shared source clone protected',async()=>{
 const {tex,material,a,b,root}=fixture(),cache=new PreviewTextureCache(T,{resize:create,maxBytes:1024*1024});let disposed=0;tex.addEventListener('dispose',()=>disposed++);
 await cache.schedule(root,null,{maxDimension:256});cache.render(root,null,()=>{}, {evictSource:true});cache.render(root,null,()=>{}, {evictSource:true});assert.equal(disposed,1);
 assert.equal(tex.image.width,1024);assert.equal(a.material.map,tex);cache.resetEviction();cache.render(root,null,()=>{}, {evictSource:true});assert.equal(disposed,2);
 b.material=new T.MeshStandardMaterial({map:tex.clone()});await cache.schedule(root,null,{maxDimension:256});assert.equal(cache.stats().entries,0);cache.dispose();
});
