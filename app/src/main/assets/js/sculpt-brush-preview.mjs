import {applySculptBrushSample,beginSculptStroke,pressureValue} from './sculpt-core.mjs';
import {createCustomBrush} from './custom-sculpt-brush.mjs';
import {vertexNeighbors} from './weights.mjs';

const size=32,vertices=size*size,indices=[];
for(let y=0;y<size-1;y++)for(let x=0;x<size-1;x++){
 const v=y*size+x;
 indices.push(v,v+1,v+size,v+1,v+size+1,v+size);
}
const neighbors=vertexNeighbors(indices,vertices).map(row=>Array.from(row));

// A bounded, disposable relief tile, deliberately independent of the scene.
export function previewSculptBrush(settings,stamp,penPressure=.7){
 const {settings:brush,stamp:pixels}=createCustomBrush('Preview',settings,stamp);
 if(!Number.isFinite(penPressure)||penPressure<0||penPressure>1)
  throw Error('Trial pressure must be between 0 and 1.');
 const span=Math.max(1.2,brush.radius*1.9),positions=new Float32Array(vertices*3),normals=new Float32Array(vertices*3);
 const zAt=(u,v)=>span*(.035*Math.sin(7*u)*Math.cos(6*v)+.015*u);
 const normalAt=(u,v)=>{
  const dx=.245*Math.cos(7*u)*Math.cos(6*v)+.015,dy=-.21*Math.sin(7*u)*Math.sin(6*v);
  const length=Math.hypot(dx,dy,1);
  return [-dx/length,-dy/length,1/length];
 };
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const u=2*x/(size-1)-1,v=2*y/(size-1)-1,i=(y*size+x)*3;
  positions[i]=u*span;positions[i+1]=v*span;positions[i+2]=zAt(u,v);
  normals.set(normalAt(u,v),i);
 }
 const initial=positions.slice(),stroke=beginSculptStroke('preview'),pressure=pressureValue('pen',penPressure,brush.curve);
 const radius=brush.radius,steps=Math.min(14,Math.max(2,Math.ceil(1.2/brush.spacing)));
 const alpha=Uint8Array.from(pixels);
 for(let i=0;i<=steps;i++){
  const t=i/steps,px=(t-.5)*1.1*radius,py=(t-.5)*.44*radius;
  applySculptBrushSample({positions,stroke,center:[px,py,zAt(px/span,py/span)],
    normal:normalAt(px/span,py/span),radius,strength:brush.strength,pressure,falloff:brush.falloff,brush:brush.brush,
    alpha:brush.alpha,stamp:alpha,rotation:brush.rotation,vertexNormals:normals,neighbors,
    geometryRadius:span,grabDelta:[.13*radius,.06*radius,.03*radius]});
 }
 const height=new Float32Array(vertices),lateral=new Float32Array(vertices);
 let changed=0,peak=0;
 for(let i=0;i<vertices;i++){
  const k=i*3,z=height[i]=positions[k+2]-initial[k+2];
  const xy=lateral[i]=Math.hypot(positions[k]-initial[k],positions[k+1]-initial[k+1]);
  if(Math.abs(z)+xy>1e-7)changed++;
  peak=Math.max(peak,Math.hypot(z,xy));
 }
 return {size,height,lateral,changed,peak};
}
