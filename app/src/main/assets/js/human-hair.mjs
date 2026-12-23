// Sculpted hair for the human base: overlapping tapered locks combed over the skull, plus a cap that hides the scalp.
import {createStrandGroup,editGuide} from './hair.mjs';
import {hexToLinearRgb} from './character-materials.mjs';

const POINTS=8,ROWS=8,SIDES=32;
const add=(a,b,k=1)=>a.map((v,i)=>v+k*b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const l=Math.hypot(...a)||1;return a.map(v=>v/l);};
const mix=(a,b,t)=>a+(b-a)*t,ease=t=>{t=Math.min(1,Math.max(0,t));return t*t*(3-2*t);};
const aim=(turn,rise)=>[Math.sin(turn)*Math.cos(rise),Math.sin(rise),Math.cos(turn)*Math.cos(rise)];
function rng(seed){let s=seed>>>0;return ()=>{s=(s+0x6d2b79f5)>>>0;let t=Math.imul(s^(s>>>15),s|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}

// Lowest hair at each turn around the head: forehead, temple, over the ear, nape.
function hairline(turn){
  const a=Math.abs(Math.atan2(Math.sin(turn),Math.cos(turn)))*180/Math.PI,line=[[0,35],[28,35],[50,27],[68,8],[95,8],[120,-14],[180,-26]];
  const i=Math.max(1,line.findIndex(p=>p[0]>=a)),[x0,y0]=line[i-1],[x1,y1]=line[i];
  return mix(y0,y1,ease((a-x0)/(x1-x0)))*Math.PI/180;
}
const STYLES={
  // Direction the hair is combed at a point on the unit skull.
  sweep:d=>{const side=d[0]-.34;return [side<0?-1:.9,.1,d[2]>.2?.25:-.75];},
  back:d=>[d[0]*.35,.25*Math.max(0,d[2]),-1],
  fringe:d=>add(d,unit([.12,.86,-.5]),-1)
};

export function humanHair(head,{style='sweep',length,curl=0,strands=80,seed=1,color='#6f583e',edits=[]}){
  if(!STYLES[style]) throw new RangeError('Choose a supported hairstyle.');
  if(!Number.isFinite(length)||length<=0||!Number.isFinite(curl)||curl<0||curl>1) throw new RangeError('Invalid hair length or curl.');
  if(!Array.isArray(edits)||edits.length>64) throw new RangeError('Use at most 64 hair-guide edits.');
  const {center:o,radial,headH}=head,rand=rng(seed),comb=STYLES[style];
  const count=Math.round(Math.min(112,Math.max(36,40+strands*.6))),guides=[],shades=[];
  for(let i=0,made=0;made<count&&i<count*12;i++){
    // An even spiral over the scalp, from the edge up, so upper locks lie over lower ones.
    const rise=Math.asin(Math.min(.995,-.45+1.45*(i%(count*3)+.5)/(count*3))),turn=i*2.39996+rand()*.2;
    if(rise<hairline(turn)+.05||i%3) continue;
    made++;
    let d=aim(turn,rise),p=add(o,d,radial(d)+headH*.012);
    const points=[p],reach=style==='fringe'&&d[2]>.25?.6:1,step=Math.min(length*reach*(.8+.4*rand()),headH*2.6)/(POINTS-1),phase=rand()*6.28,sway=(rand()-.5)*.35;
    let heading=unit(comb(d));
    const lift=headH*(.055+.035*rand())*(.55+.45*Math.max(0,d[1]));
    for(let k=1;k<POINTS;k++){
      const t=k/(POINTS-1),flow=add(comb(d),d,-dot(comb(d),d));
      const below=ease((hairline(Math.atan2(d[0],d[2]))-Math.asin(d[1]))/.2+.5);
      const side=cross(d,flow),wave=Math.sin(k*1.9+phase)*curl*.9+sway;
      let want=unit(add(add(flow,side,wave),[0,-1,0],.25+below*2.2));
      want=unit(add(want,d,-Math.max(-1,dot(want,d))*(1-below)));
      heading=unit(add(heading.map(v=>v*.55),want));
      p=add(p,heading,step);
      const from=add(p,o,-1),away=unit(from),floor=radial(away)+headH*.03+lift*Math.sin(Math.PI*Math.min(1,.22+t*.72));
      const now=Math.hypot(...from),target=below>.6?Math.max(now,floor):floor;
      p=add(o,away,mix(now,target,now<floor?1:.75));d=away;points.push(p);
    }
    guides.push({points});shades.push(.78+.4*rand());
  }
  for(const {guide,point,delta} of edits){
    if(!Number.isInteger(guide)||!guides[guide]) throw new RangeError('Unknown hair guide.');
    guides[guide]=editGuide(guides[guide],point,delta);
  }
  const width=headH*.30*Math.sqrt(80/count),group=createStrandGroup('hair',guides,{width,taper:.8,clump:0,spread:0});
  const positions=[],colors=[],uvs=[],indices=[],base=hexToLinearRgb(color);
  const put=(p,shade,u,v)=>{positions.push(...p);uvs.push(u,v);colors.push(...base.map(v=>Math.min(1,v*shade)));return positions.length/3-1;};

  // Cap: a grid between the hairline and the top of the skull.
  const cap=[];
  for(let r=0;r<=ROWS;r++) for(let k=0;k<SIDES;k++){
    const turn=2*Math.PI*k/SIDES,low=hairline(turn)-.02,d=aim(turn,mix(low,Math.PI/2-.02,r/ROWS));
    cap.push(put(add(o,d,radial(d)+headH*(r?.03:.004)),r?.6:.72,k/SIDES,.02+.2*r/ROWS));
  }
  const top=put(add(o,[0,1,0],radial([0,1,0])+headH*.03),.6,.5,.24);
  for(let k=0;k<SIDES;k++){
    const n=(k+1)%SIDES;
    for(let r=0;r<ROWS;r++){const a=cap[r*SIDES+k],b=cap[r*SIDES+n],c=cap[(r+1)*SIDES+k],e=cap[(r+1)*SIDES+n];indices.push(a,b,c,b,e,c);}
    indices.push(cap[ROWS*SIDES+k],cap[ROWS*SIDES+n],top);
  }
  // Locks: a raised spine between two edges that tuck toward the head.
  for(const [g,{points}] of guides.entries()){
    let previous;
    for(let k=0;k<POINTS;k++){
      const t=k/(POINTS-1),p=points[k],along=unit(add(points[Math.min(POINTS-1,k+1)],points[Math.max(0,k-1)],-1));
      const out=unit(add(p,o,-1)),side=unit(cross(out,along)),w=width*.5*(k===POINTS-1?.02:mix(.4,1,ease(t*4)))*(1-.35*t*t);
      const rise=w*.55,tint=shades[g]*mix(.62,1.05,ease(t*1.8));
      const row=[put(add(add(p,side,-w),out,-rise*.75),tint*.72,0,.3+.7*t),put(add(p,out,rise*.4),tint*1.12,.5,.3+.7*t),put(add(add(p,side,w),out,-rise*.75),tint*.72,1,.3+.7*t)];
      if(previous) for(let q=0;q<2;q++) indices.push(previous[q],previous[q+1],row[q],previous[q+1],row[q+1],row[q]);
      previous=row;
    }
  }
  return {group,mesh:{positions:Float32Array.from(positions),colors:Float32Array.from(colors),uvs:Float32Array.from(uvs),indices:Uint32Array.from(indices)}};
}
