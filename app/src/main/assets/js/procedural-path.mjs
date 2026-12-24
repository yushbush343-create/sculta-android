// Getting round things, seen from above: obstacles are convex outlines [[x,z],…] (or boxes [x0,z0,x1,z1]), movers are
// circles with a place for every moment. A route is found over the outlines' corners, then followed while keeping clear.
const TAU=2*Math.PI,SIDES=8;

// The convex outline of some points.
export function footprint(points){
  const sorted=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1]),cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const half=list=>{const out=[];for(const p of list){while(out.length>1&&cross(out.at(-2),out.at(-1),p)<=1e-12) out.pop();out.push(p);}out.pop();return out;};
  return [...half(sorted),...half(sorted.reverse())];
}
const polygon=o=>Array.isArray(o[0])?o:[[o[0],o[1]],[o[2],o[1]],[o[2],o[3]],[o[0],o[3]]];
// The outline grown by r on every side.
const grow=(poly,r)=>footprint(poly.flatMap(([x,z])=>Array.from({length:SIDES},(_,k)=>{const a=(k+.5)*TAU/SIDES,d=r/Math.cos(Math.PI/SIDES);return [x+d*Math.cos(a),z+d*Math.sin(a)];})));

// Where the line from a towards b is inside the outline, as fractions of the way; null when it only misses or grazes.
function inside(poly,[ax,az],[bx,bz]){
  let enter=0,leave=1;
  for(let i=0;i<poly.length;i++){
    const [px,pz]=poly[i],[qx,qz]=poly[(i+1)%poly.length],nx=qz-pz,nz=px-qx; // outward for a footprint's order
    const from=nx*(ax-px)+nz*(az-pz),way=nx*(bx-ax)+nz*(bz-az);
    if(Math.abs(way)<1e-12){if(from>=-1e-9) return null;continue;}
    const at=-from/way;if(way<0) enter=Math.max(enter,at);else leave=Math.min(leave,at);
    if(leave-enter<=1e-9) return null;
  }
  return [enter,leave];
}
const contains=(poly,p)=>inside(poly,p,[p[0]+1e-6,p[1]])!==null;
const blocked=(polys,a,b)=>polys.some(p=>inside(p,a,b));
const distance=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);

// The shortest way from one place to another that enters no outline, or null when there is none.
export function route(obstacles,from,to){
  const polys=obstacles.map(polygon);
  if(!blocked(polys,from,to)) return [from,to];
  // Corners just outside their outline, unless another outline covers them.
  const corners=polys.flatMap(poly=>grow(poly,.01)).filter(c=>!polys.some(p=>contains(p,c)));
  const nodes=[from,to,...corners],best=nodes.map(()=>Infinity),before=[],open=new Set(nodes.keys());best[0]=0;
  while(open.size){
    let at=-1;for(const i of open) if(at<0||best[i]<best[at]) at=i;
    if(!Number.isFinite(best[at])) return null;
    open.delete(at);if(at===1) break;
    for(const i of open){const d=best[at]+distance(nodes[at],nodes[i]);if(d<best[i]&&!blocked(polys,nodes[at],nodes[i])){best[i]=d;before[i]=at;}}
  }
  const way=[];for(let i=1;i!==undefined;i=before[i]) way.unshift(nodes[i]);
  return way;
}

// How far a straight walk goes, up to `far`, before it enters an outline.
function clearAhead(polys,x,z,heading,far){
  const to=[x+far*Math.sin(heading),z+far*Math.cos(heading)];
  return polys.reduce((n,p)=>{const hit=inside(p,[x,z],to);return hit?Math.min(n,far*hit[0]):n;},far);
}
const placeOf=(mover,t)=>{const f=Math.min(mover.path.length-1,Math.max(0,t/mover.step)),i=Math.floor(f),a=mover.path[i],b=mover.path[i+1]??a;return [a[0]+(b[0]-a[0])*(f-i),a[1]+(b[1]-a[1])*(f-i)];};
// The room left between the walker (half-width `wide`) and the movers, over a path (t)=>{x,z}; negative is an overlap.
export function closest(movers,at,duration,{wide,centre}){
  let least=Infinity;
  for(let t=0;t<=duration;t+=1/30){const b=at(t),here=[centre[0]+b.x,centre[1]+b.z];for(const m of movers) least=Math.min(least,distance(here,placeOf(m,t))-wide-m.radius);}
  return least;
}

// The places the asked way goes through: where it ends, far along its last straight, and points along its turns.
function anchors(free){
  const out=[];let since=0,last=free[0];
  for(const p of free){since+=Math.hypot(p.x-last.x,p.z-last.z);last=p;if(p.seg.turn&&since>.5){out.push([p.x,p.z]);since=0;}}
  const end=free.at(-1);out.push(end.seg.turn?[end.x,end.z]:[end.x+200*Math.sin(end.yaw),end.z+200*Math.cos(end.yaw)]);
  return out;
}

// How to steer a walk so that it keeps clear. `free` is the path as asked, a sample every `dt`. Returns null when
// nothing is in its way, so that the walk stays exactly as asked. Positions are relative to the body's `centre`.
export function steering(obstacles,movers,free,dt,{wide,centre}){
  const local=([x,z])=>[x-centre[0],z-centre[1]],margin=.25*wide,berth=.5*wide;
  // A mover that stays where it is, is an obstacle.
  const still=movers.filter(m=>m.path.every(p=>distance(p,m.path[0])<.05)),walking=movers.filter(m=>!still.includes(m));
  const outlines=[...obstacles.map(polygon),...still.map(m=>grow([m.path[0]],m.radius+margin))].map(o=>footprint(o.map(local)));
  // What the character already stands in is what it stands on, not something to walk round.
  const solid=outlines.filter(o=>!contains(grow(o,wide),[0,0])),guard=solid.map(o=>grow(o,wide)),wider=solid.map(o=>grow(o,wide+margin));
  const near=(x,z,t,extra)=>walking.some(m=>distance([x,z],local(placeOf(m,t)))<wide+m.radius+extra);
  const crosses=free.some((p,i)=>(i&&blocked(guard,[free[i-1].x,free[i-1].z],[p.x,p.z]))||near(p.x,p.z,i*dt,margin));
  if(!crosses) return null;

  let line=null;
  if(blocked(guard,[0,0],[0,0])||free.some((p,i)=>i&&blocked(guard,[free[i-1].x,free[i-1].z],[p.x,p.z]))){
    line=[[0,0]];
    for(const to of anchors(free)){
      if(wider.some(o=>contains(o,to))) continue;
      const way=route(wider,line.at(-1),to);if(way) line.push(...way.slice(1));
    }
    if(line.length<2) line=null; // shut in: steer as near the asked way as there is room for, and stop
  }
  let piece=0,side=1;
  // The point `ahead` of the walker along the route.
  const aim=(x,z,ahead)=>{
    for(;;piece++){
      const [a,b]=[line[piece],line[piece+1]],length=distance(a,b),dx=(b[0]-a[0])/length,dz=(b[1]-a[1])/length,along=Math.max(0,(x-a[0])*dx+(z-a[1])*dz);
      if(piece+2<line.length&&(along>length-.05||along+ahead>length&&!blocked(guard,[x,z],line[piece+2]))) continue;
      let left=along+ahead,i=piece;
      while(i+2<line.length&&left>distance(line[i],line[i+1])){left-=distance(line[i],line[i+1]);i++;}
      const p=line[i],q=line[i+1],u=left/distance(p,q),target=[p[0]+(q[0]-p[0])*u,p[1]+(q[1]-p[1])*u];
      // Never cuts a corner: what cannot be seen is reached by way of the corner before it.
      return blocked(guard,[x,z],target)?b:target;
    }
  };
  // {heading to take (null: stand), far: how far that way must be clear}.
  return ({x,z,t,v,speed,asked,accel})=>{
    const far=line?Math.min(1,Math.max(.4,.8*v)):Math.max(1,1.3*v);
    let want=asked;
    if(line&&speed>0){const to=aim(x,z,far);want=Math.atan2(to[0]-x,to[1]-z);}
    const pace=Math.max(v,Math.min(speed,.8));
    const clearWay=h=>{
      if(clearAhead(guard,x,z,h,far)<far) return false;
      for(let s=.2;s<=2;s+=.2) if(near(x+pace*s*Math.sin(h),z+pace*s*Math.cos(h),t+s,berth)) return false;
      return true;
    };
    let open=clearWay(want)?want:null;
    for(let k=1;k<=24&&open===null;k++) for(const s of [side,-side]){const h=want+s*k*Math.PI/24;if(clearWay(h)){open=h;side=s;break;}}
    return {want,heading:open,room:clearAhead(guard,x,z,open??want,far)};
  };
}
