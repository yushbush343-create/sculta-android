// Phase 54: the original-character hairstyle is anchored to the generated head
// rather than standing above it as one ring of nearly vertical guides.
import { sampleHead } from './character-head.mjs';
import { createStrandGroup } from './hair.mjs';

const unit = a => {
  const length=Math.hypot(...a)||1;
  return a.map(v=>v/length);
};

export function scalpGroom(head,{style='sweep',length,curl=0}){
  if(!['sweep','back','fringe'].includes(style)) throw new RangeError('Choose a supported hairstyle.');
  if(!Number.isFinite(length)||length<=0||!Number.isFinite(curl)||curl<0||curl>1) throw new RangeError('Invalid hair length or curl.');
  const guides=[], scale=head.headH;
  const layers=[{count:8,v:.80},{count:6,v:.94},{count:4,v:1}];
  for(const [layer,{count,v}] of layers.entries()) for(let j=0;j<count;j++){
    const angle=2*Math.PI*(j+(layer===1?.5:0))/count;
    const x=Math.sin(angle),z=Math.cos(angle);
    const level=layer===0?v-.105*Math.max(0,-z)+.015*Math.max(0,z):v;
    const p=sampleHead(head,level,angle);
    if(layer===2){
      p[0]*=.46;p[2]*=.46;p[1]+=scale*.047;
    }
    const forward=style==='back'?-.95:style==='fringe'?.84:-.26;
    const side=style==='sweep'?.90:style==='back'?.14:.18;
    const crown=layer===2;
    const points=[p];
    for(let i=1;i<=7;i++){
      const t=(i-1)/6;
      const wave=Math.sin(i*1.41+j*.73)*curl*.29;
      const outlet=crown?.28:.55;
      const tucking=t**1.15;
      const direction=unit([
        x*(outlet*(1-t*.5)+t*.16)+side*(1-tucking*.75)+wave,
        (crown?.36:.18)*(1-t)-tucking*(1.05+Math.min(1,length/scale)*.55),
        z*(outlet*(1-t*.5)+t*.16)+forward*(1-tucking*.64)
      ]);
      const prev=points.at(-1);
      points.push(direction.map((v,k)=>prev[k]+v*length/7));
    }
    guides.push({points});
  }
  return createStrandGroup('hair',guides,{width:Math.max(.012,Math.min(.029,scale*.125)),
    taper:.73,clump:.55,spread:scale*.065});
}

// Match the hair card texture's lower UV strip. A fitted base fills gaps
// between cards without increasing draw calls or hiding the root edits.
export function buildScalpBase(head,style='sweep'){
  const sides=28,rows=5, positions=[],uvs=[],indices=[];
  const lift=Math.min(.003,head.headH*.014);
  for(let row=0;row<=rows;row++){
    const t=row/rows;
    for(let col=0;col<=sides;col++){
      const u=col/sides,theta=2*Math.PI*u;
      const front=Math.cos(theta),side=Math.sin(theta);
      const sweep=style==='sweep'?.032*side*front:0;
      const hairline=.742+.088*Math.max(0,front)-.072*Math.max(0,-front)+sweep+.011*Math.sin(theta*7);
      const point=sampleHead(head,hairline+(1-hairline)*t,theta);
      point[0]+=side*lift*.55;
      point[1]+=lift*(.62+t*.38)+head.headH*.025*(t**3);
      point[2]+=front*lift*.55;
      positions.push(...point);
      uvs.push(u,.02+t*.24);
      if(row<rows&&col<sides){
        const a=row*(sides+1)+col,b=a+1,c=a+sides+1;
        indices.push(a,b,c,b,c+1,c);
      }
    }
  }
  const center=positions.length/3,ring=rows*(sides+1);
  const a=sampleHead(head,1,0),b=sampleHead(head,1,Math.PI);
  positions.push(0,head.chinY+head.headH+lift+head.headH*.073,(a[2]+b[2])*.5);
  uvs.push(.5,.26);
  for(let col=0;col<sides;col++) indices.push(ring+col,ring+col+1,center);
  return {positions,uvs,indices};
}
