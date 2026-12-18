import test from 'node:test';
import assert from 'node:assert/strict';
import {settings,grade,circleOfConfusion,depthOfField,isNeutral,defaults} from '../app/src/main/assets/js/post-core.mjs';

const image=(w,h,fn)=>{const a=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const [r,g,b,al=255]=fn(x,y);a.set([r,g,b,al],(y*w+x)*4);}return a;};
const px=(a,w,x,y)=>[...a.subarray((y*w+x)*4,(y*w+x)*4+4)];

test('settings validate every range and neutral grading leaves pixels untouched',()=>{
  for(const bad of [{bloom:3},{bloomRadius:0},{contrast:.1},{saturation:-1},{temperature:2},{vignette:NaN}]) assert.throws(()=>settings(bad));
  assert.ok(isNeutral(settings({})));
  const a=image(4,4,()=>[10,200,90,128]),copy=new Uint8ClampedArray(a);
  assert.strictEqual(grade(a,4,4,{}),a);assert.deepEqual(a,copy);
  assert.throws(()=>grade(new Uint8ClampedArray(10),2,2,{}));
});

test('contrast, saturation and temperature move colours the right way and keep alpha',()=>{
  const gray=()=>image(2,2,()=>[100,100,100,77]);
  const warm=grade(gray(),2,2,{temperature:.8});
  assert.ok(warm[0]>100&&warm[2]<100&&warm[3]===77);
  const cool=grade(gray(),2,2,{temperature:-.8});
  assert.ok(cool[2]>100&&cool[0]<100);
  const colour=()=>image(2,2,()=>[200,60,60]);
  const flat=grade(colour(),2,2,{saturation:0});
  assert.ok(Math.abs(flat[0]-flat[1])<2&&Math.abs(flat[1]-flat[2])<2,'zero saturation is grey');
  const vivid=grade(colour(),2,2,{saturation:2});
  assert.ok(vivid[0]-vivid[1]>colour()[0]-colour()[1]);
  const two=()=>image(2,1,x=>x?[200,200,200]:[60,60,60]);
  const hard=grade(two(),2,1,{contrast:1.8}),soft=grade(two(),2,1,{contrast:.6});
  assert.ok(hard[4]-hard[0]>140&&soft[4]-soft[0]<140);
  assert.ok(grade(image(2,2,()=>[10,10,10]),2,2,{temperature:.5,tint:.5}).every(v=>v>=0&&v<=255));
});

test('vignette darkens the corners and leaves the centre',()=>{
  const out=grade(image(21,21,()=>[180,180,180]),21,21,{vignette:.8});
  assert.ok(px(out,21,10,10)[0]>=px(out,21,0,0)[0]+60);
  assert.ok(Math.abs(px(out,21,10,10)[0]-180)<3);
});

test('bloom spreads light from bright pixels only, scales with intensity and radius',()=>{
  const spot=()=>image(41,41,(x,y)=>Math.abs(x-20)<=2&&Math.abs(y-20)<=2?[255,255,255]:[20,20,20]);
  const base=grade(spot(),41,41,{contrast:1.001});
  const lit=grade(spot(),41,41,{bloom:1,bloomRadius:6});
  assert.ok(px(lit,41,24,20)[0]>px(base,41,24,20)[0]+5,'glow around the highlight');
  assert.ok(Math.abs(px(lit,41,0,0)[0]-px(base,41,0,0)[0])<2,'far corners stay put');
  const strong=grade(spot(),41,41,{bloom:2,bloomRadius:6});
  assert.ok(px(strong,41,24,20)[0]>px(lit,41,24,20)[0]);
  const wide=grade(spot(),41,41,{bloom:1,bloomRadius:14});
  assert.ok(px(wide,41,30,20)[0]>px(lit,41,30,20)[0],'a larger radius reaches farther');
  const dim=grade(image(41,41,()=>[90,90,90]),41,41,{bloom:2,bloomThreshold:.9,contrast:1.001});
  assert.ok(Math.abs(px(dim,41,20,20)[0]-90)<3,'nothing above the threshold, no bloom');
});

test('circle of confusion is zero in focus and grows with distance from the focal plane',()=>{
  assert.equal(circleOfConfusion(5,5,4,12),0);
  const near=circleOfConfusion(3,5,4,12),far=circleOfConfusion(20,5,4,12);
  assert.ok(near>0&&far>0&&circleOfConfusion(1,5,4,12)>near);
  assert.equal(circleOfConfusion(1e6,5,1e6,9),9,'capped at the maximum blur');
  assert.throws(()=>circleOfConfusion(0,5,1,1));
});

test('depth of field blurs out-of-focus pixels, keeps the focus plane sharp and edges clean',()=>{
  const w=40,h=20;
  const img=image(w,h,x=>x<20?[255,0,0]:[0,0,255]);
  const depth=Float32Array.from({length:w*h},(_,i)=>i%w<20?5:30); // left half in focus, right half far
  const checker=image(w,h,(x,y)=>x>=20&&(x+y)%2?[255,255,255]:x<20?[255,0,0]:[0,0,0]);
  const out=depthOfField(new Uint8ClampedArray(checker),depth,w,h,{focus:5,aperture:6});
  for(let y=0;y<h;y++)for(let x=0;x<20;x++) assert.deepEqual(px(out,w,x,y),px(checker,w,x,y),'in-focus pixels unchanged');
  const v=(a,x,y)=>px(a,w,x,y)[0];
  const spread=a=>{let lo=255,hi=0;for(let y=4;y<h-4;y++)for(let x=26;x<w-4;x++){lo=Math.min(lo,v(a,x,y));hi=Math.max(hi,v(a,x,y));}return hi-lo;};
  assert.ok(spread(out)<spread(checker)/3,'far checkerboard is smoothed');
  assert.ok(px(out,w,10,10)[2]===0,'blue never bleeds into the sharp subject');
  assert.throws(()=>depthOfField(new Uint8ClampedArray(8),new Float32Array(1),2,2,{focus:1,aperture:1}));
});

test('large images use the half-size bloom path and match the full-size result closely',()=>{
  const w=1600,h=1000; // 1.6 M pixels, over the half-size threshold
  const big=()=>image(w,h,(x,y)=>Math.abs(x-800)<=40&&Math.abs(y-500)<=40?[255,255,255]:[20,20,20]);
  const out=grade(big(),w,h,{bloom:1,bloomRadius:24,contrast:1.001});
  const base=grade(big(),w,h,{contrast:1.001});
  assert.ok(px(out,w,850,500)[0]>px(base,w,850,500)[0]+5,'glow reaches beyond the highlight');
  assert.ok(Math.abs(px(out,w,10,10)[0]-px(base,w,10,10)[0])<2);
  const smallW=800,smallH=500; // same scene at 0.5x scale takes the full-size path
  const small=image(smallW,smallH,(x,y)=>Math.abs(x-400)<=20&&Math.abs(y-250)<=20?[255,255,255]:[20,20,20]);
  const ref=grade(small,smallW,smallH,{bloom:1,bloomRadius:12,contrast:1.001});
  const a=px(out,w,850,500)[0],b=px(ref,smallW,425,250)[0];
  assert.ok(Math.abs(a-b)<10,`half-size path ${a} vs full-size path ${b}`);
});
