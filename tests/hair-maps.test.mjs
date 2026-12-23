// The worn hairstyles' own pictures, as humanTextures hands them on. Node has no WebP reader, so ffmpeg decodes them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {evenHair} from '../app/src/main/assets/js/human-skin.mjs';
import {readWear} from './human-base.mjs';
import {loadWear,shapePoints,buildHuman} from '../app/src/main/assets/js/human.mjs';
import {dressHuman} from '../app/src/main/assets/js/human-wear.mjs';
import {CATALOGUE} from '../app/src/main/assets/js/human-catalogue.mjs';

const skip=spawnSync('ffmpeg',['-version']).status===0?false:'ffmpeg is not installed';
function read(name){
  const path=fileURLToPath(new URL(`../app/src/main/assets/human/tex/${name}.webp`,import.meta.url));
  const [width,height]=spawnSync('ffprobe',['-v','error','-show_entries','stream=width,height','-of','csv=p=0',path],{encoding:'utf8'}).stdout.trim().split(',').map(Number);
  return {width,height,data:new Uint8ClampedArray(spawnSync('ffmpeg',['-v','error','-i',path,'-f','rawvideo','-pix_fmt','rgba','-'],{maxBuffer:1<<26}).stdout)};
}
// What the alpha test keeps (cutout .35).
const cut=({data,width,height})=>Uint8Array.from({length:width*height},(_,i)=>data[4*i+3]>=89);
// Separate pieces of it.
function scraps(image){
  const kept=cut(image),{width}=image,stack=[];let count=0;
  for(let i=0;i<kept.length;i++) if(kept[i]){
    count++;kept[i]=0;stack.push(i);
    while(stack.length){const k=stack.pop(),x=k%width;for(const o of [k-width,k+width,x?k-1:-1,x<width-1?k+1:-1]) if(kept[o]){kept[o]=0;stack.push(o);}}
  }
  return count;
}
// Length of its outline against the outline of the same shape smoothed over a 64th of the sheet: 1 is a clean edge.
function ragged(image){
  const {width,height}=image,kept=cut(image),r=Math.round(width/128),sum=new Int32Array((width+1)*(height+1));
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) sum[(y+1)*(width+1)+x+1]=kept[y*width+x]+sum[y*(width+1)+x+1]+sum[(y+1)*(width+1)+x]-sum[y*(width+1)+x];
  const smooth=Uint8Array.from(kept,(_,i)=>{
    const x=i%width,y=Math.floor(i/width),a=Math.max(0,x-r),b=Math.min(width,x+r+1),c=Math.max(0,y-r),d=Math.min(height,y+r+1),at=(u,v)=>sum[v*(width+1)+u];
    return 2*(at(b,d)-at(a,d)-at(b,c)+at(a,c))>(b-a)*(d-c);
  });
  const outline=m=>m.reduce((s,v,i)=>s+((i%width<width-1&&v!==m[i+1])+(i<m.length-width&&v!==m[i+width])),0);
  return outline(kept)/outline(smooth);
}
// Share of the hair in patches, a 32nd of the sheet wide, under 0.6 of the usual brightness.
function patches({data,width,height}){
  const side=Math.round(width/32),cells=[],all=[];
  for(let y=0;y<height;y+=side) for(let x=0;x<width;x+=side){
    let sum=0,n=0;
    for(let j=y;j<Math.min(height,y+side);j++) for(let i=x;i<Math.min(width,x+side);i++){const q=4*(j*width+i);if(data[q+3]>=89){sum+=data[q];n++;all.push(data[q]);}}
    if(n) cells.push([sum/n,n]);
  }
  const median=all.sort((a,b)=>a-b)[all.length>>1];
  return cells.reduce((s,[mean,n])=>s+(mean<.6*median?n:0),0)/all.length;
}

test('the short hair carries no dark patches, which show on grey as dirt',{skip},()=>{
  const image=read('hair-pixie'),before=patches(image),after=patches({...image,data:evenHair(image.data,image.width)});
  console.log(`# hair-pixie dark patches ${(100*before).toFixed(1)}% -> ${(100*after).toFixed(1)}%`);
  assert.ok(after<.01,`${(100*after).toFixed(1)}% of the hair sits in dark patches`);
});

test('the short hair carries no dark strands, which show on grey as black lines',{skip},()=>{
  const image=read('hair-pixie'),done=evenHair(image.data,image.width),tones=[];
  for(let i=0;i<done.length;i+=4) if(done[i+3]>=89) tones.push(done[i]);
  tones.sort((a,b)=>a-b);
  const share=tones.filter(v=>v<.6*tones[tones.length>>1]).length/tones.length;
  assert.ok(share<.005,`${(100*share).toFixed(1)}% of the hair is in dark strands`);
});

test('hairlines end in an outline, not in loose pixels',{skip},()=>{
  for(const [name,edge,pieces] of [['hair-quiff',1.3,5],['hair-ponytail',1.1,25],['hair-pixie',1.4,Infinity]]){
    const image=read(name),done={...image,data:evenHair(image.data,image.width)},now=ragged(done),count=scraps(done);
    console.log(`# ${name} outline ${ragged(image).toFixed(2)} -> ${now.toFixed(2)}, pieces ${scraps(image)} -> ${count}`);
    assert.ok(now<=edge&&count<=pieces,`${name}: outline ${now.toFixed(2)}, ${count} pieces`);
    // Cards mapped into the gaps of the picture must stay unseen.
    assert.ok(done.data.every((v,i)=>i%4!==3||v<=image.data[i]),`${name} gained cover`);
  }
});

test('no hairstyle has faces lit from behind, which draw as black triangles',async()=>{
  await loadWear(CATALOGUE.map(i=>i.id),readWear);
  for(const {id} of CATALOGUE.filter(i=>i.kind==='hair')){
    const spec={bodyType:'average',heightMeters:1.75,face:{},surface:512,rig:'full',skinColor:'#c18a62',hair:{id}},shape=shapePoints(spec);
    const {positions:p,indices:ix,normals:n}=dressHuman(spec,shape,buildHuman(spec,shape).body).parts[0];
    let dark=0;
    for(let t=0;t<ix.length;t+=3){
      const [a,b,c]=[0,1,2].map(k=>3*ix[t+k]),u=[0,1,2].map(k=>p[b+k]-p[a+k]),v=[0,1,2].map(k=>p[c+k]-p[a+k]),face=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      if([0,1,2].reduce((s,k)=>s+face[k]*(n[a+k]+n[b+k]+n[c+k]),0)<=0) dark++;
    }
    assert.ok(dark<.03*ix.length/3,`${id}: ${(300*dark/ix.length).toFixed(1)}% of its faces are lit from behind`);
  }
});
