// Original deterministic procedural architecture routines; no third-party assets.

export const bounded=(value,def,min,max,name,integer=false)=>{
  const v=value??def;
  if(!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isInteger(v))) throw Error(name+' outside supported range '+min+'–'+max);
  return v;
};
export function abort(signal){if(signal?.aborted)throw Error('Geometry generation cancelled');}
export function random(seed){
  let x=seed>>>0;
  return ()=>{x=(x+0x6D2B79F5)>>>0;let z=x;z=Math.imul(z^(z>>>15),z|1);z^=z+Math.imul(z^(z>>>7),z|61);return ((z^(z>>>14))>>>0)/4294967296};
}
const palette={brick:[.42,.19,.13],stone:[.47,.46,.42],plaster:[.7,.67,.58],wood:[.36,.22,.12],roof:[.21,.13,.1],glass:[.14,.35,.43],frame:[.22,.19,.15],floor:[.5,.36,.23],metal:[.35,.36,.37],road:[.12,.12,.13],sidewalk:[.51,.51,.48],marking:[.85,.81,.63],grass:[.29,.43,.18],foundation:[.38,.38,.35],carpet:[.26,.13,.09],trim:[.75,.67,.55],roofTrim:[.31,.21,.14],mortar:[.30,.26,.22],shingle:[.29,.18,.13],darkWood:[.16,.10,.065],linen:[.62,.55,.42],rubble:[.36,.34,.30]};
export class MeshBatch {
  constructor(limit=120000){this.limit=limit;this.count=0;this.groups=new Map();}
  polygon(verts,faces,material){
    if(!palette[material])throw Error('Unknown material '+material);
    if(!this.groups.has(material))this.groups.set(material,{positions:[],indices:[],uv:[]});
    let p=this.groups.get(material);
    for(const f of faces){const a=verts[f[0]],b=verts[f[1]],c=verts[f[2]],d=b.map((v,i)=>v-a[i]),e=c.map((v,i)=>v-a[i]);const n=[d[1]*e[2]-d[2]*e[1],d[2]*e[0]-d[0]*e[2],d[0]*e[1]-d[1]*e[0]];
      if(Math.hypot(...n)<1e-8)throw Error('Degenerate generated face');
      const axis=n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
      let i=p.positions.length/3;
      for(const j of f){const v=verts[j];if(v.some(k=>!Number.isFinite(k)))throw Error('Invalid vertex');p.positions.push(...v);p.uv.push(...v.filter((_,i)=>i!==axis));}
      for(let j=1;j<f.length-1;j++){p.indices.push(i,i+j,i+j+1);if(++this.count>this.limit)throw Error('Architecture triangle budget exceeded');}
    }
  }
  box(x,y,z,w,h,d,m){
    if(!(w>0&&h>0&&d>0))throw Error('Box dimensions must be positive');
    const a=x-w/2,b=x+w/2,c=y,dY=y+h,e=z-d/2,f=z+d/2;
    this.polygon([[a,c,e],[b,c,e],[b,dY,e],[a,dY,e],[a,c,f],[b,c,f],[b,dY,f],[a,dY,f]],[[0,3,2,1],[4,5,6,7],[0,4,7,3],[1,2,6,5],[3,7,6,2],[0,1,5,4]],m);
  }
  beam(a,c,width,depth,material){
    const d=c.map((x,i)=>x-a[i]),len=Math.hypot(...d);if(len<1e-6)return;
    const y=d.map(x=>x/len),ref=Math.abs(y[1])>.9?[1,0,0]:[0,1,0],cross=(u,v)=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],xx=cross(y,ref),norm=Math.hypot(...xx),x=xx.map(v=>v/norm),z=cross(x,y);
    let verts=[];for(const p of [a,c])for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]])verts.push(p.map((k,i)=>k+x[i]*u*width/2+z[i]*v*depth/2));
    this.polygon(verts,[[0,1,2,3],[4,7,6,5],[0,4,5,1],[1,5,6,2],[2,6,7,3],[3,7,4,0]],material);
  }
  parts(){return Array.from(this.groups,([material,p])=>({positions:new Float32Array(p.positions),indices:new Uint32Array(p.indices),uv:new Float32Array(p.uv),material,color:palette[material]}));}
}
function wall(batch,s,x,z,axis,y,height,length,t,material,openings,details,detail=0,damage=0,rand=()=>0.5,orient){
  // Split wall along exact opening limits. No opaque polygons cross doorway or glazing aperture.
  const edge=(u,yy,w,h,depth=t,m=material)=>{if(w<=1e-6||h<=1e-6)return;if(orient)orientedWallBox(batch,orient,u,yy,w,h,depth,m);else if(axis==='x')batch.box(x+u,yy,z,w,h,depth,m);else batch.box(x,yy,z+u,depth,h,w,m)};
  const segment=(u,yy,w,h)=>{
    if(w<=1e-6||h<=1e-6)return;
    if(damage>0&&h>height*.8){
      const n=Math.max(2,Math.min(6,Math.ceil(w/.55)));
      for(let j=0;j<n;j++){
        let cut=Math.max(.24,1-damage*(.38+.6*rand())),sw=w/n;
        edge(u-w/2+sw*(j+.5),yy,sw,h*cut);
        details.brokenWalls++;
      }
      return;
    }
    edge(u,yy,w,h);
    if(detail>0&&h>.6&&w>.18&&damage===0){
      // thin masonry belt courses placed only on solid wall spans
      const step=material==='wood'?.34:material==='stone'?.55:.48;
      for(let sy=yy+step;sy<yy+h-.08;sy+=step){
        edge(u,sy,w,.024,t+.018,material==='wood'?'darkWood':'mortar');
        details.wallCourses++;
      }
    }
  };
  let prev=-length/2;
  for(const o of openings.sort((a,b)=>a.u-b.u)){
    const left=o.u-o.w/2,right=o.u+o.w/2;
    if(left<prev-1e-6||right>length/2)throw Error('Overlapping or out-of-range openings');
    segment((prev+left)/2,y,left-prev,height);
    segment(o.u,y,o.w,o.bottom);
    if(damage===0||rand()>damage)segment(o.u,y+o.bottom+o.h,o.w,height-o.bottom-o.h);else details.brokenWalls++;
    if(o.kind==='window'&&damage===0){
      edge(o.u,y+o.bottom+.04,o.w-.08,o.h-.08,.035,'glass');
      edge(o.u,y+o.bottom,o.w,.04,t+.04,'frame');
      edge(o.u,y+o.bottom+o.h-.04,o.w,.04,t+.04,'frame');
      edge(left+.025,y+o.bottom,.05,o.h,t+.04,'frame');
      edge(right-.025,y+o.bottom,.05,o.h,t+.04,'frame');
      if(detail>0){
        edge(o.u,y+o.bottom-.045,o.w+.16,.07,t+.24,'trim');
        edge(o.u,y+o.bottom+o.h-.01,o.w+.12,.075,t+.16,'trim');
        edge(o.u,y+o.bottom,.038,o.h,t+.065,'frame');
        edge(o.u,y+o.bottom+o.h*.55,o.w,.038,t+.065,'frame');
        if(detail>1&&o.w>.65){edge(left-.09,y+o.bottom-.02,.10,o.h+.1,t+.12,'trim');edge(right+.09,y+o.bottom-.02,.10,o.h+.1,t+.12,'trim');}
      }
    }else if(o.kind==='door'&&damage===0){
      edge(left+.04,y,.08,o.h,t+.04,'frame');edge(right-.04,y,.08,o.h,t+.04,'frame');edge(o.u,y+o.h-.05,o.w,.05,t+.04,'frame');
    }
    s.push({...o,...(orient?{edge:orient.edge,side:'edge-'+orient.edge,y,center:[x+orient.dx*o.u,z+orient.dz*o.u]}:{side:axis==='x'?(z<0?'front':'back'):(x<0?'left':'right'),y,center:axis==='x'?[x+o.u,z]:[x,z+o.u]})});
    prev=right;
  }
  segment((prev+length/2)/2,y,length/2-prev,height);
}
// Simple custom polygons are validated and triangulated with bounded ear-clipping.
// Coordinates are original world X/Z. No hull approximation or notch filling.
const orient2=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function onSegment(a,b,c){return Math.abs(orient2(a,b,c))<1e-8&&c[0]>=Math.min(a[0],b[0])-1e-8&&c[0]<=Math.max(a[0],b[0])+1e-8&&c[1]>=Math.min(a[1],b[1])-1e-8&&c[1]<=Math.max(a[1],b[1])+1e-8;}
function intersects(a,b,c,d){const x=orient2(a,b,c),y=orient2(a,b,d),z=orient2(c,d,a),w=orient2(c,d,b);return x*y<0&&z*w<0||onSegment(a,b,c)||onSegment(a,b,d)||onSegment(c,d,a)||onSegment(c,d,b);}
function footprintData(raw){
  if(!Array.isArray(raw)||raw.length<3||raw.length>64||raw.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)||Math.abs(v)>10000)))throw Error('Invalid custom footprint polygon');
  let points=raw.map(p=>p.slice()),n=points.length,area=0;
  for(let i=0;i<n;i++){
    const a=points[i],b=points[(i+1)%n],c=points[(i+2)%n];
    if(Math.hypot(b[0]-a[0],b[1]-a[1])<.8)throw Error('Polygon edge is shorter than .8 units');
    if(Math.abs(orient2(a,b,c))<1e-7)throw Error('Polygon contains redundant collinear edge');
    area+=a[0]*b[1]-a[1]*b[0];
    for(let j=i+2;j<n;j++){if(i===0&&j===n-1)continue;if(intersects(a,b,points[j],points[(j+1)%n]))throw Error('Polygon edges intersect');}
  }
  area/=2;
  if(Math.abs(area)<4)throw Error('Polygon footprint area is too small');
  const order=Array.from({length:n},(_,i)=>i);if(area<0)order.reverse();
  let left=order.slice(),triangles=[];
  const inTri=(a,b,c,p)=>orient2(a,b,p)>=-1e-8&&orient2(b,c,p)>=-1e-8&&orient2(c,a,p)>=-1e-8;
  while(left.length>3){
    let found=false;
    for(let i=0;i<left.length;i++){
      const a=left[(i+left.length-1)%left.length],b=left[i],c=left[(i+1)%left.length];
      if(orient2(points[a],points[b],points[c])<=1e-8||left.some(j=>j!==a&&j!==b&&j!==c&&inTri(points[a],points[b],points[c],points[j])))continue;
      triangles.push([a,b,c]);left.splice(i,1);found=true;break;
    }
    if(!found)throw Error('Cannot triangulate footprint polygon');
  }
  triangles.push(left);
  const width=Math.max(...points.map(p=>p[0]))-Math.min(...points.map(p=>p[0])),depth=Math.max(...points.map(p=>p[1]))-Math.min(...points.map(p=>p[1]));
  if(width>160||depth>160)throw Error('Polygon footprint exceeds 160 units');
  return{points,order,triangles,width,depth,area:Math.abs(area)};
}
function polygonSlab(batch,data,y,height,material){
  const {points,order,triangles}=data,n=points.length;
  const verts=[...points.map(p=>[p[0],y,p[1]]),...points.map(p=>[p[0],y+height,p[1]])];
  const faces=[...triangles.map(f=>f.slice()),...triangles.map(f=>f.slice().reverse().map(i=>i+n))];
  for(let i=0;i<n;i++){let a=order[i],b=order[(i+1)%n];faces.push([a,a+n,b+n,b]);}
  batch.polygon(verts,faces,material);
}
function orientedWallBox(batch,o,u,y,w,h,d,material){
  const x=o.x+o.dx*u,z=o.z+o.dz*u,axis=(a,b,v)=>[x+o.dx*a-o.dz*b,v,z+o.dz*a+o.dx*b];
  const verts=[axis(-w/2,-d/2,y),axis(w/2,-d/2,y),axis(w/2,-d/2,y+h),axis(-w/2,-d/2,y+h),axis(-w/2,d/2,y),axis(w/2,d/2,y),axis(w/2,d/2,y+h),axis(-w/2,d/2,y+h)];
  batch.polygon(verts,[[0,3,2,1],[4,5,6,7],[0,4,7,3],[1,2,6,5],[3,7,6,2],[0,1,5,4]],material);
}
function customBuilding(params,seed,signal){
  const f=bounded(params.floors,2,1,25,'Floors',true),h=bounded(params.storyHeight,3,2.5,6,'Story height'),n=bounded(params.windows,3,0,12,'Windows',true),detail=bounded(params.detail,1,0,2,'Detail',true),damage=bounded(params.damage,0,0,1,'Damage'),material=params.style??'brick';
  if(!['brick','stone','plaster','wood'].includes(material))throw Error('Unknown building style');
  if(params.roof!==undefined&&params.roof!=='flat')throw Error('Custom polygon footprints require flat roof');
  const data=footprintData(params.points),points=data.points,entry=bounded(params.entranceEdge,0,0,points.length-1,'Entrance edge',true);
  const batch=new MeshBatch(),details={roofBattens:0,wallCourses:0,brokenWalls:0},openings=[],rand=random(seed),t=.18;
  polygonSlab(batch,data,-.16,.16,'foundation');
  for(let y=0;y<f;y++){
    abort(signal);polygonSlab(batch,data,y*h,.12,'floor');
    for(let edge=0;edge<points.length;edge++){
      abort(signal);const a=points[edge],b=points[(edge+1)%points.length],len=Math.hypot(b[0]-a[0],b[1]-a[1]),x=(a[0]+b[0])/2,z=(a[1]+b[1])/2,o={x,z,dx:(b[0]-a[0])/len,dz:(b[1]-a[1])/len,edge};
      if(edge===entry&&len<1.65)throw Error('Entrance polygon edge too short for door');
      const list=[],count=Math.min(n,Math.floor((len-.22)/.85)),step=count?(len-.32)/count:0;
      for(let i=0;i<count;i++){
        const u=-len/2+.16+step*(i+.5),ww=Math.min(1.1+rand()*.12,step*.62);
        if(y===0&&edge===entry&&Math.abs(u)<ww/2+.65)continue;
        list.push({u,w:ww,h:Math.min(1.25,h-.95),bottom:.9,kind:'window'});
      }
      if(y===0&&edge===entry)list.push({u:0,w:1,h:Math.min(2.15,h-.2),bottom:0,kind:'door'});
      wall(batch,openings,x,z,'x',y*h+.12,h-.12,len,t,material,list,details,detail,damage,rand,o);
      if(detail&&damage===0)orientedWallBox(batch,o,0,y*h+h-.20,len,.11,.26,'trim');
    }
    if(!params.cutaway&&damage===0)polygonSlab(batch,data,y*h+h-.1,.10,'frame');
  }
  if(!params.cutaway&&damage===0){
    const top=f*h;polygonSlab(batch,data,top,.18,'roof');
    if(detail)for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];batch.beam([a[0],top+.27,a[1]],[b[0],top+.27,b[1]],.18,.20,'roofTrim');}
  }
  return{parts:batch.parts(),metadata:{kind:'building',floors:f,width:data.width,depth:data.depth,style:material,roof:'flat',footprint:points,footprintArea:data.area,entranceEdge:entry,openings,details,seed}};
}
export function generateBuilding(params={},seed=0,signal){
  if(params.footprint==='custom')return customBuilding(params,seed,signal);
  const w=bounded(params.width,10,4,80,'Width'),d=bounded(params.depth,8,4,80,'Depth'),floors=bounded(params.floors,2,1,25,'Floors',true),h=bounded(params.storyHeight,3,2.5,6,'Story height'),n=bounded(params.windows,3,0,12,'Window count',true),style=params.style??'brick',roof=params.roof??'gable';
  if(!['brick','stone','plaster','wood'].includes(style)||!['gable','hip','flat'].includes(roof))throw Error('Unknown building style or roof');
  const detail=bounded(params.detail,1,0,2,'Architectural detail',true),damage=bounded(params.damage,0,0,1,'Damage'),pitch=bounded(params.roofPitch,.42,.15,.9,'Roof pitch'),footprint=params.footprint??'rect';
  if(!['rect','l'].includes(footprint))throw Error('Unknown footprint');
  if(footprint==='l'&&roof!=='flat')throw Error('L footprint requires flat roof');
  const t=.18,batch=new MeshBatch(),openings=[],rand=random(seed),base=.16,details={roofBattens:0,wallCourses:0,brokenWalls:0};
  const entrance=params.entrance??'front',cutaway=params.cutaway===true;
  if(!['front','left'].includes(entrance))throw Error('Unknown entrance side');
  const poly=footprint==='l'?[[-w/2,-d/2],[w/2,-d/2],[w/2,0],[0,0],[0,d/2],[-w/2,d/2]]:[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]];
  const slab=(y,h,m,over=0)=>{
    if(footprint==='rect')batch.box(0,y,0,w+over*2,h,d+over*2,m);
    else {batch.box(0,y,-d/4,w,h,d/2,m);batch.box(-w/4,y,d/4,w/2,h,d/2,m);}
  };
  slab(-base,base,'foundation',.09);
  const sideList=footprint==='rect'?[{x:0,z:-d/2,axis:'x',length:w},{x:0,z:d/2,axis:'x',length:w},{x:-w/2,z:0,axis:'z',length:d-t},{x:w/2,z:0,axis:'z',length:d-t}]:poly.map((a,i)=>{
    const c=poly[(i+1)%poly.length],axis=a[0]===c[0]?'z':'x';
    return {x:(a[0]+c[0])/2,z:(a[1]+c[1])/2,axis,length:Math.hypot(c[0]-a[0],c[1]-a[1])-(axis==='z'?t:0)};
  });
  for(let f=0;f<floors;f++){abort(signal);
    const y=f*h;
    slab(y,.12,'floor');
    for(const side of sideList){
      const list=[],step=(side.length-.3)/(Math.max(n,1));
      for(let i=0;i<n;i++){const u=-side.length/2+.15+step*(i+.5),ww=Math.min(1.1+rand()*.12,step*.62);
        if(f===0&&((entrance==='front'&&side.z===-d/2&&side.axis==='x')||(entrance==='left'&&side.x===-w/2&&side.axis==='z'))&&Math.abs(u)<ww/2+.65)continue;
        list.push({u,w:ww,h:Math.min(1.25,h-.95),bottom:.9,kind:'window'});
      }
      if(f===0&&((entrance==='front'&&side.z===-d/2&&side.axis==='x')||(entrance==='left'&&side.x===-w/2&&side.axis==='z')))list.push({u:0,w:1,h:Math.min(2.15,h-.2),bottom:0,kind:'door'});
      wall(batch,openings,side.x,side.z,side.axis,y+.12,h-.12,side.length,t,style,list,details,detail,damage,rand);
      if(detail>0&&damage===0){
        // pilasters and drip caps at corner seams and lintel band above apertures
        for(const offset of [-side.length/2+.10,side.length/2-.10]){
          const px=side.x+(side.axis==='x'?offset:0),pz=side.z+(side.axis==='z'?offset:0);
          batch.box(px,y+.12,pz,.19,h-.12,.23,'trim');
        }
        if(side.axis==='x')batch.box(side.x,y+h-.20,side.z,side.length,.11,.26,'trim');
        else batch.box(side.x,y+h-.20,side.z,.26,.11,side.length,'trim');
      }
    }
    if(damage===0&&!cutaway)slab(y+h-.1,.1,'frame',.045);
  }
  if(detail>0&&damage===0&&w>=5&&entrance==='front'){
    const front=-d/2;
    batch.box(0,-.08,front-.44,1.75,.18,.7,'foundation');
    batch.box(0,-.13,front-.88,1.93,.14,.38,'stone');
    for(const x of [-.78,.78]){
      batch.box(x,.10,front-.25,.13,2.12,.14,'trim');
      batch.box(x,.10,front-.25,.22,.12,.2,'foundation');
      batch.box(x,2.12,front-.25,.22,.10,.2,'frame');
    }
    batch.box(0,2.22,front-.34,1.9,.14,.65,'roofTrim');
    if(detail>1){
      for(const x of [-.7,.7])batch.beam([x,1.83,front-.10],[x,2.23,front-.56],.09,.08,'darkWood');
      batch.box(.83,1.55,front-.13,.11,.22,.10,'metal');
      batch.box(.83,1.57,front-.20,.08,.13,.07,'glass');
    }
  }
  const top=floors*h,over=.38,wx=w/2+over,dz=d/2+over,rise=Math.min(w,d)*pitch/2;
  if(damage>0){
    // Seeded rubble clusters against the outer wall; keep original doorway clear.
    for(let i=0;i<Math.ceil(damage*20);i++){const x=(rand()-.5)*w*.86,z=(rand()>.5?1:-1)*(d/2-.24),r=.18+rand()*.25;if(Math.abs(x)<.8&&z<0)continue;batch.box(x,0,z,r,.12+rand()*.25,r*.7,'rubble');}
  }else if(cutaway){ /* leave roof off for interior editing */ }else if(roof==='flat'){
    slab(top,.18,'roof',.2);
    if(detail>0)for(let i=0;i<poly.length;i++){const a=poly[i],c=poly[(i+1)%poly.length];batch.beam([a[0],top+.27,a[1]],[c[0],top+.27,c[1]],.18,.20,'roofTrim');}
  }
  else {
    const ridge=roof==='hip'?Math.max(0,dz-wx*.65):dz;
    const verts=[[-wx,top,-dz],[wx,top,-dz],[wx,top,dz],[-wx,top,dz],[0,top+rise,-ridge],[0,top+rise,ridge]];
    batch.polygon(verts,ridge<1e-6?[[0,4,1],[1,4,2],[2,4,3],[3,4,0],[0,1,2,3]]:[[0,4,1],[1,4,5,2],[2,5,3],[3,5,4,0],[0,1,2,3]],'roof');
    if(detail>0){
      for(const [a,c] of [[0,1],[1,2],[2,3],[3,0],[0,4],[1,4],[2,5],[3,5],[4,5]])batch.beam(verts[a].map((v,i)=>i===1?v+.035:v),verts[c].map((v,i)=>i===1?v+.035:v),.085,.11,'roofTrim');
      if(roof==='gable'){
        // Raked raised seam tiles follow the slope, not horizontal floating beams.
        const count=Math.min(36,Math.max(4,Math.ceil((2*dz)/.68)));
        for(let i=1;i<count;i++){
          let zz=-dz+i*(2*dz/count);
          batch.beam([-wx,top+.045,zz],[0,top+rise+.045,zz],.048,.075,'shingle');
          batch.beam([0,top+rise+.045,zz],[wx,top+.045,zz],.048,.075,'shingle');
          details.roofBattens+=2;
        }
      }
      if(detail>1&&w>=6&&d>=6){let cx=w*.18,cz=d*.18,cy=top+rise*(1-Math.abs(cx)/wx);
        batch.box(cx,cy-.1,cz,.68,.85,.62,style);batch.box(cx,cy+.72,cz,.84,.11,.78,'trim');batch.box(cx,cy+.84,cz,.38,.13,.36,'darkWood');
      }
    }
  }
  return {parts:batch.parts(),metadata:{kind:'building',floors,width:w,depth:d,style,roof,footprint:poly,openings,details,seed}};
}
export function generateStairs(params={},signal){let w=bounded(params.width,1.2,.6,10,'Width'),h=bounded(params.height,3,.2,12,'Height'),r=bounded(params.run,4,.4,30,'Run'),n=bounded(params.steps,14,2,80,'Steps',true);let b=new MeshBatch();for(let i=0;i<n;i++){abort(signal);b.box(0,0,(i+.5)*r/n,w,h*(i+1)/n,r/n,'stone');}return{parts:b.parts(),metadata:{kind:'stairs',rise:h/n,tread:r/n,steps:n}}}
// Original bounded deterministic grid layout with central corridor and clear doorways.
// Seeded bounded search over recursive rectangular partitions. Adjacency
// constraints are satisfied by real shared-wall doors, not semantic labels.
export function generateConstraintPlan(params={},seed=0,signal){
  const w=bounded(params.width,16,8,64,'Width'),d=bounded(params.depth,12,8,64,'Depth'),count=bounded(params.rooms,5,2,16,'Rooms',true),min=bounded(params.minRoomSize,3,2.5,12,'Minimum room size'),area=bounded(params.minRoomArea,10,6,100,'Minimum room area'),doorWidth=bounded(params.doorWidth,.95,.9,1.4,'Door width'),req=params.requiredAdjacency??[];
  if(!Array.isArray(req)||req.length>120||req.some(e=>!Array.isArray(e)||e.length!==2||e.some(x=>!Number.isInteger(x)||x<0||x>=count)||e[0]===e[1]))throw Error('Invalid adjacency constraint');
  if(w*d<area*count||w<min||d<min)throw Error('Room area constraints are unsatisfiable');
  const rnd=random(seed),thick=.12,wallH=2.7,material=params.style==='dungeon'?'stone':params.style==='horror'?'wood':'plaster',tol=1e-7;
  const shared=(a,b)=>{
    if(Math.abs(a.x1-b.x0)<tol||Math.abs(b.x1-a.x0)<tol){const v=Math.abs(a.x1-b.x0)<tol?a.x1:b.x1,l=Math.max(a.z0,b.z0),r=Math.min(a.z1,b.z1);if(r-l>tol)return {axis:'z',v,l,r};}
    if(Math.abs(a.z1-b.z0)<tol||Math.abs(b.z1-a.z0)<tol){const v=Math.abs(a.z1-b.z0)<tol?a.z1:b.z1,l=Math.max(a.x0,b.x0),r=Math.min(a.x1,b.x1);if(r-l>tol)return {axis:'x',v,l,r};}
    return null;
  };
  let rooms,edges,attempts=0;
  for(;attempts<256;attempts++){
    abort(signal);
    let r=[{x0:-w/2,x1:w/2,z0:-d/2,z1:d/2}],failed=false;
    while(r.length<count){
      const options=[];
      for(let i=0;i<r.length;i++){const q=r[i],W=q.x1-q.x0,D=q.z1-q.z0;
        if(W>=2*Math.max(min,area/D))options.push([i,'x',Math.max(min,area/D),W]);
        if(D>=2*Math.max(min,area/W))options.push([i,'z',Math.max(min,area/W),D]);
      }
      if(!options.length){failed=true;break;}
      const [i,axis,low,extent]=options[Math.floor(rnd()*options.length)],q=r[i],cut=low+(extent-2*low)*(.18+.64*rnd());
      const a={...q},b={...q};if(axis==='x')a.x1=b.x0=q.x0+cut;else a.z1=b.z0=q.z0+cut;r.splice(i,1,a,b);
    }
    if(failed)continue;
    let e=[];for(let i=0;i<r.length;i++)for(let j=0;j<i;j++){const s=shared(r[i],r[j]);if(s)e.push({...s,a:j,b:i});}
    const eligible=e.filter(s=>s.r-s.l>=doorWidth+.32),match=(a,b)=>eligible.find(s=>s.a===Math.min(a,b)&&s.b===Math.max(a,b));
    if(req.some(([a,b])=>!match(a,b)))continue;
    // Required edges + a spanning set establish actual graph connectivity.
    const connected=new Set([0]),doorEdges=new Set(req.map(([a,b])=>match(a,b)));
    while(connected.size<count){const options=eligible.filter(s=>connected.has(s.a)!==connected.has(s.b));if(!options.length)break;const s=options[Math.floor(rnd()*options.length)];connected.add(s.a);connected.add(s.b);doorEdges.add(s);}
    if(connected.size<count)continue;
    rooms=r.map((q,i)=>({...q,id:i}));edges=e.map(s=>({...s,door:doorEdges.has(s)}));break;
  }
  if(!rooms)throw Error('Room adjacency constraints unsatisfiable within 256 partition attempts');
  const batch=new MeshBatch(),doors=[],furniture=[],walls=[];
  const wall=(axis,v,l,r)=>{if(r-l<1e-7)return;walls.push({axis,v,l,r});if(axis==='x')batch.box((l+r)/2,0,v,r-l,wallH,thick,material);else batch.box(v,0,(l+r)/2,thick,wallH,r-l,material);};
  function opening(s,room,connects){
    const pos=(s.l+s.r)/2,a=pos-doorWidth/2,b=pos+doorWidth/2;
    wall(s.axis,s.v,s.l,a);wall(s.axis,s.v,b,s.r);
    if(s.axis==='x')batch.box(pos,2.12,s.v,doorWidth,wallH-2.12,thick,material);else batch.box(s.v,2.12,pos,thick,wallH-2.12,doorWidth,material);
    doors.push({room,connects,x:s.axis==='x'?pos:s.v,z:s.axis==='x'?s.v:pos,width:doorWidth});
  }
  batch.box(0,-.15,0,w,.15,d,'floor');
  for(const s of edges){if(s.door)opening(s,s.a,s.b);else wall(s.axis,s.v,s.l,s.r);}
  const entry=rooms.find(r=>Math.abs(r.x0+w/2)<tol);
  opening({axis:'z',v:-w/2,l:entry.z0,r:entry.z1},entry.id,'outside');
  wall('z',-w/2,-d/2,entry.z0);wall('z',-w/2,entry.z1,d/2);wall('z',w/2,-d/2,d/2);wall('x',-d/2,-w/2,w/2);wall('x',d/2,-w/2,w/2);
  if(params.furnished!==false)for(const r of rooms){
    let fw=.65,fd=.45;
    const candidates=[[r.x0+.62,r.z0+.55],[r.x1-.62,r.z0+.55],[r.x0+.62,r.z1-.55],[r.x1-.62,r.z1-.55]];
    const p=candidates.find(([x,z])=>doors.every(q=>Math.hypot(x-q.x,z-q.z)>1.1));if(!p)continue;
    furniture.push({room:r.id,kind:'table',x:p[0],z:p[1],width:fw,depth:fd});
    for(const dx of [-.25,.25])for(const dz of [-.16,.16])batch.box(p[0]+dx,0,p[1]+dz,.07,.65,.07,'wood');
    batch.box(p[0],.65,p[1],fw,.07,fd,'darkWood');
  }
  // Independent floor navigability check with expanded wall/furniture collision.
  const radius=.26,step=.16,cols=Math.ceil(w/step),rows=Math.ceil(d/step),blocked=new Uint8Array(cols*rows),seen=new Uint8Array(cols*rows);
  const xy=i=>[-w/2+(i%cols+.5)*w/cols,-d/2+(Math.floor(i/cols)+.5)*d/rows];
  for(let i=0;i<blocked.length;i++){const [x,z]=xy(i);
    if(walls.some(s=>{const t=s.axis==='x'?x:z,n=s.axis==='x'?z:x;return Math.hypot(n-s.v,Math.max(0,s.l-t,t-s.r))<radius+thick/2;} )||furniture.some(a=>Math.abs(x-a.x)<a.width/2+radius&&Math.abs(z-a.z)<a.depth/2+radius))blocked[i]=1;
  }
  const ent=doors.at(-1),ix=Math.floor((ent.x+w/2+.4)/w*cols),iz=Math.floor((ent.z+d/2)/d*rows),start=iz*cols+ix;
  if(blocked[start])throw Error('Entry clearance blocked');
  const queue=[start];seen[start]=1;
  for(let k=0;k<queue.length;k++){const i=queue[k],x=i%cols,z=Math.floor(i/cols);for(const j of [x>0?i-1:-1,x<cols-1?i+1:-1,z>0?i-cols:-1,z<rows-1?i+cols:-1])if(j>=0&&!seen[j]&&!blocked[j]){seen[j]=1;queue.push(j)}}
  const touched=new Set();for(const i of queue){const [x,z]=xy(i);const r=rooms.find(r=>x>r.x0+radius&&x<r.x1-radius&&z>r.z0+radius&&z<r.z1-radius);if(r)touched.add(r.id);}
  const unreachable=rooms.filter(r=>!touched.has(r.id)).map(r=>r.id);
  if(unreachable.length)throw Error('Partition fails independent room clearance check');
  return{parts:batch.parts(),metadata:{kind:'floorPlan',layout:'constraint',seed,rooms,doors,furniture,requiredAdjacency:req,attempts:attempts+1,walkability:{checked:true,unreachable,accessibleCells:queue.length,radius,resolution:step}}};
}
export function generateFloorPlan(params={},seed=0,signal){
  if(params.layout==='constraint')return generateConstraintPlan(params,seed,signal);
  let w=bounded(params.width,14,8,64,'Width'),d=bounded(params.depth,10,8,64,'Depth'),n=bounded(params.rooms,4,2,20,'Room count',true);
  let style=params.style??'house';if(!['house','horror','dungeon','office'].includes(style))throw Error('Unknown floor plan style');
  const furnished=params.furnished!==false,rand=random(seed),b=new MeshBatch(),rooms=[],doors=[],furniture=[],corridor=bounded(params.corridorWidth,1.6,1.2,3,'Corridor width'),t=.12,h=2.7;
  const layout=params.layout??'corridor',shell=params.shell===true;
  if(!['corridor','staggered'].includes(layout))throw Error('Unknown interior layout');
  const roomD=(d-corridor)/2,material=style==='dungeon'?'stone':style==='horror'?'wood':'plaster';
  if(!shell)b.box(0,-.15,0,w,.15,d,'floor');
  for(let row=0;row<2;row++){
    const count=row?Math.floor(n/2):Math.ceil(n/2);
    if(w/count<2.4)throw Error('Rooms too narrow for entrances');
    let x=-w/2,outerX=x;
    for(let i=0;i<count;i++){
      abort(signal);
      const remaining=count-i,span=remaining===1?w/2-x:Math.max(2.4,Math.min(w/2-x-2.4*(remaining-1),(w/2-x)/remaining*(.85+.3*rand())));
      const z0=row?corridor/2:-d/2,z1=z0+roomD,x1=x+span,outerX1=remaining===1?x1:layout==='staggered'?x1+(rand()-.5)*Math.min(.65,span*.2):x1,id='room-'+row+'-'+i,doorX=x+span/2,doorW=.9,zDoor=row?z0:z1;
      const polygon=row?[[x,z0],[x1,z0],[outerX1,z1],[outerX,z1]]:[[outerX,z0],[outerX1,z0],[x1,z1],[x,z1]];
      rooms.push({id,x0:x,x1,z0,z1,polygon});doors.push({room:id,x:doorX,z:zDoor,width:doorW,connects:'corridor'});
      const left=doorX-doorW/2-x,right=x1-doorX-doorW/2;
      b.box(x+left/2,0,zDoor,left,h,t,material);b.box(x1-right/2,0,zDoor,right,h,t,material);b.box(doorX,2.1,zDoor,doorW,h-2.1,t,material);
      const outerZ=row?z1:z0,innerZ=zDoor;
      if(!shell)b.box((outerX+outerX1)/2,0,outerZ,outerX1-outerX,h,t,material);
      if(i===0&&!shell)b.box(x,0,(z0+z1)/2,t,h,roomD,material);
      if(!shell||i<count-1){
        // Upright angled partition, no floating beam. Rotate a rectangular cuboid about Y.
        const dx=outerX1-x1,dz=outerZ-innerZ,len=Math.hypot(dx,dz),nx=-dz/len*t/2,nz=dx/len*t/2;
        b.polygon([[x1+nx,0,innerZ+nz],[outerX1+nx,0,outerZ+nz],[outerX1-nx,0,outerZ-nz],[x1-nx,0,innerZ-nz],[x1+nx,h,innerZ+nz],[outerX1+nx,h,outerZ+nz],[outerX1-nx,h,outerZ-nz],[x1-nx,h,innerZ-nz]],[[0,1,2,3],[4,7,6,5],[0,4,5,1],[1,5,6,2],[2,6,7,3],[3,7,4,0]],material);
      }
      if(furnished){
        const choices=style==='office'?['desk','bookcase','table']:style==='dungeon'?['chest','table','barrel']:['bed','table','bookcase','sofa','desk','chest'],kind=choices[(rooms.length-1)%choices.length];
        let fw=Math.min(kind==='sofa'?1.7:1.2,span*.40),fd=Math.min(kind==='bed'?2:kind==='bookcase'?.48:1,roomD*.40),fx=Math.max(x,outerX)+fw/2+.25,fz=row?z1-fd/2-.25:z0+fd/2+.25;
        furniture.push({id:'furn-'+id,room:id,x:fx,z:fz,width:fw,depth:fd});
        furniture.at(-1).kind=kind;
        if(kind==='desk'||kind==='table'){
          for(const xx of [-1,1])for(const zz of [-1,1])b.box(fx+xx*(fw/2-.075),0,fz+zz*(fd/2-.075),.1,.65,.1,'wood');
          b.box(fx,.65,fz,fw,.08,fd,'wood');
        }else if(kind==='bed'){
          b.box(fx,.0,fz,fw,.18,fd,'wood');b.box(fx,.18,fz,fw-.08,.14,fd-.08,'carpet');b.box(fx,.32,fz-fd*.27,fw*.74,.085,fd*.25,'plaster');b.box(fx,0,fz-fd/2+.05,fw,.65,.1,'wood');
        }else if(kind==='bookcase'){
          b.box(fx-fw/2+.055,0,fz,.11,1.85,fd,'wood');b.box(fx+fw/2-.055,0,fz,.11,1.85,fd,'wood');
          b.box(fx,0,fz-fd/2+.025,fw,1.85,.05,'darkWood');
          for(let shelf=0;shelf<4;shelf++){
            b.box(fx,.06+shelf*.43,fz,fw,.06,fd,'wood');
            for(let k=0;k<5;k++){const bw=(fw-.25)/5,xx=fx-fw/2+.16+k*bw;
              b.box(xx,.12+shelf*.43,fz,bw*.75,.24+rand()*.09,fd*.6,k%2?'linen':'darkWood');}
          }
          b.box(fx,1.78,fz,fw,.07,fd,'wood');
        }else if(kind==='sofa'){
          b.box(fx,0,fz,fw,.34,fd,'darkWood');b.box(fx,.34,fz,fw-.2,.21,fd-.13,'carpet');
          b.box(fx,.34,fz-fd/2+.07,fw,.65,.14,'carpet');
          for(let side of [-1,1])b.box(fx+side*(fw/2-.085),.34,fz,.17,.38,fd,'carpet');
        }else if(kind==='barrel'){
          for(let side=0;side<8;side++){
            let a=side*Math.PI/4,c=(side+1)*Math.PI/4;
            let v=[[fx+Math.cos(a)*fw*.45,0,fz+Math.sin(a)*fd*.45],[fx+Math.cos(c)*fw*.45,0,fz+Math.sin(c)*fd*.45],[fx+Math.cos(c)*fw*.45,.75,fz+Math.sin(c)*fd*.45],[fx+Math.cos(a)*fw*.45,.75,fz+Math.sin(a)*fd*.45]];
            b.polygon(v,[[0,3,2,1]],'wood');
          }
        }else{b.box(fx,0,fz,fw,.5,fd,'wood');b.box(fx,.5,fz,fw,.07,fd,'frame');b.box(fx,.32,fz+fd/2,.12,.12,.05,'metal');}
      }
      x=x1;outerX=outerX1;
    }
  }
  if(!shell)b.box(w/2,0,0,t,h,corridor,material);
  // Independent occupancy flood-fill for .28m agent radius on .20m cells. Door apertures
  // are treated as the only connection between a room and its corridor.
  const grid=.20,cols=Math.ceil(w/grid),rows=Math.ceil(d/grid),blocked=new Uint8Array(cols*rows),seen=new Uint8Array(cols*rows),radius=.28;
  const point=(ix,iz)=>[-w/2+(ix+.5)*w/cols,-d/2+(iz+.5)*d/rows];
  for(let iz=0;iz<rows;iz++)for(let ix=0;ix<cols;ix++){
    let [px,pz]=point(ix,iz),i=iz*cols+ix;
    if(Math.abs(px)>w/2-radius||Math.abs(pz)>d/2-radius){blocked[i]=1;continue;}
    if(Math.abs(Math.abs(pz)-corridor/2)<radius+t/2&&!doors.some(a=>Math.abs(a.z-pz)<radius+t/2&&Math.abs(a.x-px)<a.width/2-radius)){blocked[i]=1;continue;}
    for(const r of rooms)if(pz>=r.z0&&pz<=r.z1){let v=(pz-r.z0)/(r.z1-r.z0),l=r.polygon[0][0]*(1-v)+r.polygon[3][0]*v,rr=r.polygon[1][0]*(1-v)+r.polygon[2][0]*v;if(Math.abs(px-l)<radius+t/2||Math.abs(px-rr)<radius+t/2){blocked[i]=1;break;}}
    if(blocked[i])continue;
    if(furniture.some(f=>Math.abs(px-f.x)<f.width/2+radius&&Math.abs(pz-f.z)<f.depth/2+radius))blocked[i]=1;
  }
  let entry=Math.floor(rows/2)*cols+Math.floor(cols/2),queue=[entry];if(blocked[entry])throw Error('Corridor entry is blocked');seen[entry]=1;
  for(let head=0;head<queue.length;head++){
    const i=queue[head],x=i%cols,z=Math.floor(i/cols);
    for(const j of [x>0?i-1:-1,x<cols-1?i+1:-1,z>0?i-cols:-1,z<rows-1?i+cols:-1])if(j>=0&&!blocked[j]&&!seen[j]){seen[j]=1;queue.push(j);}
  }
  const unreachable=rooms.filter(r=>!queue.some(i=>{const [x,z]=point(i%cols,Math.floor(i/cols));const v=(z-r.z0)/(r.z1-r.z0),l=r.polygon[0][0]*(1-v)+r.polygon[3][0]*v,rr=r.polygon[1][0]*(1-v)+r.polygon[2][0]*v;return x>l+radius&&x<rr-radius&&z>r.z0+radius&&z<r.z1-radius})).map(r=>r.id);
  if(unreachable.length)throw Error('Layout clearance leaves unreachable rooms: '+unreachable.join(','));
  return{parts:b.parts(),metadata:{kind:'floorPlan',seed,style,rooms,doors,furniture,corridor:{x0:-w/2,x1:w/2,z0:-corridor/2,z1:corridor/2},walkable:true,walkability:{checked:true,resolution:grid,radius,unreachable,accessibleCells:queue.length}}};
}
export const layoutNodes={floorPlan:{inputs:{},outputs:{geometry:'geometry'},defaults:{width:14,depth:10,rooms:4,style:'house',furnished:true,corridorWidth:1.6,layout:'corridor',minRoomSize:3,minRoomArea:10,doorWidth:.95,requiredAdjacency:[]},run:({params,seed,signal})=>({geometry:generateFloorPlan(params,seed,signal)})}};

// Original spline strip roads and seeded grid parcel generation, no map-data dependencies.
function terrainSample(terrain,x,z,y){
  if(!terrain)return y;
  const {width,height=width,size,heights}=terrain,spacing=terrain.spacing??size/(width-1),origin=terrain.origin??[-size/2,-size/2];
  if(!Number.isInteger(width)||width<2||!Number.isInteger(height)||height<2||!Number.isFinite(spacing)||spacing<=0||!Array.isArray(origin)||origin.length!==2||!origin.every(Number.isFinite)||heights?.length!==width*height)throw Error('Invalid terrain data');
  const u=(x-origin[0])/spacing,v=(z-origin[1])/spacing;
  if(u<0||v<0||u>width-1||v>height-1)throw Error('Road extends outside terrain coverage');
  const i=Math.min(width-2,Math.floor(u)),j=Math.min(height-2,Math.floor(v)),s=u-i,t=v-j;
  let a=heights[j*width+i]*(1-s)+heights[j*width+i+1]*s,b=heights[(j+1)*width+i]*(1-s)+heights[(j+1)*width+i+1]*s;
  return a*(1-t)+b*t;
}
function curve(points,steps){
  const out=[];
  for(let k=0;k<points.length-1;k++){
    const a=points[Math.max(0,k-1)],b=points[k],c=points[k+1],d=points[Math.min(points.length-1,k+2)];
    for(let j=0;j<steps;j++){const t=j/steps;out.push(b.map((v,i)=>.5*(2*v+(-a[i]+c[i])*t+(2*a[i]-5*v+4*c[i]-d[i])*t*t+(-a[i]+3*v-3*c[i]+d[i])*t*t*t)))}
  }
  out.push(points.at(-1));return out;
}
export function generateRoad(params={},terrain,signal){
  let w=bounded(params.width,6,1,24,'Road width'),sw=bounded(params.sidewalk,1,0,6,'Sidewalk width'),lanes=bounded(params.lanes,2,1,8,'Lanes',true),p=params.points??[[-12,0,-10],[-3,0,-2],[5,0,1],[12,0,8]];
  if(!Array.isArray(p)||p.length<2||p.length>80||p.some(x=>!Array.isArray(x)||x.length!==3||x.some(y=>!Number.isFinite(y)||Math.abs(y)>10000)))throw Error('Invalid road path');
  for(let i=1;i<p.length;i++)if(Math.hypot(p[i][0]-p[i-1][0],p[i][2]-p[i-1][2])<.05)throw Error('Road path has duplicate horizontal points');
  const center=curve(p,8),b=new MeshBatch();
  function offset(i,d,lift){let pt=center[i],prev=center[Math.max(0,i-1)],next=center[Math.min(center.length-1,i+1)],dx=next[0]-prev[0],dz=next[2]-prev[2],len=Math.hypot(dx,dz);if(len<1e-6)throw Error('Road spline reversal');let x=pt[0]+dz*d/len,z=pt[2]-dx*d/len;return [x,terrainSample(terrain,x,z,pt[1])+lift,z];}
  const strip=(i,left,right,lift,material)=>{
    const q=[offset(i,left,lift),offset(i+1,left,lift),offset(i+1,right,lift),offset(i,right,lift)];
    const turn=(a,b,c)=>(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]);
    if(turn(q[0],q[1],q[2])<=0||turn(q[0],q[2],q[3])<=0)throw Error('Road width exceeds curvature radius');
    b.polygon(q,[[0,1,2,3]],material);
  };
  for(let i=0;i<center.length-1;i++){abort(signal);strip(i,-w/2,w/2,.025,'road');if(sw){strip(i,-w/2-sw,-w/2,.13,'sidewalk');strip(i,w/2,w/2+sw,.13,'sidewalk')}if(i%4<2)for(let j=1;j<lanes;j++){const v=-w/2+j*w/lanes;strip(i,v-.035,v+.035,.035,'marking');}}
  return{parts:b.parts(),metadata:{kind:'road',lanes,width:w,sidewalk:sw,centerline:center}};
}
// General planar polyline road network. Split every crossing before tessellation;
// construct one convex junction patch per multi-edge vertex, then terminate each
// approach on its supporting chord so opaque road polygons do not overlap.
export function generateRoadNetwork(params={},terrain,signal){
  const width=bounded(params.width,4,1,18,'Road width'),sw=bounded(params.sidewalk,.8,0,4,'Sidewalk width'),lanes=bounded(params.lanes,2,1,8,'Lanes',true),half=width/2+sw;
  const paths=params.paths??[[[-14,0,-6],[14,0,6]],[[4,0,-14],[-4,0,14]]];
  if(!Array.isArray(paths)||!paths.length||paths.length>32||paths.some(p=>!Array.isArray(p)||p.length<2||p.length>65||p.some(v=>!Array.isArray(v)||v.length!==3||v.some(n=>!Number.isFinite(n)||Math.abs(n)>10000))))throw Error('Invalid road network paths');
  const segments=[];for(let p=0;p<paths.length;p++)for(let i=1;i<paths[p].length;i++){
    const a=paths[p][i-1],b=paths[p][i],x=b[0]-a[0],z=b[2]-a[2],len=Math.hypot(x,z);
    if(len<.1)throw Error('Road network duplicate or short segment');
    segments.push({a,b,x,z,len,cuts:[0,1]});if(segments.length>128)throw Error('Road network segment budget exceeded');
  }
  const cross=(ax,az,bx,bz)=>ax*bz-az*bx,clip=t=>Math.max(0,Math.min(1,t)),at=(s,t)=>s.a.map((a,i)=>a+(s.b[i]-a)*t);
  function pointSeg(x,z,s){const t=clip(((x-s.a[0])*s.x+(z-s.a[2])*s.z)/(s.len*s.len));return Math.hypot(x-s.a[0]-s.x*t,z-s.a[2]-s.z*t);}
  const eps=1e-8;
  for(let i=0;i<segments.length;i++){abort(signal);const a=segments[i];for(let j=i+1;j<segments.length;j++){
    const b=segments[j],dx=b.a[0]-a.a[0],dz=b.a[2]-a.a[2],den=cross(a.x,a.z,b.x,b.z);
    if(Math.abs(den)<eps*a.len*b.len){
      if(Math.abs(cross(dx,dz,a.x,a.z))<eps*a.len){
        let t=((dx)*a.x+dz*a.z)/(a.len*a.len),u=t+(b.x*a.x+b.z*a.z)/(a.len*a.len);
        if(Math.min(1,Math.max(t,u))-Math.max(0,Math.min(t,u))>eps)throw Error('Collinear roads overlap; merge the paths first');
        const d=Math.min(...[a.a,a.b].flatMap(p=>[b.a,b.b].map(q=>Math.hypot(p[0]-q[0],p[2]-q[2]))));
        if(d<eps)continue;
      }
    }else{
      const ta=cross(dx,dz,b.x,b.z)/den,tb=cross(dx,dz,a.x,a.z)/den;
      if(ta>=-eps&&ta<=1+eps&&tb>=-eps&&tb<=1+eps){
        const pa=at(a,clip(ta)),pb=at(b,clip(tb));
        if(!terrain&&Math.abs(pa[1]-pb[1])>.05)throw Error('Grade-separated road crossing is unsupported');
        a.cuts.push(clip(ta));b.cuts.push(clip(tb));continue;
      }
    }
    const dist=Math.min(pointSeg(a.a[0],a.a[2],b),pointSeg(a.b[0],a.b[2],b),pointSeg(b.a[0],b.a[2],a),pointSeg(b.b[0],b.b[2],a));
    if(dist<2*half-.0001)throw Error('Road clearance too small for separate streets');
  }}
  const nodes=[],keys=new Map(),streets=[],edgeKeys=new Set();
  function node(p){
    const k=Math.round(p[0]*1e6)+':'+Math.round(p[2]*1e6);
    if(keys.has(k)){const n=keys.get(k);if(!terrain&&Math.abs(n.y-p[1])>.05)throw Error('Grade-separated road endpoint unsupported');return n;}
    const n={id:'junction-'+nodes.length,x:Math.round(p[0]*1e6)/1e6,z:Math.round(p[2]*1e6)/1e6,y:p[1],edges:[],radius:0};keys.set(k,n);nodes.push(n);return n;
  }
  for(const s of segments){
    const cuts=s.cuts.sort((a,b)=>a-b).filter((t,i,a)=>i===0||t-a[i-1]>eps);
    for(let i=1;i<cuts.length;i++){
      const a=node(at(s,cuts[i-1])),b=node(at(s,cuts[i])),key=[a.id,b.id].sort().join(':');
      if(a===b||edgeKeys.has(key))throw Error('Duplicate split street');edgeKeys.add(key);
      const len=Math.hypot(b.x-a.x,b.z-a.z);if(len<.1)throw Error('Intersection splits road into too-short segments');
      const e={id:'street-'+streets.length,from:a.id,to:b.id,a,b,len,ux:(b.x-a.x)/len,uz:(b.z-a.z)/len};streets.push(e);
      a.edges.push({e,ux:e.ux,uz:e.uz});b.edges.push({e,ux:-e.ux,uz:-e.uz});
    }
  }
  // Tangent-line cut at shared chord. For all acute approach angles, a longer
  // trim is required to make both bands disjoint from the neighboring approach.
  for(const n of nodes){
    if(n.edges.length<2)continue;
    let min=Math.PI;
    for(let i=0;i<n.edges.length;i++)for(let j=0;j<i;j++){const a=n.edges[i],b=n.edges[j];min=Math.min(min,Math.acos(Math.max(-1,Math.min(1,a.ux*b.ux+a.uz*b.uz))));}
    if(min<Math.PI/12)throw Error('Road junction angle must be at least 15 degrees');
    n.radius=Math.max(half,half/Math.tan(min/2)+.001);
  }
  const batch=new MeshBatch(),height=(x,z,y)=>terrainSample(terrain,x,z,y),pts=(x,z,y,lift)=>[x,height(x,z,y)+lift,z];
  // Convex hull of approach chord endpoints in junction plane.
  function hull(points){
    const sorted=points.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]),lo=[],hi=[];
    for(const p of sorted){while(lo.length>=2&&orient2(lo.at(-2),lo.at(-1),p)<=1e-10)lo.pop();lo.push(p)}
    for(const p of sorted.slice().reverse()){while(hi.length>=2&&orient2(hi.at(-2),hi.at(-1),p)<=1e-10)hi.pop();hi.push(p)}
    return lo.slice(0,-1).concat(hi.slice(0,-1));
  }
  for(const n of nodes){
    abort(signal);if(n.radius===0)continue;
    const corners=n.edges.flatMap(e=>[-half,half].map(s=>[n.x+e.ux*n.radius-e.uz*s,n.z+e.uz*n.radius+e.ux*s]));
    const polygon=hull(corners);if(polygon.length<3)throw Error('Degenerate junction polygon');
    const verts=polygon.map(p=>pts(p[0],p[1],n.y,.035));
    batch.polygon(verts,[Array.from({length:verts.length},(_,i)=>verts.length-1-i)],'road');
    n.polygon=polygon;
  }
  for(const e of streets){
    abort(signal);const {a,b,len,ux,uz}=e,start=a.radius,end=len-b.radius,span=end-start;
    if(span<.25)throw Error('Road segment too short for junction clearances');
    const count=Math.max(1,Math.ceil(span/2));
    const liftSide=t=>sw===0?0:Math.min(.085,(start>0?t-start:1)*.085,(b.radius>0?end-t:1)*.085);
    const v=(t,side,lift)=>pts(a.x+ux*t-uz*side,a.z+uz*t+ux*side,a.y+(b.y-a.y)*t/len,lift);
    const strip=(t0,t1,l,r,mat,raise0,raise1)=>batch.polygon([v(t0,l,raise0),v(t1,l,raise1),v(t1,r,raise1),v(t0,r,raise0)],[[0,3,2,1]],mat);
    for(let i=0;i<count;i++){
      const t0=start+span*i/count,t1=start+span*(i+1)/count;
      strip(t0,t1,-width/2,width/2,'road',.035,.035);
      if(sw){strip(t0,t1,-half,-width/2,'sidewalk',.035+liftSide(t0),.035+liftSide(t1));strip(t0,t1,width/2,half,'sidewalk',.035+liftSide(t0),.035+liftSide(t1));}
      if(i%3!==2)for(let k=1;k<lanes;k++){const m=-width/2+k*width/lanes;strip(t0,t1,m-.025,m+.025,'marking',.045,.045);}
    }
  }
  // Reject junction patch overlap and approach proximity to nonincident junctions.
  // Conservative circumscribed radii avoid silent geometry collisions.
  for(let i=0;i<nodes.length;i++)for(let j=0;j<i;j++){
    const a=nodes[i],b=nodes[j];if(streets.some(e=>e.a===a&&e.b===b||e.a===b&&e.b===a))continue;
    const ra=a.radius?Math.hypot(a.radius,half):0,rb=b.radius?Math.hypot(b.radius,half):0;
    if(ra+rb>0&&Math.hypot(a.x-b.x,a.z-b.z)<ra+rb-.001)throw Error('Separate junction clearances overlap');
  }
  const visited=new Set();let components=0;
  for(const n of nodes){if(visited.has(n.id))continue;components++;const q=[n];visited.add(n.id);for(let i=0;i<q.length;i++)for(const {e} of q[i].edges){const other=e.a===q[i]?e.b:e.a;if(!visited.has(other.id)){visited.add(other.id);q.push(other)}}}
  return{parts:batch.parts(),metadata:{kind:'roadNetwork',width,sidewalk:sw,lanes,components,junctions:nodes.map(n=>({id:n.id,x:n.x,z:n.z,y:height(n.x,n.z,n.y),degree:n.edges.length,radius:n.radius,polygon:n.polygon??[]})),streets:streets.map(e=>({id:e.id,from:e.from,to:e.to,length:e.len}))}};
}
// Radial network uses shared junction disks; approach strips stop at disk chords.
function radialCity(params,seed,signal){
  const rings=bounded(params.blocks,2,1,5,'Rings',true),spacing=bounded(params.blockSize,24,18,80,'Ring spacing'),roadWidth=bounded(params.roadWidth,4,2,10,'Road width'),density=bounded(params.density,.75,0,1,'Density'),lod=bounded(params.lod,1,0,2,'LOD',true),spokes=bounded(params.spokes,8,5,12,'Street spokes',true);
  if(params.chunkX>=0||params.chunkZ>=0)throw Error('Radial network is a bounded whole model; chunking currently grid only');
  if(spacing-roadWidth<10)throw Error('Ring spacing too small for detached parcels');
  const batch=new MeshBatch(150000),junctions=[{id:'hub',x:0,z:0}],streets=[],parcels=[],rand=random(seed),angle0=rand()*Math.PI*2;
  const theta=i=>angle0+2*Math.PI*i/spokes;
  const pos=(r,i)=>({id:'ring-'+r+'-'+(i%spokes),x:Math.cos(theta(i))*r*spacing,z:Math.sin(theta(i))*r*spacing});
  for(let r=1;r<=rings;r++)for(let i=0;i<spokes;i++)junctions.push(pos(r,i));
  const sw=.8,rad=(roadWidth/2+sw)*1.70;
  const roadEdge=(a,b,kind)=>{
    const dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz),ux=dx/length,uz=dz/length,nx=-uz,nz=ux;
    // Road ends on the exact junction-circle chord at its outer sidewalk edge.
    const half=roadWidth*.5+sw,cut=Math.sqrt(rad*rad-half*half);
    if(length<=2*cut+.1)throw Error('Street segment too short for junction');
    const strip=(l,r,y,material)=>batch.polygon([
      [a.x+ux*cut+nx*l,y,a.z+uz*cut+nz*l],
      [a.x+ux*cut+nx*r,y,a.z+uz*cut+nz*r],
      [b.x-ux*cut+nx*r,y,b.z-uz*cut+nz*r],
      [b.x-ux*cut+nx*l,y,b.z-uz*cut+nz*l]
    ],[[0,1,2,3]],material);
    strip(-roadWidth/2,roadWidth/2,.035,'road');strip(-half,-roadWidth/2,.10,'sidewalk');strip(roadWidth/2,half,.10,'sidewalk');strip(-.035,.035,.041,'marking');
    streets.push({id:a.id+'-'+b.id,from:a.id,to:b.id,kind,length});
  };
  for(const j of junctions){abort(signal);const vv=[[j.x,.034,j.z]];for(let k=0;k<32;k++){let a=k*2*Math.PI/32;vv.push([j.x+Math.cos(a)*rad,.034,j.z+Math.sin(a)*rad]);}batch.polygon(vv,Array.from({length:32},(_,k)=>[0,(k+1)%32+1,k+1]),'road');}
  for(let r=1;r<=rings;r++)for(let i=0;i<spokes;i++){abort(signal);const a=pos(r,i);roadEdge(a,pos(r,i+1),'ring');roadEdge(r===1?junctions[0]:pos(r-1,i),a,'spoke');}
  // Detached buildings fit inside annular sectors with conservative road clearance,
  // verified against every straight segment and all accepted parcel AABBs.
  const byId=new Map(junctions.map(p=>[p.id,p]));
  const segmentDistance=(x,z,a,b)=>{const dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz)));return Math.hypot(x-a.x-t*dx,z-a.z-t*dz);};
  for(let r=1;r<=rings;r++)for(let i=0;i<spokes;i++){abort(signal);
    if(rand()>density)continue;
    const angle=theta(i+.5),dist=(r-.5)*spacing,x=Math.cos(angle)*dist,z=Math.sin(angle)*dist;
    // Find nearest centerline and fit entire axis-aligned rectangle in its clearance radius.
    const nearest=Math.min(...streets.map(e=>segmentDistance(x,z,byId.get(e.from),byId.get(e.to))));
    const clear=nearest-roadWidth/2-sw-1.05;
    const w=Math.min(spacing*.32,clear*1.1),d=w*(.75+.24*rand());
    if(w<3||d<3||parcels.some(p=>!(x+w/2<p.x0||x-w/2>p.x1||z+d/2<p.z0||z-d/2>p.z1)))continue;
    const floors=r===1?2+Math.floor(rand()*4):1+Math.floor(rand()*2),id='radial-'+r+'-'+i;
    parcels.push({id,x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2,floors,district:r===1?'urban':'village',landmark:r===1&&i===0});
    batch.box(x,-.08,z,w+.6,.08,d+.6,'grass');
    batch.box(x,0,z,w,floors*3,d,r===1?'plaster':'brick');
    if(lod<2){batch.box(x,floors*3,z,w+.12,.20,d+.12,'roof');if(lod===0)for(let f=0;f<floors;f++)for(let side of [-1,1]){batch.box(x,f*3+1.0,z+side*(d/2+.02),w*.7,1.2,.035,'glass');batch.box(x,f*3+2.15,z+side*(d/2+.045),w*.73,.07,.11,'trim');}}
  }
  return{parts:batch.parts(),metadata:{kind:'city',network:'radial',seed,rings,spokes,junctions,streets,parcels,lod}};
}
export function generateCity(params={},seed=0,signal){
  if(params.network==='radial')return radialCity(params,seed,signal);
  if(params.network!==undefined&&params.network!=='grid')throw Error('Unsupported street network');
  const n=bounded(params.blocks,3,1,12,'Blocks',true),size=bounded(params.blockSize,22,12,80,'Block size'),density=bounded(params.density,.75,0,1,'Density'),rw=bounded(params.roadWidth,5,2,10,'Road width'),lod=bounded(params.lod,0,0,2,'LOD',true),cx=bounded(params.chunkX,-1,-1,n-1,'Chunk X',true),cz=bounded(params.chunkZ,-1,-1,n-1,'Chunk Z',true);
  if((cx===-1)!==(cz===-1))throw Error('Specify both chunk coordinates or neither');
  const style=params.style??'mixed';if(!['mixed','village','urban','ruined'].includes(style))throw Error('Unknown city style');
  if(size-rw<8)throw Error('Block too small for road and setbacks');
  const extent=n*size,b=new MeshBatch(160000),parcels=[],streets=[];
  // Grid streets divided at intersections; dedicated junction slabs own overlapping region.
  for(let i=0;i<=n;i++){abort(signal);let u=-extent/2+i*size;streets.push({id:'street-x-'+i,axis:'x',coordinate:u},{id:'street-z-'+i,axis:'z',coordinate:u});}
  const indices=[];for(let x=0;x<n;x++)for(let z=0;z<n;z++)if(cx<0||x===cx&&z===cz)indices.push([x,z]);
  if(indices.length>36||(lod===0&&indices.length>9))throw Error('Use chunk coordinates for large worlds or a lower detail LOD');
  for(const [x,z] of indices){abort(signal);let x0=-extent/2+x*size,z0=-extent/2+z*size,x1=x0+size,z1=z0+size;
    // Owned southwest road/junction; outermost boundaries emitted once by last block.
    b.box(x0,0,z0+size/2,rw,.04,size-rw,'road');b.box(x0+size/2,0,z0,size-rw,.04,rw,'road');b.box(x0,0,z0,rw,.04,rw,'road');
    if(x===n-1){b.box(x1,0,z0+size/2,rw,.04,size-rw,'road');b.box(x1,0,z0,rw,.04,rw,'road')}
    if(z===n-1){b.box(x0+size/2,0,z1,size-rw,.04,rw,'road');b.box(x0,0,z1,rw,.04,rw,'road');if(x===n-1)b.box(x1,0,z1,rw,.04,rw,'road')}
    const margin=rw/2+1.1,loX=x0+margin,hiX=x1-margin,loZ=z0+margin,hiZ=z1-margin;
    b.box((loX+hiX)/2,-.1,(loZ+hiZ)/2,hiX-loX,.1,hiZ-loZ,'grass');
    const sw=.8;
    b.box(x0+rw/2+sw/2,.025,(loZ+hiZ)/2,sw,.08,hiZ-loZ+2*sw,'sidewalk');
    b.box(x1-rw/2-sw/2,.025,(loZ+hiZ)/2,sw,.08,hiZ-loZ+2*sw,'sidewalk');
    b.box((loX+hiX)/2,.025,z0+rw/2+sw/2,hiX-loX,.08,sw,'sidewalk');
    b.box((loX+hiX)/2,.025,z1-rw/2-sw/2,hiX-loX,.08,sw,'sidewalk');
    for(let q=0;q<4;q++){const rnd=random((seed>>>0)^Math.imul(x+1,73856093)^Math.imul(z+1,19349663)^Math.imul(q+1,83492791));if(rnd()>density)continue;
      const mx=(loX+hiX)/2,mz=(loZ+hiZ)/2,px0=q%2?mx+.35:loX,px1=q%2?hiX:mx-.35,pz0=q<2?loZ:mz+.35,pz1=q<2?mz-.35:hiZ;
      const w=px1-px0,d=pz1-pz0;if(w<1.5||d<1.5)continue;
      const centerDistance=Math.hypot(x-(n-1)/2,z-(n-1)/2)/(Math.max(1,n/2)),district=style==='mixed'?(centerDistance<.65?'urban':'village'):style;
      const landmark=x===Math.floor(n/2)&&z===Math.floor(n/2)&&q===0&&district==='urban';
      const floors=landmark?8+Math.floor(rnd()*3):district==='urban'?3+Math.floor(rnd()*5):1+Math.floor(rnd()*2);
      const item={id:'parcel-'+x+'-'+z+'-'+q,x0:px0,x1:px1,z0:pz0,z1:pz1,floors,district,landmark,chunk:[x,z]};parcels.push(item);
      const px=(px0+px1)/2,pz=(pz0+pz1)/2;
      if(lod===0&&w>=4.1&&d>=4.1){const g=generateBuilding({width:w-.1,depth:d-.1,floors,detail:0,damage:district==='ruined'?.55:0,style:district==='urban'?'plaster':district==='ruined'?'stone':'brick',roof:district==='urban'?'flat':'gable',windows:2},(rnd()*4294967296)>>>0,signal);for(const part of g.parts){if(!b.groups.has(part.material))b.groups.set(part.material,{positions:[],indices:[],uv:[]});const target=b.groups.get(part.material),offset=target.positions.length/3;for(let i=0;i<part.positions.length;i+=3)target.positions.push(part.positions[i]+px,part.positions[i+1],part.positions[i+2]+pz);for(const idx of part.indices)target.indices.push(idx+offset);for(const uv of part.uv)target.uv.push(uv);b.count+=part.indices.length/3;if(b.count>b.limit)throw Error('City triangle budget exceeded');}}
      else {
        b.box(px,0,pz,w,floors*3,d,district==='ruined'?'stone':district==='urban'?'plaster':'brick');
        if(lod===1){b.box(px,floors*3,pz,w+.1,.2,d+.1,'roof');if(district==='urban')b.box(px,floors*3+.2,pz,w*.35,.5,d*.35,'metal');}
      }
    }
  }
  return {parts:b.parts(),metadata:{kind:'city',seed,parcels,streets,chunk:[cx,cz],lod,blocks:n}};
}
export const cityNodes={roadNetwork:{inputs:{terrain:{type:'heightfield',optional:true}},outputs:{geometry:'geometry'},defaults:{paths:[[[-14,0,-6],[14,0,6]],[[4,0,-14],[-4,0,14]]],width:4,sidewalk:.8,lanes:2},run:({params,inputs,signal})=>({geometry:generateRoadNetwork(params,inputs?.terrain,signal)})},road:{inputs:{terrain:{type:'heightfield',optional:true}},outputs:{geometry:'geometry'},defaults:{width:6,sidewalk:1,lanes:2,points:[[-12,0,-10],[-3,0,-2],[5,0,1],[12,0,8]]},run:({params,inputs,signal})=>({geometry:generateRoad(params,inputs?.terrain,signal)})},city:{inputs:{},outputs:{geometry:'geometry'},defaults:{blocks:3,blockSize:22,density:.75,roadWidth:5,style:'mixed',network:'grid',spokes:8,chunkX:-1,chunkZ:-1,lod:0},run:({params,seed,signal})=>({geometry:generateCity(params,seed,signal)})}};

export function generateHorrorHouse(p={},seed=0,signal){
  const w=bounded(p.width,16,8,32,'Width'),d=bounded(p.depth,13,8,32,'Depth'),detail=bounded(p.detail,2,0,2,'Detail',true);
  const exterior=generateBuilding({width:w,depth:d,floors:1,storyHeight:3,style:'wood',roof:'gable',windows:3,detail,entrance:'left',cutaway:p.cutaway===true},seed,signal);
  const interior=generateFloorPlan({width:w-.24,depth:d-.24,rooms:p.rooms??6,style:'horror',layout:p.layout??'staggered',furnished:true,shell:true},seed,signal);
  for(const part of interior.parts)for(let i=1;i<part.positions.length;i+=3)part.positions[i]+=.12;
  return {parts:[...exterior.parts,...interior.parts],metadata:{...exterior.metadata,kind:'horrorHouse',interior:interior.metadata}};
}
export const architectureNodes={horrorHouse:{inputs:{},outputs:{geometry:'geometry'},defaults:{width:16,depth:13,rooms:6,detail:2,cutaway:true,layout:'staggered'},run:({params,seed,signal})=>({geometry:generateHorrorHouse(params,seed,signal)})},building:{inputs:{},outputs:{geometry:'geometry'},defaults:{width:10,depth:8,floors:2,storyHeight:3,windows:3,style:'brick',roof:'gable',detail:1,damage:0,roofPitch:.42,footprint:'rect',points:[[-6,-4],[4,-5],[7,-1],[1,0],[2,5],[-5,6]],entranceEdge:0},run:({params,seed,signal})=>({geometry:generateBuilding(params,seed,signal)})},stairs:{inputs:{},outputs:{geometry:'geometry'},defaults:{width:1.2,height:3,run:4,steps:14},run:({params,signal})=>({geometry:generateStairs(params,signal)})},...cityNodes,...layoutNodes};
