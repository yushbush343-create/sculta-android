import test from 'node:test';
import assert from 'node:assert/strict';
import {generateTextureSet} from '../app/src/main/assets/js/ai-texture-core.mjs';
const ref={width:32,height:32,data:Uint8ClampedArray.from({length:32*32*4},(_,i)=>i%4===3?255:((i>>2)%32<16?30:230))};
test('opt-in reference luminance relief coherently updates height/normal/AO and preserves metallic classification and base color',()=>{
 const input={prompt:'rough stone',size:128,seed:7},a=generateTextureSet(input,{reference:ref}),b=generateTextureSet({...input,referenceRelief:1},{reference:ref});
 assert.deepEqual(a.maps.map,b.maps.map);assert.deepEqual(a.maps.metalnessMap,b.maps.metalnessMap);
 for(const k of ['height','normalMap','aoMap'])assert.notDeepEqual(a.maps[k],b.maps[k]);
 assert.equal(b.request.referenceRelief,1);
 assert.throws(()=>generateTextureSet({...input,referenceRelief:2},{reference:ref}));
 assert.throws(()=>generateTextureSet({...input,referenceRelief:1}));
});
test('hidden RGB in transparent source has no influence on any material channel',()=>{
 const {width,height}=ref,dataA=new Uint8ClampedArray(ref.data),dataB=new Uint8ClampedArray(ref.data);
 for(let y=0;y<height;y++)for(let x=8;x<24;x++){const i=(y*width+x)*4;dataA.set([0,0,0,0],i);dataB.set([255,20,255,0],i);}
 const input={prompt:'rough stone',size:128,seed:7,referenceRelief:1};
 const a=generateTextureSet(input,{reference:{width,height,data:dataA}}),b=generateTextureSet(input,{reference:{width,height,data:dataB}});
 assert.deepEqual(a.maps,b.maps);
});
test('reference relief normal gradients remain bounded under hard luminance and alpha edges',()=>{
 const data=new Uint8ClampedArray(ref.data);for(let y=0;y<32;y++)for(let x=0;x<32;x++){const i=(y*32+x)*4;data.set([x<16?0:255,x<16?0:255,x<16?0:255,y<16?0:255],i);}
 const result=generateTextureSet({prompt:'rough stone',size:128,referenceRelief:1},{reference:{...ref,data}});
 const n=result.maps.normalMap;for(let i=0;i<n.length;i+=4){const v=[n[i]/127.5-1,n[i+1]/127.5-1,n[i+2]/127.5-1];assert.ok(Math.abs(Math.hypot(...v)-1)<.015&&v[2]>=.5);}
});
