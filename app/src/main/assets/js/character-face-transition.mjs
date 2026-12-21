import {faceDepth} from './character-face-geometry.mjs';

// Restore two rows of the sampled cheek and brow between the original
// grid and movable rim. Keep the perimeter welded even at the nasal seam.
export function faceTransition(positions,indices,outer,inner,first,blinkY){
  const added=[],faces=[],n=outer.length;
  // Compute the intentional border relief once. Distribute it across the
  // new support rows instead of putting the full depth step on the last edge.
  // This is the cubic Hermite step with zero endpoint slopes, not global fairing.
  const relief=inner.map(({point:[x,y,z]})=>{
    const source=faceDepth(positions,indices,x,y);
    return Number.isFinite(source)?z-source:0;
  });
  let previous=outer;
  for(const t of [.65,.32,0]){
    const row=[],u=1-t,ease=u*u*(3-2*u);
    for(let k=0;k<n;k++){
      if(t===0){row.push(inner[k].id);continue;}
      const i=outer[k]*3;
      const [x,y,z]=inner[k].point.map((v,j)=>v+(positions[i+j]-v)*t);
      const surface=faceDepth(positions,indices,x,y);
      row.push(first+added.length/3);
      added.push(x,y,Number.isFinite(surface)?surface+relief[k]*ease:z);
    }
    for(let k=0;k<n;k++){
      const j=(k+1)%n;
      // At closure both rim endpoints lie on one horizontal line. The
      // lower lid must connect to a support vertex below that line, and
      // the upper lid to one above. Switch diagonals at the corners.
      const a=previous[k],b=previous[j],c=row[k],d=row[j];
      const dx=inner[j].point[0]-inner[k].point[0];
      let swap=t===0 && blinkY!==undefined && dx*(added[3*(b-first)+1]-blinkY)>=0 &&
          dx*(added[3*(a-first)+1]-blinkY)<0;
      if(t===0 && blinkY!==undefined){
        // Keep the diagonal whose smaller triangle stays larger once both
        // rims close onto the line, so neither lid ties to a support across it.
        const sa=added.slice(3*(a-first),3*(a-first)+2),sb=added.slice(3*(b-first),3*(b-first)+2);
        const rc=[inner[k].point[0],blinkY],rd=[inner[j].point[0],blinkY];
        const area=(p,q,r)=>((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]))/2;
        const keep=Math.min(area(sa,sb,rc),area(sb,rd,rc)),other=Math.min(area(sa,sb,rd),area(sa,rd,rc));
        if(Math.abs(other-keep)>1e-12)swap=other>keep;
      }
      if(swap) faces.push(a,b,d,a,d,c);
      else faces.push(a,b,c,b,d,c);
    }
    previous=row;
  }
  return {added,faces};
}

// Flip diagonals in front view so the transition has fewer thin triangles.
// Only an edge shared by two of these triangles can flip, so the perimeter,
// the inner rim and every vertex stay exactly where they are. A flip must keep
// both triangles facing front and must not duplicate an existing edge.
// `allow` can protect triangles a caller must keep as built.
export function relaxTransition(verts,faces,allow=()=>true){
  const tri=[];
  for(let i=0;i<faces.length;i+=3)tri.push([faces[i],faces[i+1],faces[i+2]]);
  const xy=v=>[verts[3*v],verts[3*v+1]];
  const area=(a,b,c)=>{const [ax,ay]=xy(a),[bx,by]=xy(b),[cx,cy]=xy(c);return (bx-ax)*(cy-ay)-(by-ay)*(cx-ax);};
  const angle=(o,a,b)=>{
    const [ox,oy]=xy(o),[ax,ay]=xy(a),[bx,by]=xy(b),ux=ax-ox,uy=ay-oy,vx=bx-ox,vy=by-oy;
    return Math.acos(Math.max(-1,Math.min(1,(ux*vx+uy*vy)/(Math.hypot(ux,uy)*Math.hypot(vx,vy)||1))));
  };
  if(tri.some(t=>area(...t)<=0))return faces;
  for(let pass=0;pass<1000;pass++){
    const directed=new Map(),edges=new Set();
    tri.forEach((t,i)=>t.forEach((a,k)=>{
      const b=t[(k+1)%3];
      directed.set(a+':'+b,i);
      edges.add(a<b?a+':'+b:b+':'+a);
    }));
    let flipped=false;
    for(const [key,i] of directed){
      const [a,b]=key.split(':').map(Number),j=directed.get(b+':'+a);
      if(j===undefined||a>b)continue;
      const c=tri[i].find(v=>v!==a&&v!==b),d=tri[j].find(v=>v!==a&&v!==b);
      if(edges.has(c<d?c+':'+d:d+':'+c)||!allow(tri[i])||!allow(tri[j]))continue;
      if(angle(c,a,b)+angle(d,a,b)<=Math.PI+1e-9)continue;
      // The new diagonal runs from d to c; both halves must still face front.
      if(area(a,d,c)<=0||area(d,b,c)<=0||!allow([a,d,c])||!allow([d,b,c]))continue;
      tri[i]=[a,d,c];tri[j]=[d,b,c];flipped=true;break;
    }
    if(!flipped)break;
  }
  return tri.flat();
}
