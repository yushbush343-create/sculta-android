// Supports keep X, so projected signed area is linear in their Y deltas
// (rim vertices may slide along the seam: `target.getX`). Project only the
// two support rows onto the area constraints at full closure. Intermediate
// weights interpolate between the endpoint areas.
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
    const ids=[a,b,c],x=ids.map(v=>p.getX(v)),closed=ids.map((v,k)=>x[k]+(target.getX?.(v)??0));
    const signed=x=>[x[2]-x[1],x[0]-x[2],x[1]-x[0]],rest=signed(x),grad=signed(closed);
    const area=rest[1]*(p.getY(b)-p.getY(a))+rest[2]*(p.getY(c)-p.getY(a));
    const base=grad[1]*(p.getY(b)-p.getY(a))+grad[2]*(p.getY(c)-p.getY(a));
    const norm=ids.reduce((n,v,k)=>n+(free.has(v)?grad[k]**2:0),0);
    constraints.push({ids,grad,area,base,norm});
  }
  if(constraints.length!==6*ring.length||constraints.some(c=>c.area<=0))return false;
  for(let pass=0;pass<16;pass++){
    let changed=false;
    for(const {ids,grad,area,base,norm} of constraints){
      const deficit=ids.reduce((d,v,k)=>d-grad[k]*target.getY(v),.08*area-base);
      if(norm<=1e-15||deficit<area*1e-5)continue;
      ids.forEach((v,k)=>{
        if(free.has(v))target.setY(v,target.getY(v)+grad[k]*deficit/norm);
      });
      changed=true;
    }
    if(!changed)break;
  }
  return constraints.every(({ids,grad,area,base})=>
    ids.reduce((d,v,k)=>d+grad[k]*target.getY(v),base)>.01*area);
}

// Closed position along the seam for each rim vertex, as [from, to, t]:
// X (and the seam depth) at from + t*(to - from). Rim X differs between the
// lids, and each lid's straight edges would cut the other's corners, leaving
// a slit at closure. The seam's nodes are the two X-extreme corners and the
// lid with fewer rim vertices, each paired with the other lid's nearest
// vertex (monotone, least total X travel). Unpaired vertices are spaced along
// the straight edges between nodes, so both lids close onto one polyline.
export function seamClosure(ring,x){
  const n=ring.length,xs=ring.map(x),lo=xs.indexOf(Math.min(...xs)),hi=xs.indexOf(Math.max(...xs));
  const arc=(from,to)=>{const out=[];for(let k=(from+1)%n;k!==to;k=(k+1)%n)out.push(k);return out.sort((a,b)=>xs[a]-xs[b]);};
  const one=arc(lo,hi),two=arc(hi,lo),[coarse,dense]=one.length<=two.length?[one,two]:[two,one];
  const C=coarse.length,D=dense.length,cost=(i,j)=>Math.abs(xs[dense[j]]-xs[coarse[i]]);
  const f=Array.from({length:C+1},(_,i)=>new Float64Array(D+1).fill(i?Infinity:0));
  for(let i=1;i<=C;i++)for(let j=i;j<=D;j++)f[i][j]=Math.min(f[i][j-1],f[i-1][j-1]+cost(i-1,j-1));
  const match=new Int32Array(D).fill(-1);
  for(let i=C,j=D;i>0;j--)if(f[i][j]!==f[i][j-1]){match[j-1]=i-1;i--;}
  // A node sits a quarter of the way from the sparser lid's vertex to its
  // partner (measured over 48 closures: on the sparser vertex, a corner face
  // kept 13% of its area; halfway, the worst lid fold rose from 60 to 65 deg).
  const pair=new Array(C);match.forEach((i,j)=>{if(i>=0)pair[i]=dense[j];});
  const nodes=[xs[lo],...coarse.map((k,i)=>xs[k]+.25*(xs[pair[i]]-xs[k])),xs[hi]],out=xs.map(v=>[v,v,0]);
  coarse.forEach((k,i)=>{out[k]=[nodes[i+1],nodes[i+1],0];});
  for(let j=0;j<D;){
    if(match[j]>=0){out[dense[j]]=[nodes[match[j]+1],nodes[match[j]+1],0];j++;continue;}
    let end=j;while(end<D&&match[end]<0)end++;
    const left=j?match[j-1]+1:0,right=end<D?match[end]+1:C+1;
    for(let q=j;q<end;q++)out[dense[q]]=[nodes[left],nodes[right],(q-j+1)/(end-j+1)];
    j=end;
  }
  return out;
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
    const dx=new Map(seamClosure(ring,i=>p[3*i]).map(([from,to,t],k)=>[ring[k],from+t*(to-from)-p[3*ring[k]]]));
    return preserveLidArea(g,ring,marks.eyeSupports[side],{...target,getX:i=>dx.get(i)??0});
  });
}
