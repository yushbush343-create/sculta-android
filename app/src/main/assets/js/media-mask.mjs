// Clip masks in source pixels and source time, so timeline edits never move them off the footage,
// and a planar tracker that follows the masked detail: pyramidal Lucas-Kanade plus a robust similarity fit.
export const MASK_KEYS=3600;
const check=(ok,message)=>{if(!ok)throw Error(message);};
const number=(v,min,max,label)=>{check(Number.isFinite(v)&&v>=min&&v<=max,'Invalid mask '+label);return v;};
const DEG=Math.PI/180;

// x, y: center; w, h: size, as fractions of the source picture. Rotation is in degrees.
export function normalizeMask(raw){
  check(raw&&['ellipse','box'].includes(raw.shape),'Invalid mask shape');
  check(Array.isArray(raw.keys)&&raw.keys.length>0&&raw.keys.length<=MASK_KEYS,'A mask needs 1 to '+MASK_KEYS+' keys');
  let last=-1;
  return {shape:raw.shape,feather:number(raw.feather??0,0,.5,'feather'),invert:raw.invert===true,keys:raw.keys.map(k=>{
    check(Number.isSafeInteger(k.tick)&&k.tick>last,'Mask keys must increase');last=k.tick;
    return {tick:k.tick,x:number(k.x,-4,5,'x'),y:number(k.y,-4,5,'y'),w:number(k.w,.001,8,'width'),h:number(k.h,.001,8,'height'),rotation:number(k.rotation??0,-36000,36000,'rotation')};
  })};
}
export function maskAt({keys},tick){
  let low=0,high=keys.length-1;
  if(tick<=keys[0].tick)return {...keys[0],tick};
  if(tick>=keys[high].tick)return {...keys[high],tick};
  while(high-low>1){const mid=low+high>>1;if(keys[mid].tick<=tick)low=mid;else high=mid;}
  const a=keys[low],b=keys[high],t=(tick-a.tick)/(b.tick-a.tick),mix=k=>a[k]+(b[k]-a[k])*t;
  return {tick,x:mix('x'),y:mix('y'),w:mix('w'),h:mix('h'),rotation:mix('rotation')};
}
// Coverage at a source position. pixel: size of one output pixel in source heights, for a clean edge.
export function maskCoverage(mask,tick,aspect,pixel){
  const m=maskAt(mask,tick),co=Math.cos(m.rotation*DEG),si=Math.sin(m.rotation*DEG),rx=m.w*aspect/2,ry=m.h/2,soft=Math.max(mask.feather,pixel);
  return (u,v)=>{
    const dx=(u-m.x)*aspect,dy=v-m.y,x=Math.abs(co*dx+si*dy),y=Math.abs(co*dy-si*dx);
    let distance;
    if(mask.shape==='box')distance=Math.hypot(Math.max(x-rx,0),Math.max(y-ry,0))+Math.min(Math.max(x-rx,y-ry),0);
    else{const k=Math.hypot(x/rx,y/ry),g=Math.hypot(x/rx/rx,y/ry/ry);distance=g?k*(k-1)/g:-Math.min(rx,ry);}
    const alpha=Math.max(0,Math.min(1,.5-distance/soft));
    return mask.invert?1-alpha:alpha;
  };
}
// Replaces every key in the tracked span and keeps the others.
export function mergeMaskKeys(mask,keys){
  const ticks=keys.map(k=>k.tick),from=Math.min(...ticks),to=Math.max(...ticks);
  return {...mask,keys:[...(mask.keys??[]).filter(k=>k.tick<from||k.tick>to),...keys].sort((a,b)=>a.tick-b.tick)};
}

function pyramid({width,height,rgba}){
  const step=Math.max(1,Math.ceil(Math.max(width,height)/640)),w=Math.floor(width/step),h=Math.floor(height/step),data=new Float32Array(w*h);
  check(w>=16&&h>=16,'The footage is too small to track.');
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let sum=0;
    for(let j=0;j<step;j++)for(let i=0;i<step;i++){const p=((y*step+j)*width+x*step+i)*4;sum+=.2126*rgba[p]+.7152*rgba[p+1]+.0722*rgba[p+2];}
    data[y*w+x]=sum/step/step;
  }
  const levels=[{w,h,data}];
  while(levels.length<5&&Math.min(levels.at(-1).w,levels.at(-1).h)>=48){
    const a=levels.at(-1),b={w:a.w>>1,h:a.h>>1};b.data=new Float32Array(b.w*b.h);
    for(let y=0;y<b.h;y++)for(let x=0;x<b.w;x++){const p=2*y*a.w+2*x;b.data[y*b.w+x]=(a.data[p]+a.data[p+1]+a.data[p+a.w]+a.data[p+a.w+1])/4;}
    levels.push(b);
  }
  return {levels,step,scaleX:step/width,scaleY:step/height};
}
function sample({w,h,data},x,y){
  x=Math.max(0,Math.min(w-1.001,x));y=Math.max(0,Math.min(h-1.001,y));
  const i=x|0,j=y|0,s=x-i,t=y-j,p=j*w+i;
  return (data[p]*(1-s)+data[p+1]*s)*(1-t)+(data[p+w]*(1-s)+data[p+w+1]*s)*t;
}
const R=5,SIZE=(2*R+1)**2,patch=new Float32Array(SIZE),gradX=new Float32Array(SIZE),gradY=new Float32Array(SIZE);
function flow(from,to,x,y){
  let dx=0,dy=0;
  for(let level=from.levels.length-1;level>=0;level--){
    const a=from.levels[level],b=to.levels[level],f=2**-level,px=(x+.5)*f-.5,py=(y+.5)*f-.5;
    let xx=0,xy=0,yy=0,n=0;
    dx*=2;dy*=2;
    for(let j=-R;j<=R;j++)for(let i=-R;i<=R;i++,n++){
      const u=px+i,v=py+j,gx=(sample(a,u+1,v)-sample(a,u-1,v))/2,gy=(sample(a,u,v+1)-sample(a,u,v-1))/2;
      patch[n]=sample(a,u,v);gradX[n]=gx;gradY[n]=gy;xx+=gx*gx;xy+=gx*gy;yy+=gy*gy;
    }
    const det=xx*yy-xy*xy;
    if(det<1e-3*(xx+yy)**2||xx+yy<SIZE*.05){if(level)continue;return null;}
    for(let k=0;k<15;k++){
      let ex=0,ey=0;n=0;
      for(let j=-R;j<=R;j++)for(let i=-R;i<=R;i++,n++){const e=patch[n]-sample(b,px+i+dx,py+j+dy);ex+=e*gradX[n];ey+=e*gradY[n];}
      const sx=(yy*ex-xy*ey)/det,sy=(xx*ey-xy*ex)/det;
      dx+=sx;dy+=sy;
      if(sx*sx+sy*sy<1e-4)break;
    }
  }
  const {w,h}=to.levels[0],ox=x+dx,oy=y+dy;
  return ox>=1&&oy>=1&&ox<w-2&&oy<h-2?[ox,oy]:null;
}
function corners(image,inside,taken,limit){
  const {w,h,data}=image.levels[0],found=[];
  for(let y=4;y<h-4;y++)for(let x=4;x<w-4;x++){
    if(!inside(x,y))continue;
    let xx=0,xy=0,yy=0;
    for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){const p=(y+j)*w+x+i,gx=data[p+1]-data[p-1],gy=data[p+w]-data[p-w];xx+=gx*gx;xy+=gx*gy;yy+=gy*gy;}
    const score=(xx+yy)/2-Math.hypot((xx-yy)/2,xy);
    if(score>200)found.push([score,x,y]);
  }
  found.sort((a,b)=>b[0]-a[0]||a[2]-b[2]||a[1]-b[1]);
  const picked=[],floor=(found[0]?.[0]??0)*.01;
  for(const [score,x,y] of found){
    if(picked.length>=limit||score<floor)break;
    if([...taken,...picked].every(([a,b])=>(a-x)**2+(b-y)**2>=36))picked.push([x,y]);
  }
  return picked;
}
// Similarity as [a, b, tx, ty]: x' = a x - b y + tx, y' = b x + a y + ty.
const apply=([a,b,tx,ty],x,y)=>[a*x-b*y+tx,b*x+a*y+ty];
const undo=([a,b,tx,ty],x,y)=>{const d=a*a+b*b;x-=tx;y-=ty;return [(a*x+b*y)/d,(a*y-b*x)/d];};
function solve(points){
  let mx=0,my=0,nx=0,ny=0;const n=points.length;
  for(const {q,p} of points){mx+=q[0]/n;my+=q[1]/n;nx+=p[0]/n;ny+=p[1]/n;}
  let a=0,b=0,d=0;
  for(const {q,p} of points){const x=q[0]-mx,y=q[1]-my,u=p[0]-nx,v=p[1]-ny;a+=x*u+y*v;b+=x*v-y*u;d+=x*x+y*y;}
  if(d<1e-6)return null;
  a/=d;b/=d;
  return [a,b,nx-a*mx+b*my,ny-b*mx-a*my];
}
function fit(points,tolerance=1.5){
  if(points.length<4)return null;
  const near=s=>points.filter(({q,p})=>{const [x,y]=apply(s,...q);return (x-p[0])**2+(y-p[1])**2<=tolerance**2;});
  let best=[],seed=1;
  const pick=()=>(seed=seed*48271%2147483647)%points.length;
  for(let k=0;k<200;k++){
    const i=pick(),j=pick();if(i===j)continue;
    const s=solve([points[i],points[j]]);if(!s)continue;
    const set=near(s);if(set.length>best.length)best=set;
    if(best.length>points.length*.9)break;
  }
  if(best.length<4||best.length<points.length*.4)return null;
  const inliers=near(solve(best));
  return inliers.length<4?null:{transform:solve(inliers),inliers};
}

// ticks: source times, starting where `mask` is right. frameAt(tick) gives {width,height,rgba}.
// Returns the keys up to the last frame that could be followed; `lost` is the first that could not.
export async function trackMask({mask,ticks,frameAt,signal,onProgress}){
  const start=maskAt(mask,ticks[0]),keys=[start];
  let previous=pyramid(await frameAt(ticks[0])),points=[],transform=[1,0,0,0],turn=0,lost=null,most=0;
  const {scaleX,scaleY}=previous,center=[start.x/scaleX-.5,start.y/scaleY-.5];
  const refill=(image,key)=>{
    const {w,h}=image.levels[0],inside=maskCoverage({shape:mask.shape,feather:0,keys:[key]},0,scaleY/scaleX,scaleY);
    for(const p of corners(image,(x,y)=>inside((x+.5)*scaleX,(y+.5)*scaleY)>.5,points.map(o=>o.p),120-points.length))points.push({p,q:undo(transform,...p)});
    most=points.length;
  };
  refill(previous,start);
  check(points.length>=4,'Too little detail inside the mask to track. Draw it around an area with texture or corners.');
  for(let i=1;i<ticks.length;i++){
    if(signal?.aborted)break;
    let image;
    try{image=pyramid(await frameAt(ticks[i]));}catch(error){if(signal?.aborted)break;throw error;}
    check(image.scaleX===scaleX&&image.scaleY===scaleY,'The footage changed size.');
    const moved=[];
    for(const {p,q} of points){
      const next=flow(previous,image,...p),back=next&&flow(image,previous,...next);
      if(back&&(back[0]-p[0])**2+(back[1]-p[1])**2<=.5)moved.push({p:next,q});
    }
    const found=fit(moved),before=Math.hypot(transform[0],transform[1]),size=found&&Math.hypot(found.transform[0],found.transform[1]);
    if(!found||moved.length<most*.15||size/before<.7||size/before>1.4){lost=ticks[i];break;}
    points=found.inliers;transform=found.transform;
    const angle=Math.atan2(transform[1],transform[0]);
    turn+=Math.atan2(Math.sin(angle-turn),Math.cos(angle-turn));
    const [x,y]=apply(transform,...center),round=v=>Math.round(v*1e5)/1e5,key={tick:ticks[i],x:round((x+.5)*scaleX),y:round((y+.5)*scaleY),w:round(start.w*size),h:round(start.h*size),rotation:round(start.rotation+turn/DEG)};
    keys.push(key);
    if(points.length<most*.6)refill(image,key);
    previous=image;
    onProgress?.(i/(ticks.length-1));
  }
  return {keys,lost};
}
