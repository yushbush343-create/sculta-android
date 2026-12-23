import test from 'node:test';
import assert from 'node:assert/strict';
import {DETAIL,eyePixels,facePixels,mouthPixels,skinPixels,tintPixels} from '../app/src/main/assets/js/human-skin.mjs';

const S=16,flat=(v,channels=4)=>{const a=new Uint8ClampedArray(S*S*4);for(let i=0;i<a.length;i+=4){for(let k=0;k<3;k++) a[i+k]=Array.isArray(v)?v[k]:v;a[i+3]=255;}return a;};
const maps=over=>({ratios:[1,2,3,4].map(()=>flat(DETAIL)),heights:[1,2,3,4].map(()=>flat(128)),area:flat(0),zoneA:flat(0),zoneB:flat(0),zoneC:flat(0),size:S,...over});
const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4,hex=h=>[1,3,5].map(i=>linear(parseInt(h.slice(i,i+2),16)/255));
const pixel=(a,i=0)=>[a[4*i],a[4*i+1],a[4*i+2]],near=(a,b,limit=2)=>a.every((v,i)=>Math.abs(v-b[i])<=limit);

test('unchanged detail gives exactly the chosen skin tone, on every tone',()=>{
  for(const tone of ['#f2d3c2','#c18a62','#3f281c']){
    const {color}=skinPixels(maps(),{tone});
    assert.ok(near(pixel(color),[1,3,5].map(i=>parseInt(tone.slice(i,i+2),16))),`${tone} ${pixel(color)}`);
  }
});

test('bright spots on fair skin keep its hue instead of clipping towards green',()=>{
  for(const tone of ['#f2d3c2','#ead0c4','#c18a62']) for(const up of [15,35,60]){
    const bright=flat(DETAIL+up),{color}=skinPixels(maps({ratios:[1,2,3,4].map(()=>bright)}),{tone}),[r,g,b]=pixel(color).map(v=>linear(v/255)),t=hex(tone);
    assert.ok(Math.abs(r/g/(t[0]/t[1])-1)<.04&&Math.abs(b/g/(t[2]/t[1])-1)<.04,`${tone} +${up} became ${pixel(color)}`);
    assert.ok(g>t[1]*1.004,`${tone} +${up} did not get brighter`);
  }
});

test('the base layer always covers its area, whatever the skin maps hold',()=>{
  const half=flat(0);for(let i=0;i<S*S/2;i++) half[4*i]=255;
  const noisy=flat(0);for(let i=0;i<noisy.length;i++) noisy[i]=(i*97)%256;
  const {color,rough}=skinPixels(maps({area:half,ratios:[1,2,3,4].map(()=>noisy)}),{tone:'#c18a62',baseLayer:'#8899aa'});
  for(let i=0;i<S*S/2;i++){const c=pixel(color,i);assert.ok(c[2]>c[0]&&Math.abs(c[1]-0x99)<34,String(c));assert.ok(rough[4*i+1]>190);}
});

test('stubble, scalp shade, lip tint, blush, freckles, grime and age each change only their own area',()=>{
  const mark=k=>{const a=flat(0);for(let i=0;i<S*S/2;i++) a[4*i+k]=255;return a;},plain=skinPixels(maps(),{tone:'#c18a62'}).color;
  for(const [option,over] of [[{stubble:1},{zoneB:mark(1)}],[{scalp:1},{zoneB:mark(0)}],[{lipTint:'#cc2233'},{area:mark(1)}],[{blush:1},{zoneA:mark(1)}],[{tired:1},{zoneC:mark(1)}],[{palmTint:'#a04040'},{zoneA:mark(2)}],[{soleTint:'#a04040'},{zoneC:mark(0)}],[{nailTint:'#a04040'},{area:mark(2)}]]){
    const {color}=skinPixels(maps(over),{tone:'#c18a62',hairColor:'#1a1210',...option});
    assert.ok(!near(pixel(color,0),pixel(plain,0),3),JSON.stringify(option));
    assert.ok(near(pixel(color,S*S-1),pixel(plain,S*S-1)),JSON.stringify(option)+' leaks');
  }
  for(const option of [{freckles:1},{grime:1}]) assert.notDeepEqual(skinPixels(maps(),{tone:'#c18a62',...option}).color,plain);
  const old=flat(DETAIL-40),aged=skinPixels(maps({ratios:[flat(DETAIL),flat(DETAIL),old,old]}),{tone:'#c18a62',age:1}).color;
  assert.ok(pixel(aged)[0]<pixel(plain)[0]-10);
});

test('height becomes a normal map with +X right and +Y up',()=>{
  const ramp=flat(0);for(let y=0;y<S;y++) for(let x=0;x<S;x++) for(let k=0;k<3;k++) ramp[4*(y*S+x)+k]=x*8+64;
  const n=pixel(skinPixels(maps({heights:[ramp,ramp,ramp,ramp]}),{tone:'#c18a62'}).normal,S*8+8);
  assert.ok(n[0]<128&&Math.abs(n[1]-128)<=1&&n[2]>200,String(n));
  assert.deepEqual(pixel(skinPixels(maps(),{tone:'#c18a62'}).normal,S*8+8),[128,128,255]);
});

test('the eye map has a pupil of the asked size, the iris colour and a pale white',()=>{
  const src={data:flat([128,132,130]),size:S},N=64,at=(e,r)=>pixel(e,N*(N/2)+Math.round(N/2+r*N));
  const small=eyePixels(src,{iris:'#3a78c0',pupil:.2,size:N}),wide=eyePixels(src,{iris:'#3a78c0',pupil:.6,size:N});
  assert.ok(at(small,0).every(v=>v<12));
  const iris=at(small,.085);assert.ok(iris[2]>iris[0]+30,String(iris));
  assert.ok(at(small,.28).every(v=>v>150));
  assert.ok(at(wide,.05).every(v=>v<20)&&at(small,.05).some(v=>v>40));
  assert.throws(()=>eyePixels(src,{iris:'blue'}),/color/);
});

test('hair and cloth take any colour and keep their transparency',()=>{
  const g=flat(DETAIL);for(let i=0;i<S*S;i++) g[4*i+3]=i%2?255:0;
  const out=tintPixels(g,'#7a2f2f');
  assert.ok(near(pixel(out),[0x7a,0x2f,0x2f]));assert.equal(out[3],0);assert.equal(out[7],255);
  const {color}=facePixels({brow:flat(255),lash:flat(0),size:S},{hairColor:'#40302a'});
  assert.equal(color.length,2*S*S*4);assert.equal(color[3],255);assert.equal(color[4*(2*S-1)+3],0);
  const teeth=mouthPixels(flat([230,225,215]),{teeth:.5});assert.ok(pixel(teeth)[2]<215-10);
});

test('the shaved scalp of the source maps is flattened a little past our hairline, colour and relief',()=>{
  const N=90,sheet=v=>{const a=new Uint8ClampedArray(N*N*4).fill(v);for(let i=3;i<a.length;i+=4) a[i]=255;return a;};
  const crown=sheet(0);for(let y=0;y<N;y++) for(let x=0;x<30;x++) crown[4*(y*N+x)]=255;
  const ridged=sheet(128);for(let y=0;y<N;y++) for(let x=0;x<N;x++) for(let k=0;k<3;k++) ridged[4*(y*N+x)+k]=x%4<2?60:196;
  const dark=sheet(DETAIL-50),{color,normal}=skinPixels({ratios:[dark,dark,dark,dark],heights:[ridged,ridged,ridged,ridged],area:sheet(0),zoneA:sheet(0),zoneB:crown,zoneC:sheet(0),size:N},{tone:'#c18a62',pores:1});
  const at=x=>[pixel(color,45*N+x)[0],Math.abs(normal[4*(45*N+x)]-128)];
  const past=at(31),far=at(61);
  assert.ok(past[0]>far[0]+20,`colour kept past the hairline: ${past[0]} and ${far[0]}`);
  assert.ok(at(31)[1]<=2&&Math.max(at(60)[1],at(61)[1],at(62)[1])>2,`relief kept past the hairline: ${at(31)[1]}`);
});
