import {faceTransition,relaxTransition} from './character-face-transition.mjs';
import {eyeApertures} from './character-eye-aperture.mjs';
import {faceDepth} from './character-face-geometry.mjs';

// Replace the front grid inside the mouth region, preserving the perimeter
// vertex IDs so the socket and cheek are one indexed skin surface.
export function connectMouth(positions,indices,head,origin,face,points){
  const {firstVertex,firstIndex,segments,headH}=head;
  const width=headH*(.108+.028*(face.mouthWidth??0))*.60;
  const height=headH*(.018+.004*(face.lipFullness??0))*.60;
  const col=x=>(x+segments)%segments, vertex=(y,x)=>firstVertex+y*segments+col(x);
  const left=-4,right=4,bottom=2,top=7;
  const perimeter=[];
  for(let x=left;x<right;x++) perimeter.push(vertex(bottom,x));
  for(let y=bottom;y<top;y++) perimeter.push(vertex(y,right));
  for(let x=right;x>left;x--) perimeter.push(vertex(top,x));
  for(let y=top;y>bottom;y--) perimeter.push(vertex(y,left));
  const removed=new Set();
  for(let y=bottom;y<top;y++) for(let x=left;x<right;x++){
    const start=firstIndex+(y*segments+col(x))*6;
    for(let i=0;i<6;i++) removed.add(start+i);
  }
  const [mx,my,mz]=origin;
  const verts=Array.from(positions), bridge=[];
  const rimStart=verts.length/3;
  // Outer vermilion border and inner aperture are part of the same skin.
  for(const factor of [1.62,1]) for(const i of perimeter){
    const dx=positions[i*3]-mx,dy=positions[i*3+1]-my;
    const r=Math.hypot(dx/width,dy/height),x=mx+factor*dx/r,y=my+factor*dy/r;
    const z=faceDepth(positions,indices,x,y);
    verts.push(x,y,(Number.isFinite(z)?z:mz)+headH*(factor>1?.009:.001));
  }
  const frontArea=(a,b,c)=>(verts[b*3]-verts[a*3])*(verts[c*3+1]-verts[a*3+1])-
    (verts[b*3+1]-verts[a*3+1])*(verts[c*3]-verts[a*3]);
  for(let k=0;k<perimeter.length;k++){
    const next=(k+1)%perimeter.length,a=perimeter[k],b=perimeter[next],c=rimStart+k,d=rimStart+next;
    // An aggressively deformed chin can invert the transition. In that
    // case preserve the legacy closed skin rather than introducing folds.
    if(frontArea(a,b,c)<=0||frontArea(b,d,c)<=0) return {positions,indices};
    const e=c+perimeter.length,f=d+perimeter.length;
    if(frontArea(c,d,e)<=0||frontArea(d,f,e)<=0) return {positions,indices};
    bridge.push(c,d,e,d,f,e);
  }
  const lipEnd=verts.length/3;
  const transition=faceTransition(positions,indices,perimeter,perimeter.map((_,k)=>{
    const id=rimStart+k;
    return {id,point:verts.slice(3*id,3*id+3)};
  }),lipEnd);
  verts.push(...transition.added);
  bridge.push(...relaxTransition(verts,transition.faces));
  const eyeStart=verts.length/3;
  const eyes=points?eyeApertures(positions,indices,head,points,face,eyeStart):null;
  if(eyes) {
    verts.push(...eyes.added);
    bridge.push(...eyes.faces);
    for(const i of eyes.cut) removed.add(i);
  }
  const triangles=Array.from(indices).filter((_,i)=>!removed.has(i)).concat(bridge);
  // Omit old vertices that no longer belong to a triangle.
  const remap=new Int32Array(verts.length/3).fill(-1),output=[],colors=[];
  for(const v of triangles) remap[v]=0;
  for(let v=0;v<remap.length;v++) if(remap[v]===0){
    remap[v]=output.length/3;
    output.push(...verts.slice(v*3,v*3+3));
    colors.push(...(v<rimStart||v>=lipEnd?[1,1,1]:v<rimStart+perimeter.length?[.93,.78,.75]:[.82,.46,.42]));
  }
  if(eyes){
    points.eyeRims=eyes.holes.map(ring=>ring.map(i=>remap[i]));
    points.eyeSupports=eyes.holes.map(ring=>ring.map(i=>[remap[i+ring.length],remap[i+2*ring.length]]));
  }
  return {positions:Float32Array.from(output),colors:Float32Array.from(colors),indices:Uint32Array.from(triangles,v=>remap[v])};
}
