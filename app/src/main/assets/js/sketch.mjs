import {Shape,ExtrudeGeometry,Mesh,MeshStandardMaterial} from '../vendor/three/build/three.module.js';

export const example={points:[[0,0],[2,0],[2,1],[0,1]],depth:.5,rules:[
 ['x',0,0],['y',0,0],['horizontal',0,1],['vertical',1,2],['horizontal',2,3],['vertical',3,0],
 ['distance',0,1,3],['distance',1,2,2]
]};
const finite=x=>Number.isFinite(x)&&Math.abs(x)<=10000;
export function solve({points,rules,depth}){
  if(!Array.isArray(points)||points.length<3||points.length>128||
    !points.every(p=>Array.isArray(p)&&p.length===2&&p.every(finite))||
    !Array.isArray(rules)||rules.length>256||!finite(depth)||depth<=0) throw Error('Use 3–128 XY points, positive depth and at most 256 rules.');
  const out=points.map(p=>p.slice());
  const id=i=>Number.isInteger(i)&&i>=0&&i<out.length;
  for(const r of rules){
    if(!Array.isArray(r)) throw Error('Each rule must be an array.');
    const [op,i,j,d]=r;
    if(!id(i)||!(['x','y'].includes(op)?finite(j)&&r.length===3:
      id(j)&&i!==j&&(op==='distance'?finite(d)&&d>0&&r.length===4:['horizontal','vertical'].includes(op)&&r.length===3)))
      throw Error('Invalid rule '+r.join(' '));
  }
  // Project onto each constraint in order. Never extrude a nonconverged result.
  for(let pass=0;pass<1024;pass++){
    let error=0;
    for(const [op,i,j,d] of rules){
      const a=out[i],b=out[j];
      if(op==='x'||op==='y'){
        const k=op==='x'?0:1;
        error=Math.max(error,Math.abs(a[k]-j));a[k]=j;
      }else if(op==='distance'){
        const x=b[0]-a[0],y=b[1]-a[1],len=Math.hypot(x,y);
        if(!len) throw Error('Separate coincident distance endpoints.');
        const f=(len-d)/(2*len);
        a[0]+=x*f;a[1]+=y*f;b[0]-=x*f;b[1]-=y*f;
        error=Math.max(error,Math.abs(len-d));
      }else{
        const k=op==='horizontal'?1:0;
        error=Math.max(error,Math.abs(a[k]-b[k]));a[k]=b[k]=(a[k]+b[k])/2;
      }
    }
    if(error<1e-8) return out;
  }
  throw Error('Conflicting constraints or no convergence. Check dimensions.');
}
export function solid(spec){
  const points=solve(spec),shape=new Shape();
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  let area=0;
  points.forEach((a,i)=>{
    const b=points[(i+1)%points.length];
    if(Math.hypot(a[0]-b[0],a[1]-b[1])<1e-6) throw Error('Zero length sketch edge.');
    area+=cross([0,0],a,b);
    for(let j=i+2;j<points.length;j++){
      const c=points[j],d=points[(j+1)%points.length];
      if(a===d||[0,1].some(k=>Math.max(a[k],b[k])<Math.min(c[k],d[k])||Math.max(c[k],d[k])<Math.min(a[k],b[k]))) continue;
      if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0) throw Error('Sketch edges intersect.');
    }
    if(i) shape.lineTo(...a);else shape.moveTo(...a);
  });
  if(Math.abs(area)<1e-8) throw Error('Sketch has no area.');
  shape.closePath();
  const mesh=new Mesh(new ExtrudeGeometry(shape,{depth:spec.depth,bevelEnabled:false}),new MeshStandardMaterial({color:0x78c4bb}));
  mesh.userData.scultaSketch={points,rules:spec.rules,depth:spec.depth};
  mesh.name='Sketch_'+mesh.uuid.slice(0,8);
  return mesh;
}
