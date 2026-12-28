// G20.46: masks on imported footage, and the tracker that keeps them on the picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {TIMEBASE,editSequence,frameTick,normalizeSequence,parseSequence,serializeSequence,sourceTick} from '../app/src/main/assets/js/media-sequence.mjs';
import {clipPlacement,composeFrame} from '../app/src/main/assets/js/media-composite.mjs';
import {MASK_KEYS,maskAt,mergeMaskKeys,trackMask} from '../app/src/main/assets/js/media-mask.mjs';

const W=320,H=180;
const hash=(x,y,s)=>{let n=Math.imul(x,374761393)+Math.imul(y,668265263)+Math.imul(s,1274126177)|0;n=Math.imul(n^n>>>13,1274126177);return((n^n>>>16)>>>0)/4294967296;};
const noise=(x,y,s)=>{const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j;return(hash(i,j,s)*(1-a)+hash(i+1,j,s)*a)*(1-b)+(hash(i,j+1,s)*(1-a)+hash(i+1,j+1,s)*a)*b;};
// A textured disc over a textured background; `seed` changes both, like a hard cut.
function picture({x,y,s=1,r=0},seed=1){
  const rgba=new Uint8ClampedArray(W*H*4),co=Math.cos(r),si=Math.sin(r);
  for(let j=0;j<H;j++)for(let i=0;i<W;i++){
    const dx=i-x,dy=j-y,u=(co*dx+si*dy)/s,v=(co*dy-si*dx)/s,c=255*(Math.hypot(u,v)<34?noise(u/6+90,v/6+90,seed):noise(i/8,j/8,seed+50)),p=(j*W+i)*4;
    rgba[p]=rgba[p+1]=rgba[p+2]=c;rgba[p+3]=255;
  }
  return {width:W,height:H,rgba};
}
const maskOn=(p,tick=0)=>({shape:'ellipse',feather:0,keys:[{tick,x:(p.x+.5)/W,y:(p.y+.5)/H,w:68/W,h:68/H,rotation:0}]});
const doc=(clip={})=>({version:1,width:W,height:H,fps:{num:30,den:1},assets:[{id:'a',kind:'video',duration:TIMEBASE*4,hash:'a'.repeat(64),width:W,height:H}],
  tracks:[{id:'t',kind:'video',clips:[{id:'c',assetId:'a',start:0,duration:TIMEBASE*2,sourceIn:0,...clip}]}]});

test('the mask follows a disc that moves, turns and grows',async()=>{
  const pose=t=>({x:80+3*t,y:90+20*Math.sin(t/8),s:1+t/120,r:t/40});
  const {keys,lost}=await trackMask({mask:maskOn(pose(0)),ticks:Array.from({length:40},(_,i)=>i),frameAt:async t=>picture(pose(t))});
  assert.equal(lost,null);assert.equal(keys.length,40);
  for(const k of keys){
    const p=pose(k.tick);
    assert.ok(Math.hypot(k.x*W-.5-p.x,k.y*H-.5-p.y)<1.5,`center at ${k.tick}`);
    assert.ok(Math.abs(k.w*W/68/p.s-1)<.04,`size at ${k.tick}`);
    assert.ok(Math.abs(k.rotation-p.r*180/Math.PI)<3,`turn at ${k.tick}`);
  }
});

test('tracking stops at a cut and says where, and refuses a blank area',async()=>{
  const p={x:160,y:90},ticks=[0,1,2,3,4,5,6];
  const cut=await trackMask({mask:maskOn(p),ticks,frameAt:async t=>picture(p,t<4?1:7)});
  assert.equal(cut.lost,4);assert.equal(cut.keys.length,4);
  const blank={width:W,height:H,rgba:new Uint8ClampedArray(W*H*4).fill(128)};
  await assert.rejects(trackMask({mask:maskOn(p),ticks,frameAt:async()=>blank}),/Too little detail/);
});

test('stopping keeps the part already tracked',async()=>{
  const p={x:160,y:90},controller=new AbortController();
  const {keys,lost}=await trackMask({mask:maskOn(p),ticks:[0,1,2,3,4],signal:controller.signal,frameAt:async()=>picture(p),onProgress:v=>{if(v>=.5)controller.abort();}});
  assert.equal(keys.length,3);assert.equal(lost,null);
});

test('a mask keeps its source frame through split, speed, reverse and saving',()=>{
  const keys=Array.from({length:61},(_,i)=>({tick:frameTick(i),x:i/60,y:.5,w:.2,h:.2,rotation:0})),mask={shape:'box',feather:.02,invert:true,keys};
  const split=editSequence(doc({mask}),'split',{trackId:'t',clipId:'c',tick:TIMEBASE,newId:'d'}),right=split.tracks[0].clips[1];
  const at=TIMEBASE*3/2;
  assert.ok(Math.abs(maskAt(right.mask,sourceTick(right,at)).x-.75)<1e-6);
  const back=normalizeSequence(doc({mask,reverse:true})).tracks[0].clips[0];
  assert.ok(Math.abs(maskAt(back.mask,sourceTick(back,TIMEBASE/2)).x-.75)<1e-4);
  const saved=parseSequence(serializeSequence(split));
  assert.deepEqual(saved,split);assert.equal(saved.tracks[0].clips[0].mask.invert,true);
  assert.equal('mask' in normalizeSequence(doc()).tracks[0].clips[0],false);
  assert.throws(()=>normalizeSequence(doc({mask:{shape:'star',keys}})),/mask shape/);
  assert.throws(()=>normalizeSequence(doc({mask:{shape:'box',keys:Array(MASK_KEYS+1).fill(0).map((_,i)=>({...keys[0],tick:i}))}})),/keys/);
});

test('tracked keys replace only their own span',()=>{
  const key=(tick,x)=>({tick,x,y:0,w:1,h:1,rotation:0});
  assert.deepEqual(mergeMaskKeys({keys:[key(0,0),key(5,0),key(9,0)]},[key(6,1),key(4,1)]).keys.map(k=>[k.tick,k.x]),[[0,0],[4,1],[6,1],[9,0]]);
});

test('the compositor cuts the clip to the shape, wherever the clip is placed',async()=>{
  const white={width:W,height:H,rgba:new Uint8ClampedArray(W*H*4).fill(255)},mask={shape:'ellipse',feather:0,keys:[{tick:0,x:.3,y:.4,w:.25,h:.4,rotation:20}]};
  for(const [extra,scale] of [[{},1],[{transform:{x:.1,y:-.05,scale:.7,rotation:35}},.49]]){
    const d=normalizeSequence(doc({mask,...extra})),{rgba}=await composeFrame(d,0,()=>white);
    let area=0,x=0,y=0;
    for(let i=0;i<W*H;i++){const a=rgba[i*4+3]/255;area+=a;x+=a*(i%W+.5);y+=a*(Math.floor(i/W)+.5);}
    assert.ok(Math.abs(area/(Math.PI*.125*W*.2*H*scale)-1)<.02,`area ${area}`);
    const place=clipPlacement(d,d.tracks[0].clips[0],0,W,H),[u,v]=place.toFrame(.3,.4),[a,b]=place.toSource(u,v);
    assert.ok(Math.abs(x/area/W-u)<.003&&Math.abs(y/area/H-v)<.003);
    assert.ok(Math.abs(a-.3)<1e-9&&Math.abs(b-.4)<1e-9);
  }
  const alpha=async m=>(await composeFrame(doc({mask:m}),0,()=>white)).rgba[(Math.floor(.4*H)*W+Math.floor(.3*W))*4+3];
  assert.equal(await alpha(mask),255);assert.equal(await alpha({...mask,invert:true}),0);
});
