import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync,crc32} from 'node:zlib';
import {streamPNG,jobFor,readJob} from '../app/src/main/assets/js/surface-stream.mjs';
import {studio} from '../app/src/main/assets/js/surface-presets.mjs';

test('lossless streamed PNG across tile boundaries with gamma tags and bounded strips',async()=>{
  for(const [size,color] of [[64,true],[512,false],[1024,true]]){
    let reads=0,peak=0;
    const parts=[];
    const result=await streamPNG(size,color,(x,y,w,h)=>{
      assert.ok(x+w<=size&&y+h<=size&&w<=256&&h<=256);
      peak=Math.max(peak,w*h*4);reads++;
      const raw=new Uint8Array(w*h*4);
      for(let i=0;i<w*h;i++)raw.set([(x+i%w)%179,(y+Math.floor(i/w))%193,17,255],4*i);
      return raw;
    },bytes=>parts.push(Buffer.from(bytes)));
    assert.ok(result.stripBytes<=2*1024*1024+256&&peak<=262144);
    assert.ok(reads>=size*size/65536);
    const png=Buffer.concat(parts);
    const tags=[],data=[];
    for(let i=8;i<png.length;){
      const n=png.readUInt32BE(i),key=png.toString('ascii',i+4,i+8);
      assert.equal(crc32(png.subarray(i+4,i+8+n)),png.readUInt32BE(i+8+n));
      tags.push(key);
      if(key==='IDAT')data.push(png.subarray(i+8,i+8+n));
      i+=n+12;
    }
    assert.deepEqual([...new Set(tags)],['IHDR',color?'sRGB':'gAMA','IDAT','IEND']);
    const raw=inflateSync(Buffer.concat(data)),stride=size*4+1;
    assert.equal(raw.length,stride*size);
    for(let j=0;j<size;j++){
      assert.equal(raw[j*stride],1);
      const row=raw.subarray(j*stride+1,(j+1)*stride);
      for(let i=4;i<row.length;i++)row[i]+=row[i-4];
      for(const x of [0,1,Math.min(size-1,255),Math.min(size-1,256),size-1])
        assert.deepEqual([...row.subarray(x*4,x*4+4)],[x%179,j%193,17,255]);
    }
  }
});

test('failures stop processing before a partial PNG can be marked complete',async()=>{
  await assert.rejects(streamPNG(300,true,()=>{},()=>{}),/resolution/);
  let tiles=0;
  await assert.rejects(streamPNG(8192,true,()=>{tiles++;throw Error('cancelled');},()=>{}),/cancelled/);
  assert.equal(tiles,1);
  await assert.rejects(streamPNG(8192,false,()=>{},()=>{throw Error('disk full');}),/disk full/);
});

test('portable job validates graph, connected output, bounded inputs, size and frozen pixels',()=>{
  const normal=jobFor(studio.steel(),'normalMap',8192);
  assert.equal(readJob(JSON.parse(JSON.stringify(normal))).size,8192);
  assert.throws(()=>readJob({...normal,size:16384}),/resolution/);
  assert.throws(()=>readJob({...normal,channel:'emissiveMap'}),/Connect/);
  assert.throws(()=>jobFor(studio.photo(),'map',4096),/reference/);
  const data=new Uint8ClampedArray(256*256*4).fill(31);
  const job=jobFor(studio.photo(),'map',2048,{width:256,height:256,data});
  const restored=readJob(JSON.parse(JSON.stringify(job)));
  assert.deepEqual(restored.photo.data,data);
  assert.throws(()=>readJob({...job,photo:{...job.photo,width:4096}}),/reference/);
  assert.throws(()=>readJob({...job,photo:{...job.photo,bytes:'x'}}),/reference/);
});
