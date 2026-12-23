import test from 'node:test';
import assert from 'node:assert/strict';
import {PreviewCache,quality,mipRGB,splitETC,requestETC} from '../app/src/main/assets/js/surface-cache.mjs';

test('LRU preview storage accounts for keys and pixels and slows only sustained misses',()=>{
  const cache=new PreviewCache(1024);
  cache.store('a',new Uint8ClampedArray(360),37);
  assert.equal(cache.reduced,false);
  cache.store('b',new Uint8ClampedArray(360),26);
  assert.equal(cache.reduced,true);
  assert.ok(cache.get('a'));
  cache.store('c',new Uint8ClampedArray(360),8);
  assert.equal(cache.get('b'),undefined);
  assert.ok(cache.bytes<=1024&&cache.get('a'));
  cache.store('c',new Uint8ClampedArray(220),8);
  assert.equal(cache.bytes,584);
  for(let i=0;i<7;i++)cache.store('c',new Uint8ClampedArray(230),4);
  assert.equal(cache.reduced,false);
  cache.store('big',new Uint8ClampedArray(2000),5);
  assert.ok(!cache.get('big'));
  cache.clear();
  assert.equal(cache.bytes,0);
});

test('tiers never enlarge authoring textures and custom preview limits are enforced',()=>{
  assert.deepEqual(quality('low'),[64,128]);
  assert.deepEqual(quality('medium'),[128,128]);
  assert.deepEqual(quality('high'),[128,256]);
  assert.deepEqual(quality('maximum'),[256,512]);
  assert.deepEqual(quality('custom',64,512),[64,512]);
  assert.throws(()=>quality('custom',4096,128),/preview/);
});
test('mips downsample in linear light, invert top-left rows once and end in a complete ETC block',()=>{
  const width=128,data=new Uint8ClampedArray(width*width*4);
  for(let i=0;i<width*width;i++){
    const value=Math.floor(i/width)%2===0?0:255;
    data.set([value,value,value,255],i*4);
  }
  const rgb=mipRGB({width,height:width,data});
  assert.equal(rgb[0],255);
  assert.equal(rgb[width*width*3],188);
  assert.equal(rgb.at(-1),188);
  const levels=splitETC(new Uint8Array(10936),128);
  assert.deepEqual(levels.map(m=>m.width),[128,64,32,16,8,4,2,1]);
  assert.equal(levels.at(-1).data.length,8);
  assert.throws(()=>splitETC(new Uint8Array(3),256),/chain/);
  data[3]=0;
  assert.throws(()=>mipRGB({width,height:width,data}),/opaque/);
});
test('compression request cancellation and missing native support fall back to original pixels',async()=>{
  const a=new AbortController();
  const image={width:128,height:128,data:new Uint8ClampedArray(128**2*4).fill(255)};
  const p=requestETC(image,{compressSurface:()=>true},a.signal);
  a.abort();
  assert.equal(await p,null);
  assert.equal(await requestETC(image,{},new AbortController().signal),null);
});
