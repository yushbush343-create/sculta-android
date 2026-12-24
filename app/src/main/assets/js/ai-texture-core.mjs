// Local, bounded semantic recipes. These are procedural PBR estimates, not neural inference.
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const fract=x=>x-Math.floor(x);
const wrap=(x,n)=>((x%n)+n)%n;
const smooth=t=>t*t*(3-2*t);
const mix=(a,b,t)=>a+(b-a)*t;
const color=s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
const patterns={
 wood:{match:/\b(wood|oak|pine|walnut|timber)\b/,lo:'#53351e',hi:'#be9562',rough:.58,metal:0,height:.42},
 stone:{match:/\b(stone|rock|granite|concrete|slate|marble)\b/,lo:'#4e5150',hi:'#a2a3a0',rough:.78,metal:0,height:.7},
 metal:{match:/\b(metal|iron|steel|copper|brass|bronze|aluminum|aluminium)\b/,lo:'#696c71',hi:'#bfc8ca',rough:.29,metal:1,height:.24},
 fabric:{match:/\b(fabric|cloth|cotton|linen|wool|canvas)\b/,lo:'#696871',hi:'#aca5a1',rough:.86,metal:0,height:.6},
 brick:{match:/\b(brick|masonry|tile)\b/,lo:'#85462e',hi:'#d48666',rough:.8,metal:0,height:.85},
 leather:{match:/\b(leather|hide)\b/,lo:'#46271d',hi:'#946342',rough:.53,metal:0,height:.5},
};
export const AI_MATERIAL_KINDS=Object.keys(patterns);
export function normalizeTextureRequest(value={}){
 const {prompt,seed=0,size=256,scale=8,colorHex,referenceRelief=0}=value;
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>1000)throw Error('Enter a material prompt up to 1000 characters.');
 if(!Number.isInteger(seed)||seed<0||seed>2147483647||![128,256,512].includes(size)||!Number.isInteger(scale)||scale<2||scale>32)throw Error('Use a valid seed, resolution (128, 256, 512), and scale 2–32.');
 const text=prompt.toLowerCase(),kind=Object.keys(patterns).find(k=>patterns[k].match.test(text));
 if(!kind)throw Error('Unsupported material. Specify '+AI_MATERIAL_KINDS.join(', ')+'.');
 if(!Number.isFinite(referenceRelief)||referenceRelief<0||referenceRelief>1)throw Error('Reference relief strength must be 0–1.');
 if(colorHex!==undefined&&!/^#[0-9a-f]{6}$/i.test(colorHex))throw Error('Use a six-digit hexadecimal color.');
 const tint=colorHex??(/\bcopper\b/.test(text)?'#ba7452':/\b(brass|bronze)\b/.test(text)?'#c69b59':/\bwalnut\b/.test(text)?'#6b4528':undefined);
 return {prompt:prompt.trim(),kind,seed,size,scale,...(referenceRelief?{referenceRelief}:{}),...(tint?{colorHex:tint}:{}),weathered:/\b(weathered|rusty|corroded|aged|worn)\b/.test(text),dark:/\bdark\b/.test(text),polished:/\b(polished|glossy|smooth)\b/.test(text)};
}
function hash(x,y,s){
 let h=(Math.imul(x,1597334677)^Math.imul(y,3812015801)^s)|0;
 h=Math.imul(h^(h>>>16),0x45d9f3b);h=Math.imul(h^(h>>>16),0x45d9f3b);
 return ((h^(h>>>16))>>>0)/4294967295;
}
function noise(u,v,fx,fy,seed){
 const x=u*fx,y=v*fy,ix=Math.floor(x),iy=Math.floor(y),sx=smooth(fract(x)),sy=smooth(fract(y));
 const f=(a,b)=>hash(wrap(a,fx),wrap(b,fy),seed);
 return mix(mix(f(ix,iy),f(ix+1,iy),sx),mix(f(ix,iy+1),f(ix+1,iy+1),sx),sy);
}
function field(u,v,s){
 const n=(fx,fy,offset=0)=>noise(u,v,fx,fy,s.seed+offset),f=s.scale;
 const low=n(f,f,3),mid=n(f*3,f*3,23),fine=n(f*9,f*9,63);
 let t=.5*low+.3*mid+.2*fine, relief=t, mortar=0;
 if(s.kind==='wood'){
  const wave=.5+.5*Math.sin(2*Math.PI*(u*(f*2)+.65*n(Math.max(2,f/2|0),f,55)+.18*mid));
  relief=t*.3+wave*.7;t=.4*t+.6*wave;
 }else if(s.kind==='metal'){
  const streak=n(f*9,2,70);relief=.25*t+.75*streak;t=mix(t,streak,.65);
 }else if(s.kind==='fabric'){
  const warp=.5+.5*Math.cos(2*Math.PI*u*f*3),weft=.5+.5*Math.cos(2*Math.PI*v*f*3);
  relief=(warp+weft)/2;t=.5*t+.5*Math.max(warp,weft);
 }else if(s.kind==='brick'){
  const row=Math.floor(v*f),bx=fract(u*f+(row%2)*.5),by=fract(v*f),distance=Math.min(bx,1-bx,by,1-by);
  mortar=1-smooth(clamp(distance/.065));relief=t*(1-mortar)*.6+(1-mortar)*.4;
 }else if(s.kind==='leather')relief=.3*low+.7*fine;
 const oxidation=s.weathered?clamp((n(f,f,129)*.65+mid*.35-.45)*3):0;
 return {t,relief:clamp(relief),mortar,oxidation};
}
function checkReference(ref){
 if(!ref||!Number.isInteger(ref.width)||!Number.isInteger(ref.height)||ref.width<1||ref.height<1||ref.width*ref.height>1024*1024||!(ref.data instanceof Uint8Array||ref.data instanceof Uint8ClampedArray)||ref.data.length!==ref.width*ref.height*4)throw Error('Invalid reference image.');
}
function tileReference(ref,u,v){
 // Mirrored periodic reference sampling: both opposing boundaries have the
 // same value, while the original image remains available in each quadrant.
 const x=(u<.5?u*2:2-u*2)*(ref.width-1),y=(v<.5?v*2:2-v*2)*(ref.height-1),
 ix=Math.floor(x),iy=Math.floor(y),sx=x-ix,sy=y-iy;
 const p=(a,b,k)=>ref.data[(b*ref.width+a)*4+k],rx=Math.min(ix+1,ref.width-1),ry=Math.min(iy+1,ref.height-1);
 // Interpolate premultiplied RGB, then unpremultiply. Fully transparent
 // source pixels must not bleed arbitrary hidden RGB into visible material.
 const taps=[[ix,iy,(1-sx)*(1-sy)],[rx,iy,sx*(1-sy)],[ix,ry,(1-sx)*sy],[rx,ry,sx*sy]],alpha=taps.reduce((sum,[a,b,w])=>sum+w*p(a,b,3),0);
 return [0,1,2].map(k=>alpha?taps.reduce((sum,[a,b,w])=>sum+w*p(a,b,k)*p(a,b,3),0)/alpha:0).concat(alpha);
}
function pixel(data,i,r,g=r,b=r){data[i]=r;data[i+1]=g;data[i+2]=b;data[i+3]=255;}
export function generateTextureSet(input,{reference}={}){
 const s=normalizeTextureRequest(input),p=patterns[s.kind],size=s.size,period=size-1;
 if(reference)checkReference(reference);if(s.referenceRelief&&!reference)throw Error('Reference relief needs an image.');
 const maps=Object.fromEntries(['map','roughnessMap','metalnessMap','normalMap','aoMap','height'].map(k=>[k,new Uint8ClampedArray(size*size*4)]));
 const heights=new Float32Array(size*size),lo=color(p.lo),hi=color(p.hi),tint=s.colorHex?color(s.colorHex):null;
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const ux=wrap(x,period)/period,uy=wrap(y,period)/period, i=(y*size+x)*4;
   const {t,relief,mortar,oxidation}=field(ux,uy,s);
   const ref=reference?tileReference(reference,ux,uy):null;
   // Explicitly opt-in artistic luminance-to-relief, not inferred physical
   // depth. Dark/light source shading is ambiguous; default is unchanged.
   const refStrength=(s.referenceRelief??0)*(ref?.[3]??0)/255,
     luminance=ref?(.2126*ref[0]+.7152*ref[1]+.0722*ref[2])/255:0,
     h=mix(relief,luminance,refStrength*.8);heights[i/4]=h*p.height;
   const rgb=lo.map((c,j)=>{
    let v=mix(c,hi[j],t);
    if(tint)v=tint[j]*(.65+.7*t);
    if(s.dark)v*=.55;
    if(p.metal&&oxidation)v=mix(v,[135,62,25][j],oxidation*.75);
    if(mortar)v=mix(v,136,mortar);
    if(ref)v=mix(v,ref[j],.8*ref[3]/255);
    return clamp(v,0,255);
   });
   pixel(maps.map,i,...rgb);
   pixel(maps.roughnessMap,i,255*clamp((s.polished?.19:p.rough)+(.5-t)*.2+oxidation*.4+mortar*.1+refStrength*(.5-luminance)*.12,.04,.98));
   pixel(maps.metalnessMap,i,255*p.metal*(1-oxidation));
   pixel(maps.aoMap,i,255*clamp(.76+h*.24-mortar*.16));
   pixel(maps.height,i,255*h*p.height);
 }
 // Periodic differences yield coherent normalized tangent-space normals.
 const h=(x,y)=>heights[wrap(y,period)*size+wrap(x,period)];
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const dx=(h(x+1,y)-h(x-1,y))*2,dy=(h(x,y+1)-h(x,y-1))*2;
  const length=Math.hypot(dx,dy,1);
  pixel(maps.normalMap,(y*size+x)*4,127.5*(1-dx/length),127.5*(1-dy/length),127.5*(1+1/length));
 }
 return {request:s,size,maps,method:reference?'procedural-reference':'procedural',warnings:reference?['Mirrored UV reference tile; physical maps are estimates, not recovered measurements.',...(s.referenceRelief?['Opt-in reference luminance drives artistic relief, AO and roughness; image shading is not measured geometry.']:[])]:['Procedural PBR estimate, no neural inference.']};
}
export function blendTextureRegion(base,next,mask){
 if(base.size!==next.size||!ArrayBuffer.isView(mask)||mask.length!==base.size**2)throw Error('Mask must match material resolution.');
 const maps={};
 for(const name of Object.keys(base.maps)){
  const a=base.maps[name],b=next.maps[name];if(b?.length!==a.length)throw Error('Incompatible material map.');
  const out=new Uint8ClampedArray(a.length);
  for(let i=0;i<out.length;i+=4){
   const weight=mask[i/4]/255;
   if(name==='normalMap'&&weight>0&&weight<1){
     const n=[0,1,2].map(k=>mix(a[i+k]/127.5-1,b[i+k]/127.5-1,weight)),l=Math.hypot(...n)||1;
     pixel(out,i,...n.map(v=>127.5*(1+v/l)));
   }else for(let k=0;k<4;k++)out[i+k]=mix(a[i+k],b[i+k],weight);
  }
  maps[name]=out;
 }
 return {...next,maps,method:'regional-blend',warnings:[...next.warnings,'A regional mask may introduce nonperiodic edges.']};
}
export function textureMetrics(set){
 const {size,maps}=set;let maxEdgeDelta=0,min=255,max=0;
 for(const m of Object.values(maps)){
  for(let y=0;y<size;y++)for(let k=0;k<3;k++)maxEdgeDelta=Math.max(maxEdgeDelta,Math.abs(m[(y*size)*4+k]-m[(y*size+size-1)*4+k]));
  for(let x=0;x<size;x++)for(let k=0;k<3;k++)maxEdgeDelta=Math.max(maxEdgeDelta,Math.abs(m[x*4+k]-m[((size-1)*size+x)*4+k]));
 }
 for(let i=0;i<maps.map.length;i+=4){const l=(maps.map[i]+maps.map[i+1]+maps.map[i+2])/3;min=Math.min(min,l);max=Math.max(max,l);}
 return {maxEdgeDelta,colorVariation:max-min,size,bytes:Object.values(maps).reduce((n,m)=>n+m.byteLength,0)};
}
