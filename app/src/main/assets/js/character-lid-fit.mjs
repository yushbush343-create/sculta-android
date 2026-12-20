// Blink leaves X fixed, so projected signed area is linear in the Y deltas.
// Project only the two support rows onto the area constraints at full
// closure. Intermediate weights interpolate between the endpoint areas.
export function preserveLidArea(g,ring,rows,target){
  if(!g.index||!Array.isArray(rows)||rows.length!==ring.length||
    rows.some(row=>!Array.isArray(row)||row.length!==2))return;
  const p=g.attributes.position,free=new Set(rows.flat());
  if(free.size!==2*ring.length||ring.some(i=>free.has(i))||
    [...free].some(i=>!Number.isInteger(i)||i<0||i>=p.count))return;
  const constraints=[];
  for(let i=0;i<g.index.count;i+=3){
    const a=g.index.getX(i),b=g.index.getX(i+1),c=g.index.getX(i+2);
    if(!free.has(a)&&!free.has(b)&&!free.has(c))continue;
    const ids=[a,b,c],x=ids.map(v=>p.getX(v));
    const grad=[x[2]-x[1],x[0]-x[2],x[1]-x[0]];
    const area=grad[1]*(p.getY(b)-p.getY(a))+grad[2]*(p.getY(c)-p.getY(a));
    const norm=ids.reduce((n,v,k)=>n+(free.has(v)?grad[k]**2:0),0);
    constraints.push({ids,grad,area,norm});
  }
  if(constraints.length!==6*ring.length||constraints.some(c=>c.area<=0))return false;
  for(let pass=0;pass<16;pass++){
    let changed=false;
    for(const {ids,grad,area,norm} of constraints){
      const deficit=ids.reduce((d,v,k)=>d-grad[k]*target.getY(v),-.92*area);
      if(norm<=1e-15||deficit<area*1e-5)continue;
      ids.forEach((v,k)=>{
        if(free.has(v))target.setY(v,target.getY(v)+grad[k]*deficit/norm);
      });
      changed=true;
    }
    if(!changed)break;
  }
  return constraints.every(({ids,grad,area})=>
    ids.reduce((d,v,k)=>d+grad[k]*target.getY(v),area)>.01*area);
}

// Depth of the curve where the closed upper and lower rims meet. Follow the
// rest rim, averaged across both lids at each X, rather than one plane through
// the eye centre: the plane pulled the nasal canthus back about 10 mm and
// folded the skin into it. Rim vertices on the closing height belong to both
// lids. Returns undefined when a lid has no vertices so callers can fall back.
export function closingDepth(ring,x,y,z,line,tolerance){
  const upper=[],lower=[];
  for(const i of ring){
    const point=[x(i),z(i)];
    if(y(i)>line+tolerance)upper.push(point);
    else if(y(i)<line-tolerance)lower.push(point);
    else{upper.push(point);lower.push(point);}
  }
  if(upper.length<2||lower.length<2)return undefined;
  const at=(profile,u)=>{
    if(u<=profile[0][0])return profile[0][1];
    for(let k=1;k<profile.length;k++){
      if(u<=profile[k][0]){
        const t=(u-profile[k-1][0])/((profile[k][0]-profile[k-1][0])||1);
        return profile[k-1][1]+t*(profile[k][1]-profile[k-1][1]);
      }
    }
    return profile.at(-1)[1];
  };
  for(const profile of [upper,lower])profile.sort((a,b)=>a[0]-b[0]);
  return u=>(at(upper,u)+at(lower,u))/2;
}

export const blinkWeight=(x,y,z)=>Math.max(0,1-(x/.34)**2-(y/.29)**2-(z/.45)**2);
export const blinkOffset=(x,y,weight)=>(-.93*y+.93*x*x-.024)*weight;

// Use the animation solver on the candidate skin without building a rig or
// allocating render objects. Old projects can still use their saved shapes.
export function supportsBlink({positions:p,indices},marks){
  if(!marks.eyeRims)return false;
  const size=marks.fitScale;
  const position={count:p.length/3,getX:i=>p[3*i],getY:i=>p[3*i+1]};
  const g={attributes:{position},index:{count:indices.length,getX:i=>indices[i]}};
  const dy=new Float32Array(position.count);
  const target={getY:i=>dy[i],setY:(i,v)=>{dy[i]=v;}};
  return marks.eyeRims.every((ring,side)=>{
    const origin=side?marks.right:marks.left;
    for(let i=0;i<dy.length;i++){
      const x=(p[3*i]-origin[0])/size,y=(p[3*i+1]-origin[1])/size,z=(p[3*i+2]-origin[2])/size;
      const weight=blinkWeight(x,y,z);
      dy[i]=size*blinkOffset(x,y,weight);
    }
    for(const i of ring)dy[i]=origin[1]-.008*size-position.getY(i);
    return preserveLidArea(g,ring,marks.eyeSupports[side],target);
  });
}
