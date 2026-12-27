// Drawn strokes and ready shapes. Returns plain arrays: {positions,normals,uv,indices}.
import {CatmullRomCurve3,IcosahedronGeometry,Path,Shape,Vector2,Vector3} from '../vendor/three/build/three.core.js';
import {noiseAt} from './deform-modifiers.mjs';
import {MAKE_LIMITS,check,corners,extrude,floor,random,within} from './make-core.mjs';

export const DRAW_MODES=['pipe','body','solid'];
export const SHAPE_KINDS=['gear','star','heart','ring','spring','knot','rock','gem','stairs','terrain','rope','chain','fence','bricks','grass'];
const SCENE={terrain,rope,chain,fence,bricks,grass};
export const DRAW_LIMITS={strokes:40,points:400};

/** A round tube with capped ends. `radii` holds one radius for each point. */
export function tube(points,radii,closed,sides=12) {
  const n=points.length,at=i=>points[(i+n)%n],up=new Vector3(),out={positions:[],normals:[],uv:[],indices:[]};
  const way=points.map((p,i)=>(closed||i<n-1?at(i+1):p).clone().sub(closed||i>0?at(i-1):p).normalize());
  up.set(1,0,0); if(Math.abs(way[0].x)>.8) up.set(0,1,0);
  const ups=way.map((t,i)=>{ // carry the same "up" along the curve, so the tube does not twist
    if(i) up.applyAxisAngle(new Vector3().crossVectors(way[i-1],t).normalize(),way[i-1].angleTo(t));
    return up.addScaledVector(t,-up.dot(t)).normalize().clone();
  });
  if(closed) { // spread the leftover turn over the loop
    const end=up.clone().applyAxisAngle(new Vector3().crossVectors(way[n-1],way[0]).normalize(),way[n-1].angleTo(way[0]));
    const turn=Math.atan2(new Vector3().crossVectors(end,ups[0]).dot(way[0]),end.dot(ups[0]));
    ups.forEach((u,i)=>u.applyAxisAngle(way[i],turn*i/n));
  }
  const rings=closed?n+1:n,offset=(i,s)=>{
    const a=(s%sides)/sides*2*Math.PI;
    return ups[i%n].clone().multiplyScalar(Math.cos(a)).addScaledVector(new Vector3().crossVectors(way[i%n],ups[i%n]),Math.sin(a));
  };
  const put=(p,normal,u,v)=>{ out.positions.push(p.x,p.y,p.z); out.normals.push(normal.x,normal.y,normal.z); out.uv.push(u,v); return out.positions.length/3-1; };
  for(let i=0;i<rings;i++) for(let s=0;s<=sides;s++) { const d=offset(i,s); put(at(i).clone().addScaledVector(d,radii[i%n]),d,s/sides,i/(rings-1)); }
  for(let i=0;i<rings-1;i++) for(let s=0;s<sides;s++) { const a=i*(sides+1)+s,b=a+sides+1; out.indices.push(a,a+1,b,a+1,b+1,b); }
  if(!closed) for(const [i,sign] of [[0,-1],[n-1,1]]) {
    const normal=way[i].clone().multiplyScalar(sign),middle=put(points[i],normal,.5,.5),ring=[];
    for(let s=0;s<sides;s++) { const d=offset(i,s); ring.push(put(points[i].clone().addScaledVector(d,radii[i]),normal,.5+.5*Math.cos(s/sides*6.283),.5+.5*Math.sin(s/sides*6.283))); }
    ring.forEach((a,s)=>{ const b=ring[(s+1)%sides]; out.indices.push(middle,...(sign>0?[a,b]:[b,a])); });
  }
  return out;
}
function join(parts) {
  const out={positions:[],normals:[],uv:[],indices:[]};
  for(const p of parts) { const base=out.positions.length/3; for(const k of ['positions','normals','uv']) for(const x of p[k]) out[k].push(x); for(const i of p.indices) out.indices.push(i+base); }
  return out;
}

/** Sticks and balls melted into one closed skin (surface nets over a distance field). */
function body(strokes,blend,detail) {
  const low=[Infinity,Infinity,Infinity],high=low.map(()=>-Infinity);
  for(const s of strokes) for(const q of s) for(let k=0;k<3;k++) { low[k]=Math.min(low[k],q[k]-q[3]); high[k]=Math.max(high[k],q[k]+q[3]); }
  const cell=Math.max(...low.map((v,k)=>high[k]-v))/detail; blend*=2;
  const thin=Math.min(...strokes.flat().map(q=>q[3])); check(thin>=.75*cell,'Some parts are too thin for this detail. Make them thicker or raise the detail.');
  const start=low.map(v=>v-blend/2-2.03*cell),count=low.map((v,k)=>Math.ceil((high[k]-v+blend)/cell)+5),[nx,ny,nz]=count;
  const field=(x,y,z)=>{
    let total=Infinity;
    for(const s of strokes) {
      let near=Infinity;
      for(let i=0;i<Math.max(1,s.length-1);i++) {
        const a=s[i],b=s[i+1]??a,ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],l=ux*ux+uy*uy+uz*uz;
        const t=l?Math.min(1,Math.max(0,((x-a[0])*ux+(y-a[1])*uy+(z-a[2])*uz)/l)):0;
        near=Math.min(near,Math.hypot(x-a[0]-t*ux,y-a[1]-t*uy,z-a[2]-t*uz)-a[3]-t*(b[3]-a[3]));
      }
      const h=blend?Math.max(0,blend-Math.abs(total-near))/blend:0;
      total=Math.min(total,near)-(Number.isFinite(h)?h*h*blend/4:0);
    }
    return total;
  };
  const grid=new Float32Array(nx*ny*nz),id=(i,j,k)=>i+nx*(j+ny*k),cells=new Int32Array(grid.length).fill(-1),positions=[],normals=[],uv=[],indices=[];
  for(let k=0;k<nz;k++) for(let j=0;j<ny;j++) for(let i=0;i<nx;i++) grid[id(i,j,k)]=field(start[0]+i*cell,start[1]+j*cell,start[2]+k*cell);
  const slope=q=>{ const e=cell*.05,g=[0,1,2].map(k=>{ const a=[...q],b=[...q]; a[k]+=e; b[k]-=e; return field(...a)-field(...b); }),l=Math.hypot(...g)||1; return g.map(v=>v/l); };
  for(let k=0;k<nz-1;k++) for(let j=0;j<ny-1;j++) for(let i=0;i<nx-1;i++) {
    const q=[0,0,0];let cuts=0;
    for(let c=0;c<8;c++) for(let axis=0;axis<3;axis++) if(!(c>>axis&1)) {
      const o=[c&1,c>>1&1,c>>2],a=grid[id(i+o[0],j+o[1],k+o[2])],e=[...o]; e[axis]=1;
      const b=grid[id(i+e[0],j+e[1],k+e[2])]; if(a<0===b<0) continue;
      for(let m=0;m<3;m++) q[m]+=o[m]+(m===axis?a/(a-b):0); cuts++;
    }
    if(!cuts) continue;
    const at=[i,j,k].map((v,m)=>start[m]+(v+q[m]/cuts)*cell),n=slope(at),d=Math.max(-cell/2,Math.min(cell/2,field(...at)));
    cells[id(i,j,k)]=positions.length/3; positions.push(...at.map((v,m)=>v-d*n[m])); normals.push(...n);
    uv.push((at[0]-low[0])/(high[0]-low[0]),(at[1]-low[1])/(high[1]-low[1]));
  }
  const step=[1,nx,nx*ny];
  for(let k=1;k<nz-1;k++) for(let j=1;j<ny-1;j++) for(let i=1;i<nx-1;i++) for(let axis=0;axis<3;axis++) {
    const here=id(i,j,k),inside=grid[here]<0; if(inside===grid[here+step[axis]]<0) continue;
    const u=step[(axis+1)%3],v=step[(axis+2)%3],[a,b,c,d]=[here-u-v,here-v,here,here-u].map(x=>cells[x]);
    indices.push(...(inside?[a,b,c,a,c,d]:[a,c,b,a,d,c]));
  }
  return {positions,normals,uv,indices};
}

function crosses(ring) {
  const side=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x),n=ring.length;
  for(let i=0;i<n;i++) for(let j=i+2;j<n;j++) {
    if(i===0&&j===n-1) continue;
    const a=ring[i],b=ring[i+1],c=ring[j],d=ring[(j+1)%n];
    if(side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0) return true;
    if([[a,b,c],[a,b,d],[c,d,a],[c,d,b]].some(([p,q,r])=>side(p,q,r)===0&&(r.x-p.x)*(r.x-q.x)+(r.y-p.y)*(r.y-q.y)<=0)) return true; // touches
  }
  return false;
}
function plate(rings,thickness,size) {
  const [outer,...holes]=rings.map(r=>new Shape(corners(r.map(([x,y])=>new Vector2(x,y)))));
  outer.holes=holes.map(h=>new Path(h.getPoints()));
  return extrude([outer],{depth:thickness,bevel:0,size});
}

/** strokes: lists of [x,y,z,radius]; z and radius are optional. Pipes and solids follow the stroke, bodies melt strokes together. */
export function drawMesh({mode='pipe',strokes,radius,depth,closed=false,blend=.5,detail=48,stay=false}) {
  check(DRAW_MODES.includes(mode),'Choose '+DRAW_MODES.join(', ')+'.');
  check(Array.isArray(strokes)&&strokes.length,'Draw something first.');
  check(strokes.length<=DRAW_LIMITS.strokes&&strokes.every(Array.isArray)&&strokes.flat().length<=DRAW_LIMITS.points,`Use up to ${DRAW_LIMITS.strokes} strokes and ${DRAW_LIMITS.points} points.`);
  check(strokes.flat().every(p=>Array.isArray(p)&&p.length>1&&p.length<5&&p.every(Number.isFinite)),'Every point needs 2 to 4 numbers: x, y, z, radius.');
  const flat=strokes.flat(),size=Math.max(...[0,1,2].map(k=>Math.max(...flat.map(p=>p[k]??0))-Math.min(...flat.map(p=>p[k]??0))),...flat.map(p=>2*(p[3]??radius??0)));
  check(size>0&&size<=1e5,'Draw something bigger.');
  radius=within(radius??size*.04,size*.001,size,'Thickness'); blend=within(blend,0,3,'Melt'); detail=Math.round(within(detail,16,96,'Detail'));
  strokes=strokes.map(s=>s.map(p=>[p[0],p[1],p[2]??0,p[3]??radius]).filter((p,i,all)=>!i||Math.hypot(p[0]-all[i-1][0],p[1]-all[i-1][1],p[2]-all[i-1][2])>size*1e-4));
  check(strokes.flat().every(p=>p[3]>0),'The radius must be more than zero.');
  let mesh;
  if(mode==='body') mesh=body(strokes.filter(s=>s.length),blend*radius,detail);
  else if(mode==='solid') mesh=join(strokes.map(s=>{
    const ring=s.length>2&&corners(s.map(p=>new Vector2(p[0],p[1])));
    check(ring&&ring.length>2,'A solid needs an outline with at least 3 corners.'); check(!crosses(ring),'The outline crosses itself. Draw one simple loop.');
    return plate([ring.map(p=>[p.x,p.y])],within(depth??size*.2,size*.001,size*10,'Depth'),size);
  }));
  else mesh=join(strokes.map(s=>{
    check(s.length>1,'A pipe needs a line, not a dot.');
    const loop=closed&&s.length>2;
    if(loop&&Math.hypot(...[0,1,2].map(k=>s[0][k]-s.at(-1)[k]))<size*.02) s.pop();
    if(s.length===2) return tube(s.map(p=>new Vector3(...p)),s.map(p=>p[3]),false);
    const path=new CatmullRomCurve3(s.map(p=>new Vector3(...p)),loop,'centripetal'),n=Math.min(200,s.length*8),steps=Array.from({length:loop?n:n+1},(_,i)=>i/n);
    return tube(steps.map(t=>path.getPoint(t)),steps.map(t=>{ const x=t*(loop?s.length:s.length-1),i=Math.min(Math.floor(x),s.length-1),b=s[(i+1)%s.length]; return s[i][3]+(b[3]-s[i][3])*(x-i); }),loop);
  }));
  check(mesh.indices.length/3<=MAKE_LIMITS.triangles,'That is too detailed. Lower the detail or draw less.');
  if(!stay) floor(mesh.positions);
  return mesh;
}

// Flat-shaded triangles from a list of corners.
function facets(points) {
  const out={positions:[],normals:[],uv:[],indices:[]};
  for(let i=0;i<points.length;i+=3) {
    const [a,b,c]=points.slice(i,i+3).map(p=>new Vector3(...p)),n=b.clone().sub(a).cross(c.clone().sub(a)).normalize(),[u,v]=Math.abs(n.y)>.7?['x','z']:Math.abs(n.x)>.7?['z','y']:['x','y'];
    for(const p of [a,b,c]) { out.indices.push(out.positions.length/3); out.positions.push(p.x,p.y,p.z); out.normals.push(n.x,n.y,n.z); out.uv.push(p[u],p[v]); }
  }
  return out;
}
const quad=(a,b,c,d)=>[a,b,c,a,c,d];
/** A box from its low to its high corner. `tip` adds a point on top. */
function block([x,y,z],[X,Y,Z],tip=0) {
  const a=[x,y,z],b=[X,y,z],c=[X,y,Z],d=[x,y,Z],e=[x,Y,z],f=[X,Y,z],g=[X,Y,Z],h=[x,Y,Z],top=[(x+X)/2,Y+tip,(z+Z)/2];
  return [...quad(a,b,c,d),...quad(d,c,g,h),...quad(b,a,e,f),...quad(c,b,f,g),...quad(a,d,h,e),...(tip?[h,g,top,g,f,top,f,e,top,e,h,top]:quad(h,g,f,e))];
}
function terrain(hills,thickness,next,seed) {
  const n=64,at=[],high=(x,z)=>{ let sum=0,part=.5; for(let o=0,f=hills/2;f<=n/5;o++,f*=2,part/=2) sum+=part*noiseAt(x*f+9.5,0.5+o,z*f+9.5,seed+o); return .1+Math.max(0,.5+sum)**1.5*thickness*4.8/Math.max(4,hills); };
  for(let j=0;j<=n;j++) for(let i=0;i<=n;i++) at.push([i/n,high(i/n,j/n),j/n]);
  const id=(i,j)=>j*(n+1)+i,g={positions:at.flat(),normals:[],uv:at.flatMap(p=>[p[0],1-p[2]]),indices:[]},e=1/n;
  for(const [x,,z] of at) g.normals.push(...new Vector3(high(x-e,z)-high(x+e,z),2*e,high(x,z-e)-high(x,z+e)).normalize().toArray());
  const sides=[],down=p=>[p[0],0,p[2]],wall=(a,b)=>sides.push(...quad(down(a),down(b),b,a));
  for(let i=0;i<n;i++) {
    for(let j=0;j<n;j++) g.indices.push(id(i,j),id(i,j+1),id(i+1,j),id(i+1,j),id(i,j+1),id(i+1,j+1));
    wall(at[id(i,n)],at[id(i+1,n)]); wall(at[id(i+1,0)],at[id(i,0)]); wall(at[id(n,i+1)],at[id(n,i)]); wall(at[id(0,i)],at[id(0,i+1)]);
    // The floor is a fan, so its edges meet the walls point for point.
    for(const [a,b] of [[id(i+1,n),id(i,n)],[id(i,0),id(i+1,0)],[id(n,i),id(n,i+1)],[id(0,i+1),id(0,i)]]) sides.push([.5,0,.5],down(at[a]),down(at[b]));
  }
  return join([g,facets(sides)]);
}
function rope(turns,thickness) {
  const r=.08+.16*thickness,n=turns*16;
  return join([0,1,2].map(k=>{
    const points=Array.from({length:n+1},(_,i)=>{ const a=(i/16+k/3)*2*Math.PI; return new Vector3(1.12*r*Math.cos(a),i/16*1.2,1.12*r*Math.sin(a)); });
    return tube(points,points.map(()=>r),false,10);
  }));
}
function chain(links,thickness) {
  const r=.05+.12*thickness;
  return join(Array.from({length:links},(_,k)=>{
    const points=Array.from({length:32},(_,i)=>{ const a=i/32*2*Math.PI,x=.35*Math.cos(a),y=.35*Math.sin(a)+(Math.sin(a+1e-9)>0?.5:-.5)+k*(1.7-2*r); return k%2?new Vector3(0,y,-x):new Vector3(x,y,0); });
    return tube(points,points.map(()=>r),true,10);
  }));
}
function fence(pickets,thickness) {
  const w=.1+.2*thickness,step=.4,long=(pickets-1)*step+w,parts=[];
  for(let i=0;i<pickets;i++) parts.push(...block([i*step,0,0],[i*step+w,1,.05],.12));
  for(const y of [.25,.7]) parts.push(...block([-.05,y,-.06],[long+.05,y+.1,-.001]));
  return facets(parts);
}
function bricks(rows,thickness,next) {
  const wide=1,high=.35,deep=.25+.4*thickness,gap=.06,cols=Math.max(2,Math.ceil(rows*.6)),parts=[...block([gap,gap,gap],[cols*wide-gap,rows*high-gap,deep-gap])];
  for(let j=0;j<rows;j++) for(let x=j%2?-.5:0;x<cols;x++) {
    const a=Math.max(0,x),b=Math.min(cols,x+1),out=.02*next();
    parts.push(...block([a*wide+gap/2,j*high+gap/2,-out],[b*wide-gap/2,(j+1)*high-gap/2,deep+out]));
  }
  return facets(parts);
}
function grass(tufts,thickness,next) {
  const parts=[],side=Math.sqrt(tufts)*.22;
  for(let t=0;t<tufts;t++) {
    const x=next()*side,z=next()*side;
    for(let k=0;k<6;k++) {
      const a=next()*2*Math.PI,lean=.1+.35*next(),tall=.35+.45*next(),w=(.012+.03*thickness)*(.7+.6*next()),X=x+.05*(next()-.5),Z=z+.05*(next()-.5);
      const at=(u,s)=>[X+Math.cos(a)*lean*u*u-Math.sin(a)*s*w*(1-u*u),tall*u*(1-.2*u),Z+Math.sin(a)*lean*u*u+Math.cos(a)*s*w*(1-u*u)];
      for(let i=0;i<3;i++) {
        const u=i/3,U=(i+1)/3,strip=i<2?quad(at(u,-1),at(u,1),at(U,1),at(U,-1)):[at(u,-1),at(u,1),at(1,0)];
        parts.push(...strip); for(let q=0;q<strip.length;q+=3) parts.push(strip[q],strip[q+2],strip[q+1]); // both sides
      }
    }
  }
  return facets(parts);
}

/** `count` is teeth, points, turns, loops, sides or steps, and `thickness` runs from thin to thick. */
export function shapeMesh({kind='gear',count,thickness=.5,seed=1,size=1}={}) {
  check(SHAPE_KINDS.includes(kind),'Choose '+SHAPE_KINDS.join(', ')+'.');
  const [usual,low,high]={gear:[12,5,60],star:[5,3,40],heart:[24,8,80],ring:[48,3,128],spring:[6,1,30],knot:[3,3,9],rock:[14,6,40],gem:[8,3,32],stairs:[8,1,60],terrain:[4,1,12],rope:[6,1,30],chain:[8,1,40],fence:[8,2,60],bricks:[8,1,30],grass:[40,1,128]}[kind];
  count=Math.round(within(count??usual,low,high,'Count')); thickness=within(thickness,.05,1,'Thickness'); size=within(size,1e-6,1e5,'Size'); seed=within(seed,0,999999,'Seed');
  const circle=(n,r,turn=0)=>Array.from({length:n},(_,i)=>{ const a=(i/n)*2*Math.PI+turn,k=typeof r==='function'?r(i):r; return [k*Math.cos(a),k*Math.sin(a)]; });
  let mesh;
  if(SCENE[kind]) mesh=SCENE[kind](count,thickness,random(seed),seed);
  else if(kind==='gear') mesh=plate([circle(count*4,i=>i%4<2?1:.8),circle(32,.3)],thickness*.6,1);
  else if(kind==='star') mesh=plate([circle(count*2,i=>i%2?.45:1,Math.PI/2)],thickness*.6,1);
  else if(kind==='ring') mesh=plate([circle(count,1),circle(count,1-.8*thickness)],.4,1);
  else if(kind==='heart') mesh=plate([Array.from({length:count*2},(_,i)=>{ const t=i/count*Math.PI; return [16*Math.sin(t)**3/17,(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t))/17]; })],thickness*.6,1);
  else if(kind==='stairs') {
    const ring=[]; for(let i=0;i<count;i++) ring.push([i,i],[i,i+1]);
    mesh=plate([[...ring,[count,count],[count,0]].reverse()],count*thickness*1.5,count);
  } else if(kind==='spring'||kind==='knot') {
    const closed=kind==='knot',n=closed?count*48:count*24+1,points=Array.from({length:n},(_,i)=>{
      const a=i/24*2*Math.PI,t=i/n*2*Math.PI;
      if(!closed) return new Vector3(Math.cos(a),a/(2*Math.PI)*.6,Math.sin(a));
      const p=count%2?2:3,r=2+Math.cos(count*t); return new Vector3(r*Math.cos(p*t),r*Math.sin(p*t),Math.sin(count*t));
    });
    mesh=tube(points,points.map(()=>closed?.1+.35*thickness:.05+.2*thickness),closed);
  } else {
    let g; const next=random(seed);
    if(kind==='rock') {
      const cuts=Array.from({length:count},()=>[new Vector3(next()-.5,next()-.5,next()-.5).normalize(),.55+.35*next()]);
      g=new IcosahedronGeometry(1,12).attributes.position.array;
      const p=new Vector3(); for(let i=0;i<g.length;i+=3) {
        p.fromArray(g,i).normalize(); let r=1; for(const [normal,far] of cuts) { const d=p.dot(normal); if(d>0) r=Math.min(r,far/d); }
        p.multiplyScalar(r).toArray(g,i); g[i+1]*=.5+.5*thickness;
      }
    } else {
      const top=circle(count,.6),wide=circle(count,1,Math.PI/count),high=.35*thickness+.1,tip=[0,-1.1,0],mid=[0,high,0],a=i=>[top[i%count][0],high,-top[i%count][1]],b=i=>[wide[(i+count)%count][0],0,-wide[(i+count)%count][1]];
      g=[]; for(let i=0;i<count;i++) g.push(...mid,...a(i),...a(i+1), ...a(i),...b(i),...a(i+1), ...a(i),...b(i-1),...b(i), ...b(i-1),...tip,...b(i));
    }
    const positions=Array.from(g),normals=[],uv=[],v=i=>new Vector3().fromArray(positions,i);
    for(let i=0;i<positions.length;i+=9) {
      const n=v(i+3).sub(v(i)).cross(v(i+6).sub(v(i))).normalize();
      for(let k=0;k<3;k++) { normals.push(n.x,n.y,n.z); uv.push(positions[i+3*k]/2+.5,positions[i+3*k+2]/2+.5); }
    }
    mesh={positions,normals,uv,indices:Array.from({length:positions.length/3},(_,i)=>i)};
  }
  floor(mesh.positions);
  let reach=0; for(let k=0;k<3;k++) { let a=Infinity,b=-Infinity; for(let i=k;i<mesh.positions.length;i+=3) { a=Math.min(a,mesh.positions[i]); b=Math.max(b,mesh.positions[i]); } reach=Math.max(reach,b-a); }
  mesh.positions=mesh.positions.map(x=>x*size/reach);
  return mesh;
}
