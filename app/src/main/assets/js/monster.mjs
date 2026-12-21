import * as T from '../vendor/three/build/three.module.js';
import {MeshoptSimplifier} from '../vendor/modifiers/meshopt_simplifier.module.js';

// Rest-pose anatomy in meters at 100%. +Z is forward, +X is the creature's left, feet at y=0.
// Limbs list joint, joint, joint, tip. Radii are [start, end] per segment.
export const monsterKinds={
  Crawler:{skin:'#a89a8c',
    spine:[[0,.66,-.52],[0,.76,-.18],[0,.74,.2],[0,.72,.42],[0,.76,.6]],
    torso:[[.118,.082],[.08,.152],[.15,.08],[.062,.055]],
    arm:[[.17,.7,.27],[.45,.9,.17],[.5,.12,.44],[.51,.035,.6]],armR:[[.072,.043],[.045,.03],[.036,.028]],
    leg:[[.12,.65,-.53],[.42,.94,-.42],[.45,.13,-.72],[.46,.035,-.55]],legR:[[.09,.048],[.05,.03],[.036,.028]],
    digits:{count:4,spread:.085,length:.17,radius:.014,claw:.07},
    skull:{back:[0,.835,.62],front:[0,.755,.8],r:[.112,.054],jaw:[[0,.735,.65],[0,.585,.765]],jawR:[.044,.028],
      eye:[.052,.812,.742],eyeR:.017,socket:.04},
    teeth:{upper:9,length:.05,radius:.0085},ribs:.013,blend:.075,spikes:.024,horns:false,tail:null},
  Hound:{skin:'#4c4440',
    spine:[[0,.95,-.6],[0,1.0,-.15],[0,1.0,.34],[0,1.12,.62],[0,1.27,.84]],
    torso:[[.175,.15],[.15,.235],[.225,.15],[.14,.11]],
    arm:[[.19,.93,.38],[.27,.6,.22],[.265,.16,.36],[.265,.06,.47]],armR:[[.125,.078],[.078,.048],[.056,.052]],
    leg:[[.15,.9,-.58],[.25,.6,-.36],[.25,.38,-.8],[.25,.06,-.68]],legR:[[.15,.085],[.08,.046],[.046,.052]],
    digits:{count:4,spread:.05,length:.085,radius:.026,claw:.055},
    skull:{back:[0,1.31,.86],front:[0,1.2,1.2],r:[.122,.054],jaw:[[0,1.2,.92],[0,1.04,1.13]],jawR:[.062,.036],
      eye:[.082,1.345,.985],eyeR:.019,socket:.036},
    teeth:{upper:11,length:.055,radius:.011},ribs:.009,blend:.115,spikes:.05,horns:true,
    tail:[[0,1.0,-.74],[0,1.02,-.98],[0,.9,-1.2],[0,.82,-1.42]]}
};

const mix=(a,b,t)=>a+(b-a)*t,clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const lerp3=(a,b,t)=>[0,1,2].map(i=>mix(a[i],b[i],t));
const mirrored=([x,y,z])=>[-x,y,z];

// Signed distance to a capsule whose radius changes linearly. Slightly conservative on steep tapers.
function capsule(x,y,z,p){
  const wx=x-p.a[0],wy=y-p.a[1],wz=z-p.a[2],[dx,dy,dz]=p.d;
  const t=clamp((wx*dx+wy*dy+wz*dz)*p.inv);
  return Math.hypot(wx-dx*t,wy-dy*t,wz-dz*t)-p.r0-(p.r1-p.r0)*t;
}
const smooth=(a,b,k)=>{const h=Math.max(0,k-Math.abs(a-b));return Math.min(a,b)-h*h/(4*k);};

function anatomy(kind,bulk){
  const s=monsterKinds[kind],bones=[],volumes=[],cuts=[],hard=[],eyes=[];
  const bone=(name,parent,at)=>{bones.push({name,parent,at});return name;};
  const add=(name,a,b,r0,r1,k=.05)=>{
    const d=[0,1,2].map(i=>b[i]-a[i]);
    volumes.push({bone:name,a,d,inv:1/Math.max(1e-9,d[0]*d[0]+d[1]*d[1]+d[2]*d[2]),r0,r1,k});
  };
  const [hips,spine,chest,neck,head]=s.spine;
  bone('Root',null,[0,0,0]);bone('Hips','Root',hips);bone('Spine','Hips',spine);bone('Chest','Spine',chest);
  bone('Neck','Chest',neck);bone('Head','Neck',head);bone('Jaw','Head',s.skull.jaw[0]);
  ['Hips','Spine','Chest','Neck'].forEach((name,i)=>{
    const [r0,r1]=s.torso[i];
    add(name,s.spine[i],s.spine[i+1],r0*bulk,r1*bulk,.08);
  });
  // Paired masses give the trunk a real cross-section instead of a tube.
  for(const x of [-1,1]){
    add('Chest',[x*.055,chest[1]-.02,chest[2]-.08],[x*.07,chest[1]-.05,chest[2]+.09],s.torso[1][1]*.72*bulk,s.torso[2][0]*.6*bulk,.07);
    add('Hips',[x*.07,hips[1]+.01,hips[2]-.03],[x*.05,hips[1]+.05,hips[2]+.1],s.torso[0][0]*.72*bulk,s.torso[0][0]*.5*bulk,.07);
  }
  for(const x of [-1,1]){
    // Shoulder blades and the crest of the pelvis stand proud of the trunk.
    const r=s.torso[1][1]*bulk,p=s.torso[0][0]*bulk,sh=s.arm[0];
    add('Chest',[x*.05,chest[1]+r*.8,chest[2]-.13],[x*sh[0]*.86,sh[1]+.05,sh[2]-.01],.026,.034,.04);
    add('Hips',[x*.035,hips[1]+p*.93,hips[2]+.1],[x*p*.9,hips[1]+p*.52,hips[2]-.02],.022,.03,.04);
  }
  // Spinous processes along the back, fading at both ends.
  const steps=15;
  for(let i=0;i<steps;i++){
    const t=i/(steps-1)*3,seg=Math.min(2,Math.floor(t)),p=lerp3(s.spine[seg],s.spine[seg+1],t-seg);
    const r=mix(s.torso[seg][0],s.torso[seg][1],t-seg)*bulk,size=s.spikes*(.65+.35*Math.sin(Math.PI*i/(steps-1)));
    const top=[0,p[1]+r-.008,p[2]],name=['Hips','Spine','Chest'][seg];
    add(name,top,[0,top[1]+size*.7,top[2]-size*.6],size*.85,size*.45,.02);
  }
  const k=s.skull;
  add('Head',k.back,k.front,k.r[0],k.r[1],.05);
  add('Head',lerp3(k.back,k.front,-.15),lerp3(k.back,k.front,.3),k.r[0]*.96,k.r[0]*.8,.04);
  for(const x of [-1,1]){
    // Brow and cheekbone around a cut socket.
    const e=[x*k.eye[0],k.eye[1],k.eye[2]];
    add('Head',[x*.012,e[1]+.02,e[2]+.035],[x*(k.eye[0]+.022),e[1]+.034,e[2]-.035],.02,.016,.045);
    add('Head',[x*k.eye[0]*.75,e[1]-.05,e[2]+.035],[x*(k.eye[0]+.03),e[1]-.026,e[2]-.075],.013,.02,.035);
    // Hollow cheeks behind the tooth row.
    cuts.push({at:[x*k.r[0]*1.02,mix(k.back[1],k.jaw[0][1],.92),mix(k.jaw[0][2],k.front[2],.42)],r:k.r[0]*.36,k:.04});
    cuts.push({at:[e[0]*1.12,e[1],e[2]+.018],r:k.socket,k:.018,dark:true});
    eyes.push({bone:'Head',at:[e[0]*.98,e[1],e[2]-.006],r:k.eyeR});
    cuts.push({at:[x*.017,k.front[1]+k.r[1]*.5,k.front[2]+k.r[1]*.82],r:.0135,k:.01,dark:true});
    // Mandible branches meeting at the chin.
    add('Jaw',[x*k.r[0]*.62,k.jaw[0][1],k.jaw[0][2]],[x*.02,k.jaw[1][1],k.jaw[1][2]],k.jawR[0]*.62,k.jawR[1],.03);
  }
  add('Jaw',lerp3(...k.jaw,.35),k.jaw[1],k.jawR[0]*.6,k.jawR[1],.03);
  // Teeth follow the front of the upper and lower jaws.
  const row=(name,from,to,width,count,dir,length)=>{
    for(let i=0;i<count;i++){
      const a=(i/(count-1)-.5)*Math.PI,p=lerp3(from,to,Math.cos(a)),x=Math.sin(a)*width;
      const fang=Math.abs(Math.abs(i-(count-1)/2)-2)<.6?1.55:1,l=length*fang*(.85+.15*Math.cos(i*2.4));
      const root=[x,p[1],p[2]];
      hard.push({bone:name,points:[root,[x*1.02,p[1]+dir[1]*l*.55,p[2]+dir[2]*l*.55+.004],[x*.98,p[1]+dir[1]*l,p[2]+dir[2]*l]],
        seat:dir,radii:[s.teeth.radius*fang**.5,s.teeth.radius*.72,0],color:'tooth'});
    }
  };
  const under=(p,r)=>[0,p[1]-r*.78,p[2]];
  row('Head',under(lerp3(k.back,k.front,.45),mix(k.r[0],k.r[1],.45)),[0,k.front[1]-k.r[1]*.72,k.front[2]+k.r[1]*.45],k.r[1]*.8,s.teeth.upper,[0,-1,.12],s.teeth.length);
  const chin=k.jaw[1],mid=lerp3(...k.jaw,.45);
  row('Jaw',[0,mid[1]+k.jawR[0]*.45,mid[2]],[0,chin[1]+k.jawR[1]*.78,chin[2]+k.jawR[1]*.3],k.jawR[1]*1.05,s.teeth.upper-2,[0,.95,.3],s.teeth.length*.8);

  for(const [side,x] of [['Left',1],['Right',-1]]) for(const [names,joints,radii,parent] of [
    [['UpperArm','Forearm','Hand'],s.arm,s.armR,'Chest'],[['Thigh','Shin','Foot'],s.leg,s.legR,'Hips']]){
    const p=joints.map(q=>x>0?q:mirrored(q));
    let last=parent;
    names.forEach((n,i)=>{
      const name=bone(side+n,last,p[i]),[r0,r1]=radii[i],fat=i<2?bulk:1;
      last=name;
      add(name,p[i],p[i+1],r0*fat,r1*fat,i?.022:.05);
      if(i<2){
        // Muscle belly behind the bone, tendon toward the next joint, then a bony joint.
        const back=n==='Forearm'||n==='Thigh'?.018:-.018;
        const belly=lerp3(p[i],p[i+1],.14),end=lerp3(p[i],p[i+1],.56);
        add(name,[belly[0],belly[1],belly[2]+back],[end[0],end[1],end[2]+back],r0*.98*fat,r0*.62*fat,.035);
        add(names[i+1]&&side+names[i+1],p[i+1],p[i+1],r1*1.07,r1*1.07,.03);
      }
    });
    const [wrist,tip]=[p[2],p[3]],d=s.digits,out=[tip[0]-wrist[0],0,tip[2]-wrist[2]],size=Math.hypot(...out),f=out.map(v=>v/size);
    for(let i=0;i<d.count;i++){
      const u=i/(d.count-1)-.5,dir=[f[0]*Math.cos(u)+f[2]*Math.sin(u),0,f[2]*Math.cos(u)-f[0]*Math.sin(u)];
      const base=[tip[0]+f[2]*u*d.spread,tip[1]+.008,tip[2]-f[0]*u*d.spread],l=d.length*(1-.5*u*u);
      const knuckle=[base[0]+dir[0]*l*.5,base[1]+d.radius*1.3,base[2]+dir[2]*l*.5],end=[base[0]+dir[0]*l,d.radius+.003,base[2]+dir[2]*l];
      add(last,base,knuckle,d.radius*1.25,d.radius*1.05,.014);add(last,knuckle,end,d.radius*1.08,d.radius*.85,.01);
      hard.push({bone:last,points:[[end[0]-dir[0]*d.radius,end[1]+.002,end[2]-dir[2]*d.radius],
        [end[0]+dir[0]*d.claw*.5,end[1]+d.claw*.16,end[2]+dir[2]*d.claw*.5],[end[0]+dir[0]*d.claw,.004,end[2]+dir[2]*d.claw]],
        radii:[d.radius*.72,d.radius*.52,0],color:'claw'});
    }
  }
  if(s.tail) for(let i=0;i<3;i++){
    const name=bone('Tail'+(i+1),i?'Tail'+i:'Hips',s.tail[i]),r=[.075,.05,.034,.012];
    add(name,s.tail[i],s.tail[i+1],r[i]*bulk,r[i+1]*bulk,.04);
  }
  if(s.horns) for(const x of [-1,1]){
    const [,y,z]=k.back;
    hard.push({bone:'Head',color:'horn',points:[[x*.07,y+.07,z-.01],[x*.14,y+.16,z-.07],[x*.21,y+.2,z-.2],[x*.23,y+.17,z-.33],[x*.2,y+.17,z-.44]],
      radii:[.036,.032,.025,.015,0]});
  }
  return {s,bones,volumes,cuts,hard,eyes};
}

function field({s,volumes,cuts}){
  const [,spine,chest]=s.spine;
  return (x,y,z)=>{
    let d=1e3;
    for(const p of volumes) d=smooth(d,capsule(x,y,z,p),p.k);
    if(s.ribs&&d<.05&&d>-.05){
      // Rib grooves on the flanks only, slanted back and fading at the spine and belly.
      const along=clamp((z-spine[2]+.06)/.1)*clamp((chest[2]+.1-z)/.1),side=clamp((Math.abs(x)-.035)/.05)*clamp(1-(Math.abs(x)-.19)/.03);
      const low=clamp((y-chest[1]+.2)/.08);
      d+=s.ribs*along*side*low*(.5+.5*Math.sin((z+y*.22)*98));
    }
    for(const c of cuts){
      const e=c.r-Math.hypot(x-c.at[0],y-c.at[1],z-c.at[2]);
      d=-smooth(-d,-e,c.k);
    }
    return d;
  };
}

// Fill diagonal-only contacts so no grid face or cell is ambiguous. That keeps the surface manifold.
function separate(values,[nx,ny,nz]){
  const step=[1,nx,nx*ny],fill=(a,b)=>{values[values[a]<values[b]?a:b]=-1e-3;};
  for(let changed=true;changed;){
    changed=false;
    for(let k=0;k<nz-1;k++) for(let j=0;j<ny-1;j++) for(let i=0;i<nx-1;i++){
      const o=i+nx*(j+ny*k);
      for(let axis=0;axis<3;axis++){
        const u=step[axis],v=step[(axis+1)%3],[a,b,c,d]=[o,o+u,o+u+v,o+v],ia=values[a]<0,ib=values[b]<0;
        if(ia===values[c]<0&&ib===values[d]<0&&ia!==ib){ia?fill(b,d):fill(a,c);changed=true;}
      }
      const all=1+nx+nx*ny;
      for(const [a,b] of [[o,o+all],[o+1,o+all-1],[o+nx,o+all-nx],[o+nx*ny,o+all-nx*ny]]){
        if(values[a]<0!==values[b]<0) continue;
        let same=0;
        for(let c=0;c<8;c++) if(values[o+(c&1)+(c>>1&1)*nx+(c>>2)*nx*ny]<0===values[a]<0) same++;
        if(same!==2) continue;
        // Two opposite corners alone: join them, or close the pinhole between them.
        if(values[a]<0) values[a===o?o+1:o]=-1e-3; else fill(a,b);
        changed=true;
      }
    }
  }
}

// Naive surface nets over a narrow band: one vertex per crossed cell and one quad per crossed grid edge.
function polygonize(f,volumes,h){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(const p of volumes) for(const t of [0,1]) for(let i=0;i<3;i++){
    const v=p.a[i]+p.d[i]*t,r=Math.max(p.r0,p.r1)+.04;
    lo[i]=Math.min(lo[i],v-r);hi[i]=Math.max(hi[i],v+r);
  }
  // Put x=0 on a grid plane so both halves are sampled alike.
  const n=lo.map((v,i)=>i?Math.ceil((hi[i]-v)/h)+2:2*(Math.ceil(hi[0]/h)+1)+1);
  lo[0]=-(n[0]-1)/2*h;
  const [nx,ny,nz]=n,at=(i,j,k)=>i+nx*(j+ny*k),values=new Float32Array(nx*ny*nz).fill(1),B=6;
  for(let k0=0;k0<nz;k0+=B) for(let j0=0;j0<ny;j0+=B) for(let i0=0;i0<nx;i0+=B){
    const half=(B-1)/2,center=f(lo[0]+(i0+half)*h,lo[1]+(j0+half)*h,lo[2]+(k0+half)*h);
    // Blends and rib grooves shift the distance by up to a few centimeters.
    if(Math.abs(center)>h*B*.9+.05){
      if(center<0) for(let k=k0;k<Math.min(nz,k0+B);k++) for(let j=j0;j<Math.min(ny,j0+B);j++) for(let i=i0;i<Math.min(nx,i0+B);i++) values[at(i,j,k)]=-1;
      continue;
    }
    for(let k=k0;k<Math.min(nz,k0+B);k++) for(let j=j0;j<Math.min(ny,j0+B);j++) for(let i=i0;i<Math.min(nx,i0+B);i++)
      values[at(i,j,k)]=f(lo[0]+i*h,lo[1]+j*h,lo[2]+k*h);
  }
  separate(values,n);
  const cell=new Int32Array(values.length).fill(-1),points=[],tri=[];
  const corners=[0,1,2,3,4,5,6,7].map(c=>[c&1,c>>1&1,c>>2&1]),edges=[];
  for(let a=0;a<8;a++) for(const bit of [1,2,4]) if(!(a&bit)) edges.push([a,a|bit]);
  for(let k=0;k<nz-1;k++) for(let j=0;j<ny-1;j++) for(let i=0;i<nx-1;i++){
    const v=corners.map(([a,b,c])=>values[at(i+a,j+b,k+c)]);
    let count=0,sum=[0,0,0];
    for(const [a,b] of edges) if(v[a]<0!==v[b]<0){
      const t=v[a]/(v[a]-v[b]);count++;
      for(let q=0;q<3;q++) sum[q]+=mix(corners[a][q],corners[b][q],t);
    }
    if(!count) continue;
    cell[at(i,j,k)]=points.length;
    points.push([lo[0]+(i+sum[0]/count)*h,lo[1]+(j+sum[1]/count)*h,lo[2]+(k+sum[2]/count)*h]);
  }
  const step=[1,nx,nx*ny];
  for(let k=1;k<nz-1;k++) for(let j=1;j<ny-1;j++) for(let i=1;i<nx-1;i++) for(let axis=0;axis<3;axis++){
    const o=at(i,j,k),inside=values[o]<0;
    if(inside===values[o+step[axis]]<0) continue;
    const u=step[(axis+1)%3],v=step[(axis+2)%3];
    let q=[o-u-v,o-v,o,o-u].map(c=>cell[c]);
    if(!inside) q.reverse();
    // Split on the shorter diagonal.
    const gap=(a,b)=>Math.hypot(...points[a].map((x,c)=>x-points[b][c]));
    if(gap(q[0],q[2])<=gap(q[1],q[3])) tri.push(q[0],q[1],q[2],q[0],q[2],q[3]);
    else tri.push(q[1],q[2],q[3],q[1],q[3],q[0]);
  }
  return {points,tri};
}

// Blend only between the closest bone and its direct neighbours, so nearby limbs never drag each other.
function bind(point,bones,volumes,blend){
  const near=new Map();
  for(const p of volumes) near.set(p.bone,Math.min(near.get(p.bone)??Infinity,capsule(...point,p)));
  const [first,least]=[...near].reduce((a,b)=>b[1]<a[1]?b:a),parent=Object.fromEntries(bones.map(b=>[b.name,b.parent]));
  const rows=[...near].filter(([b])=>b===first||parent[b]===first||parent[first]===b)
    .map(([b,d])=>[bones.findIndex(q=>q.name===b),clamp(1-(d-least)/blend)**2]).filter(([,w])=>w>.001).sort((a,b)=>b[1]-a[1]).slice(0,4);
  const sum=rows.reduce((t,[,w])=>t+w,0);
  while(rows.length<4) rows.push([0,0]);
  return rows.map(([b,w])=>[b,w/sum]);
}

const hash=(x,y,z)=>{const v=Math.sin(x*127.1+y*311.7+z*74.7)*43758.5453;return v-Math.floor(v);};
function noise(x,y,z){
  const [i,j,k]=[x,y,z].map(Math.floor),[u,v,w]=[x-i,y-j,z-k].map(t=>t*t*(3-2*t));
  let sum=0;
  for(let c=0;c<8;c++){const a=c&1,b=c>>1&1,d=c>>2&1;sum+=hash(i+a,j+b,k+d)*(a?u:1-u)*(b?v:1-v)*(d?w:1-w);}
  return sum;
}

function skinMesh(name,{positions,colors,joints,weights,tri,normals},material,scale){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions.map(v=>v*scale),3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(joints,4));
  g.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
  g.setIndex(tri);
  if(normals) g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  else g.computeVertexNormals();
  const m=new T.SkinnedMesh(g,material);
  m.name=name;material.name=name;
  return m;
}

const empty=()=>({positions:[],colors:[],joints:[],weights:[],tri:[],pieces:[]});
function push(out,p,color,bone){
  out.positions.push(...p);out.colors.push(...color);out.joints.push(bone,0,0,0);out.weights.push(1,0,0,0);
  return out.positions.length/3-1;
}
// Closed tapering tube: capped at the root, pointed at the tip.
function spike(out,{points,radii},bone,color,tip,n=6){
  const start=out.positions.length/3,axis=new T.Vector3().subVectors(new T.Vector3(...points.at(-1)),new T.Vector3(...points[0])).normalize();
  const u=new T.Vector3().crossVectors(Math.abs(axis.y)<.9?new T.Vector3(0,1,0):new T.Vector3(0,0,1),axis).normalize(),v=new T.Vector3().crossVectors(axis,u);
  const base=push(out,points[0],color,bone);
  let previous=null;
  points.forEach((p,i)=>{
    const tint=color.map((c,q)=>mix(c,tip[q],i/(points.length-1)));
    const ring=radii[i]?Array.from({length:n},(_,k)=>{
      const a=k/n*Math.PI*2;
      return push(out,p.map((c,q)=>c+radii[i]*(Math.cos(a)*u.getComponent(q)+Math.sin(a)*v.getComponent(q))),tint,bone);
    }):[push(out,p,tint,bone)];
    for(let k=0;k<n;k++){
      const l=(k+1)%n;
      if(!previous) out.tri.push(base,ring[l],ring[k]);
      else if(ring.length===1) out.tri.push(previous[k],previous[l],ring[0]);
      else out.tri.push(previous[k],previous[l],ring[l],previous[k],ring[l],ring[k]);
    }
    previous=ring;
  });
  out.pieces.push([start,out.positions.length/3]);
}
function ball(out,{at,r},bone,color){
  const g=new T.IcosahedronGeometry(1,0),p=g.attributes.position,start=out.positions.length/3,ids=new Map(),pick=[];
  // Weld, then split once onto the sphere: 80 triangles.
  const vertex=q=>{const key=q.map(c=>c.toFixed(4)).join();if(!ids.has(key)) ids.set(key,push(out,q.map((c,i)=>at[i]+c*r),color,bone));return ids.get(key);};
  const unit=q=>{const l=Math.hypot(...q);return q.map(c=>c/l);};
  for(let i=0;i<p.count;i+=3){
    const t=[0,1,2].map(k=>[p.getX(i+k),p.getY(i+k),p.getZ(i+k)]),m=[0,1,2].map(k=>unit(t[k].map((c,q)=>c+t[(k+1)%3][q])));
    pick.push([t[0],m[0],m[2]],[m[0],t[1],m[1]],[m[2],m[1],t[2]],m);
  }
  for(const t of pick) out.tri.push(...t.map(vertex));
  g.dispose();
  out.pieces.push([start,out.positions.length/3]);
}

// Spend triangles where the shape needs them, then drop unused vertices.
function reduce({points,tri},budget){
  const indices=new Uint32Array(tri),positions=new Float32Array(points.flat());
  const lock=new Uint8Array(points.length),flat=new Float32Array(points.length);
  let kept;
  // Edge collapse can pinch two sheets together. Keep the source vertices there and simplify again.
  for(let attempt=0;;attempt++){
    if(attempt===30) throw Error('Could not build a clean surface. Try another bulk or detail.');
    [kept]=MeshoptSimplifier.simplifyWithAttributes(indices,positions,3,flat,1,[0],lock,budget*3,.02);
    const edges=new Set(),pinched=new Set();
    for(let i=0;i<kept.length;i+=3) for(let k=0;k<3;k++){
      const a=kept[i+k],b=kept[i+(k+1)%3],key=a*points.length+b;
      if(edges.has(key)) pinched.add(a).add(b);
      edges.add(key);
    }
    if(!pinched.size) break;
    const reach=.02+attempt*.004;
    points.forEach((p,i)=>{for(const q of pinched) if(Math.hypot(...p.map((v,c)=>v-points[q][c]))<reach) lock[i]=1;});
  }
  const ids=new Map(),out=[];
  const next=Array.from(kept,i=>{if(!ids.has(i)){ids.set(i,out.length);out.push(points[i]);}return ids.get(i);});
  return {points:out,tri:next};
}

export async function monster({kind,size,bulk,detail,skin}){
  if(!Object.hasOwn(monsterKinds,kind)) throw Error('Choose a monster: '+Object.keys(monsterKinds).join(', ')+'.');
  if(!Number.isInteger(size)||size<50||size>200||!Number.isInteger(bulk)||bulk<75||bulk>130)
    throw Error('Use a size from 50 to 200% and a bulk from 75 to 130%.');
  if(!['game','high'].includes(detail)) throw Error('Choose game or high detail.');
  if(skin!==undefined&&!/^#[0-9a-f]{6}$/i.test(skin)) throw Error('Use a #rrggbb skin color.');
  const plan=anatomy(kind,bulk/100),{s,bones,volumes,hard,eyes}=plan,f=field(plan),scale=size/100;
  await MeshoptSimplifier.ready;
  const {points,tri}=reduce(polygonize(f,volumes,.0165),detail==='game'?7500:16500);

  const base=new T.Color(skin??s.skin).toArray(),flesh=new T.Color('#5c1f1c').toArray(),dark=new T.Color('#1d1715').toArray();
  const body={...empty(),tri,normals:[]};
  const k=s.skull,mouth=lerp3(lerp3(k.back,k.front,.62),lerp3(...k.jaw,.6),.5),e=.004;
  for(const p of points){
    const [x,y,z]=p;
    const g=[f(x+e,y,z)-f(x-e,y,z),f(x,y+e,z)-f(x,y-e,z),f(x,y,z+e)-f(x,y,z-e)],l=Math.hypot(...g)||1,n=g.map(v=>v/l);
    // Open space along the normal approximates ambient occlusion and darkens folds, sockets and rib gaps.
    const open=clamp((f(x+n[0]*.04,y+n[1]*.04,z+n[2]*.04)/.04-.35)/.6);
    const blotch=noise(x*9+3,y*9,z*9)*.6+noise(x*27,y*27+5,z*27)*.4;
    let c=base.map((v,i)=>v*mix(.16,1.12,open)*mix(.5,1.32,blotch)*(i?mix(1,.93,blotch):1));
    // Bruised patches break up the flat skin.
    const bruise=clamp((noise(x*6+11,y*6,z*6+4)-.5)*3.2)*.6;
    c=c.map((v,i)=>v*mix(1,[.72,.42,.45][i],bruise));
    const belly=clamp(-n[1]*.8),extremity=clamp(1-y/(s.arm[0][1]*.42))*.6;
    c=c.map((v,i)=>mix(mix(v,v*1.25+.01,belly*.5),dark[i],extremity));
    const wet=clamp(1.35-Math.hypot(x-mouth[0],y-mouth[1],z-mouth[2])/(k.r[0]*.62));
    c=c.map((v,i)=>mix(v,flesh[i]*mix(.35,1,open),wet));
    for(const cut of plan.cuts) if(cut.dark){
      const inside=clamp(1.7-Math.hypot(x-cut.at[0],y-cut.at[1],z-cut.at[2])/cut.r*1.05);
      c=c.map((v,i)=>mix(v,dark[i]*.35,inside));
    }
    body.normals.push(...n);
    body.positions.push(x,y,z);body.colors.push(...c.map(v=>clamp(v)));
    for(const [b,w] of bind(p,bones,volumes,s.blend)){body.joints.push(b);body.weights.push(w);}
  }
  const id=name=>bones.findIndex(b=>b.name===name),tint=v=>new T.Color(v).toArray();
  const bony=empty(),glow=empty();
  const shades={tooth:[tint('#8d7a55'),tint('#e6dcc0')],claw:[tint('#2a221d'),tint('#6a5b4a')],horn:[tint('#3a3029'),tint('#a39478')]};
  for(const part of hard){
    if(part.seat){
      // Slide each tooth into the gum; drop it where the jaw has no surface to hold it.
      const l=Math.hypot(...part.seat),dir=part.seat.map(v=>v/l),from=part.points[0];
      let t=.03;
      while(t>-.05&&f(...from.map((v,i)=>v+dir[i]*t))>-.007) t-=.002;
      if(t<=-.05) continue;
      part.points=part.points.map(p=>p.map((v,i)=>v+dir[i]*t));
    }
    spike(bony,part,id(part.bone),...shades[part.color],part.color==='horn'?9:6);
  }
  for(const eye of eyes) ball(glow,eye,id(eye.bone),[1,1,1]);

  const root=new T.Scene(),rig=new T.Group();
  root.name=kind;rig.name='Skeleton';root.add(rig);
  const joints=bones.map(b=>{const j=new T.Bone();j.name=j.userData.scultaBoneId=b.name;return j;}),definitions=[];
  bones.forEach((b,i)=>{
    const from=b.parent?bones[id(b.parent)].at:[0,0,0];
    joints[i].position.fromArray(b.at.map((v,q)=>(v-from[q])*scale));
    (b.parent?joints[id(b.parent)]:rig).add(joints[i]);
    definitions.push({name:b.name,id:b.name,parentId:b.parent,restTransform:{position:joints[i].position.toArray(),quaternion:[0,0,0,1],scale:[1,1,1]}});
  });
  root.updateMatrixWorld(true);
  const skeleton=new T.Skeleton(joints),eyeColor=kind==='Hound'?'#ff5a1f':'#e8efe0';
  const meshes=[skinMesh('Body',body,new T.MeshStandardMaterial({vertexColors:true,roughness:.62}),scale),
    skinMesh('Bone',bony,new T.MeshStandardMaterial({vertexColors:true,roughness:.42}),scale),
    skinMesh('Eyes',glow,new T.MeshStandardMaterial({color:eyeColor,emissive:eyeColor,emissiveIntensity:kind==='Hound'?.7:.25,roughness:.2}),scale)];
  meshes[0].userData.scultaAnimationId='monster-body';
  for(const m of meshes){root.add(m);m.bind(skeleton,new T.Matrix4());}
  root.userData.scultaMonster={kind,size,bulk,detail,...(skin?{skin}:{})};
  return {root,animation:{rigs:[{meshObjectId:'monster-body',bones:definitions,tracks:[]}]},pieces:{Bone:bony.pieces,Eyes:glow.pieces}};
}
