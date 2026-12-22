// Hair and clothes for generated people: CC0 pieces that ride on three skin points per vertex, so they fit any body.
import {pinnedPoints,pinnedRows,smoothNormals,wearFile} from './human.mjs';
import {pointColors} from './human-skin.mjs';

// Outer layers first: what lies underneath is pressed flat against the skin it hides.
const LAYERS=['dress','top','bottom','shoes','hat'],TUCKED=['dress','bottom','top','shoes','hat'],CLEAR=.0035,CELL=.04,REACH=.03;
const HEX=/^#[0-9a-f]{6}$/i;

function check(spec){
  const list=spec.wear??[],kinds=new Map();
  if(!Array.isArray(list)||list.length>8) throw new RangeError('Use at most eight pieces of clothing.');
  for(const item of list){
    const {kind}=wearFile(item?.id);
    if(!LAYERS.includes(kind)) throw new RangeError(`${item.id} is not clothing.`);
    if(kinds.has(kind)) throw new RangeError(`Wear one ${kind} at a time.`);
    if(item.color!==undefined&&!HEX.test(item.color)) throw new RangeError('Cloth color must be a #rrggbb color.');
    for(const [key,high] of [['damage',100],['dirt',100],['loose',100]]) if(item[key]!==undefined&&!(Number.isFinite(item[key])&&item[key]>=0&&item[key]<=high)) throw new RangeError(`Cloth ${key} must be from 0 to ${high}.`);
    kinds.set(kind,item);
  }
  if(kinds.has('dress')&&(kinds.has('top')||kinds.has('bottom'))) throw new RangeError('A dress or overalls replace the top and bottom.');
  return list;
}

// Skin points that sit straight behind the cloth, on the plane its vertices are pinned to.
function feet(file,{p}){
  const {pins,weights:w}=file.arrays,out=new Float32Array(pins.length);
  for(let i=0;i<pins.length;i+=3) for(let c=0;c<3;c++) out[i+c]=(p[3*pins[i]+c]*w[i]+p[3*pins[i+1]+c]*w[i+1]+p[3*pins[i+2]+c]*w[i+2])/4096;
  return out;
}

function fit(file,shape,above,loose=0){
  const q=pinnedPoints(file,shape),foot=feet(file,shape),index=Uint32Array.from(file.arrays.index),n=q.length/3,outer=file.outer??n,faces=file.faces??index.length/3,scale=shape.unit*10;
  const outside=index.subarray(0,3*faces),normal=smoothNormals(q,outside),place=new Map(),group=new Uint32Array(outer),first=[];
  // Corners in one place move together.
  for(let i=0;i<outer;i++){const k=`${Math.round(q[3*i]*2e5)},${Math.round(q[3*i+1]*2e5)},${Math.round(q[3*i+2]*2e5)}`;if(!place.has(k)){place.set(k,place.size);first.push(i);}group[i]=place.get(k);}
  const links=first.map(()=>new Set());
  for(let t=0;t<outside.length;t+=3) for(let k=0;k<3;k++){const a=group[outside[t+k]],b=group[outside[t+(k+1)%3]];if(a!==b){links[a].add(b);links[b].add(a);}}
  // Spread each move over its neighbours, so cloth rises and sinks in a slope and not in a step.
  const spread=(list,keep)=>{
    for(let pass=0;pass<5;pass++) list=list.map((v,i)=>{
      const near=[0,0,0];for(const o of links[i]) for(let c=0;c<3;c++) near[c]+=list[o][c];
      const m=near.map(x=>x/(links[i].size||1)*keep);return Math.hypot(...m)>Math.hypot(...v)?m:v;
    });
    return list;
  };
  const rise=spread(first.map(i=>{
    const gap=[0,1,2].reduce((s,c)=>s+(q[3*i+c]-foot[3*i+c])*normal[3*i+c],0),up=Math.max(0,CLEAR*scale-gap)+loose/100*.012*scale;
    return [0,1,2].map(c=>normal[3*i+c]*up);
  }),.92),move=new Float32Array(3*outer),apply=list=>{for(let i=0;i<outer;i++) for(let c=0;c<3;c++) move[3*i+c]+=list[group[i]][c];};
  apply(rise);
  for(let pass=0;pass<(above.size?3:0);pass++) apply(spread(first.map(i=>under(above,[0,1,2].map(c=>q[3*i+c]+move[3*i+c]),.004*scale)),.8));
  const before=q.slice(0,3*outer);
  for(let i=0;i<3*outer;i++) q[i]+=move[i];
  if(outer<n){
    // The lining follows the outside vertex it was made from: the nearest one with the same pins.
    const byPins=new Map(),{pins}=file.arrays,key=i=>`${pins[3*i]},${pins[3*i+1]},${pins[3*i+2]}`;
    for(let i=0;i<outer;i++){const k=key(i);if(!byPins.has(k)) byPins.set(k,[]);byPins.get(k).push(i);}
    for(let i=outer;i<n;i++){
      let best=-1,d=Infinity;
      for(const o of byPins.get(key(i))??[]){const e=Math.hypot(before[3*o]-q[3*i],before[3*o+1]-q[3*i+1],before[3*o+2]-q[3*i+2]);if(e<d){d=e;best=o;}}
      if(best>=0) for(let c=0;c<3;c++) q[3*i+c]+=move[3*best+c];
    }
  }
  return {positions:q,indices:index,outer,faces};
}

// The pieces ride on skin points, so a sole can end above the floor or under it. Each shoe moves up or down along its
// length until heel and ball stand on it, and the move fades out up the sides. A raised toe stays raised.
function stand(p,unit){
  const SLICES=12,sole=unit*.1,fade=unit*.5;
  for(const side of [1,-1]){
    const own=[];for(let i=0;i<p.length;i+=3) if(p[i]*side>0) own.push(i);
    const back=own.reduce((m,i)=>Math.min(m,p[i+2]),Infinity),length=own.reduce((m,i)=>Math.max(m,p[i+2]),-Infinity)-back,along=i=>(p[i+2]-back)/length;
    const low=new Array(SLICES).fill(Infinity);for(const i of own){const k=Math.min(SLICES-1,along(i)*SLICES|0);low[k]=Math.min(low[k],p[i+1]);}
    const contact=(from,to)=>own.reduce((b,i)=>{const t=along(i);return t>=from&&t<=to&&p[i+1]<b.y?{t,y:p[i+1]}:b;},{y:Infinity}),heel=contact(0,.25),ball=contact(.55,.85);
    for(const i of own){
      const t=along(i),s=Math.min(SLICES-1,Math.max(0,t*SLICES-.5)),k=Math.min(SLICES-2,s|0),under=low[k]+(low[k+1]-low[k])*(s-k);
      const drop=Math.min(under,heel.y+(ball.y-heel.y)*Math.min(1,Math.max(0,(t-heel.t)/(ball.t-heel.t))));
      p[i+1]=Math.max(0,p[i+1]-drop*(1-Math.min(1,Math.max(0,(p[i+1]-drop-sole)/fade))));
    }
  }
}

// Outer cloth so far, as triangles in a grid.
function record(above,{positions:p,indices:ix,faces}){
  for(let i=0;i<3*faces;i+=3){
    const [a,b,c]=[0,1,2].map(k=>[p[3*ix[i+k]],p[3*ix[i+k]+1],p[3*ix[i+k]+2]]),u=b.map((v,k)=>v-a[k]),v=c.map((x,k)=>x-a[k]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],l=Math.hypot(...n);
    if(l<1e-12) continue;
    const t={a,u,v,n:n.map(x=>x/l)},low=[0,1,2].map(k=>Math.floor((Math.min(a[k],b[k],c[k])-REACH)/CELL)),high=[0,1,2].map(k=>Math.floor((Math.max(a[k],b[k],c[k])+REACH)/CELL));
    for(let x=low[0];x<=high[0];x++) for(let y=low[1];y<=high[1];y++) for(let z=low[2];z<=high[2];z++){const k=`${x},${y},${z}`;if(!above.has(k)) above.set(k,[]);above.get(k).push(t);}
  }
}
// How far a point has to sink to lie a little under the cloth straight in front of or behind it.
function under(above,p,clear){
  let best=null,near=REACH;
  for(const {a,u,v,n} of above.get(p.map(x=>Math.floor(x/CELL)).join())??[]){
    const w=p.map((x,k)=>x-a[k]),d=w[0]*n[0]+w[1]*n[1]+w[2]*n[2];
    if(d<-clear||Math.abs(d)>=near) continue;
    const uu=u[0]*u[0]+u[1]*u[1]+u[2]*u[2],vv=v[0]*v[0]+v[1]*v[1]+v[2]*v[2],uv=u[0]*v[0]+u[1]*v[1]+u[2]*v[2],wu=w[0]*u[0]+w[1]*u[1]+w[2]*u[2],wv=w[0]*v[0]+w[1]*v[1]+w[2]*v[2],det=uu*vv-uv*uv;
    const s=(vv*wu-uv*wv)/det,t=(uu*wv-uv*wu)/det;
    if(s>=-.02&&t>=-.02&&s+t<=1.02){near=Math.abs(d);best=n.map(x=>-x*(d+clear));}
  }
  return best??[0,0,0];
}

// Cloth only clears the skin at its own points, so a coarse face, or a layer sunk under another, can let skin through.
// Push those faces out again from every skin point that shows.
function clearSkin(parts,body,hidden,unit){
  const {positions:p,normals}=body,scale=unit*10,clear=.001*scale,depth=.015*scale,skin=[...new Set(shownIndices(body.indices,hidden))];
  for(let pass=0;pass<2;pass++) for(const part of parts){
    const q=part.positions,ix=part.outerIndices,cells=new Map(),rise=new Map(),key=i=>`${Math.round(q[3*i]*2e5)},${Math.round(q[3*i+1]*2e5)},${Math.round(q[3*i+2]*2e5)}`;
    for(let t=0;t<ix.length;t+=3){
      const c=[0,1,2].map(k=>[0,1,2].map(a=>q[3*ix[t+a]+k])),low=c.map(v=>Math.floor((Math.min(...v)-depth)/CELL)),high=c.map(v=>Math.floor((Math.max(...v)+depth)/CELL));
      for(let x=low[0];x<=high[0];x++) for(let y=low[1];y<=high[1];y++) for(let z=low[2];z<=high[2];z++){const k=`${x},${y},${z}`;if(!cells.has(k)) cells.set(k,[]);cells.get(k).push(t);}
    }
    for(const v of skin){
      const n=[normals[3*v],normals[3*v+1],normals[3*v+2]],o=[0,1,2].map(c=>p[3*v+c]);
      for(const t of cells.get(o.map(x=>Math.floor(x/CELL)).join())??[]){
        const [a,b,c]=[0,1,2].map(k=>ix[t+k]),u=[0,1,2].map(k=>q[3*b+k]-q[3*a+k]),w=[0,1,2].map(k=>q[3*c+k]-q[3*a+k]);
        const face=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]],l=Math.hypot(...face),dot=(x,y)=>x[0]*y[0]+x[1]*y[1]+x[2]*y[2];
        if(l<1e-12||dot(face,n)<.5*l) continue; // only cloth that faces the same way as the skin
        // Where the line along the skin normal meets this face.
        const d=[0,1,2].map(k=>o[k]-q[3*a+k]),s=dot(d,face)/dot(n,face),h=d.map((x,k)=>x-s*n[k]),uu=dot(u,u),ww=dot(w,w),uw=dot(u,w),det=uu*ww-uw*uw;
        const i=(ww*dot(h,u)-uw*dot(h,w))/det,j=(uu*dot(h,w)-uw*dot(h,u))/det,up=clear+s;
        if(i<-.01||j<-.01||i+j>1.01||up<=0||up>depth+clear) continue;
        // Each demand adds only what the moves so far do not give along this normal.
        for(const corner of [a,b,c]){const k=key(corner),m=rise.get(k)??[0,0,0],more=up-dot(m,n);if(more>0) rise.set(k,m.map((x,c)=>x+more*n[c]));}
      }
    }
    if(!rise.size) continue;
    const moves=Array.from({length:part.outer},(_,i)=>rise.get(key(i)));
    moves.forEach((m,i)=>{if(m) for(let c=0;c<3;c++) q[3*i+c]+=m[c];});
    part.normals=smoothNormals(q,part.indices);
  }
}

export function pressHair(hair,hat,center){
  // Nearest hat surface along the line from the middle of the skull, read from a coarse direction map.
  const S=24,map=new Float32Array(S*S*2).fill(Infinity),slot=(x,y,z)=>{const l=Math.hypot(x,y,z)||1;return [Math.min(S-1,Math.floor((Math.atan2(x,z)/Math.PI+1)/2*S)),Math.min(2*S-1,Math.floor((y/l+1)*S)),l];};
  const {positions:h,indices:ix,faces}=hat;
  for(let i=0;i<3*faces;i+=3) for(const [a,b,c] of [[1,0,0],[0,1,0],[0,0,1],[.34,.33,.33],[.5,.5,0],[0,.5,.5],[.5,0,.5]]){
    const v=[0,1,2].map(k=>a*h[3*ix[i]+k]+b*h[3*ix[i+1]+k]+c*h[3*ix[i+2]+k]-center[k]),[x,y,l]=slot(...v);
    map[y*S+x]=Math.min(map[y*S+x],l);
  }
  const p=hair.positions;
  for(let i=0;i<p.length;i+=3){
    const v=[p[i]-center[0],p[i+1]-center[1],p[i+2]-center[2]],[x,y,l]=slot(...v);let limit=Infinity;
    for(let a=-1;a<2;a++) for(let b=-1;b<2;b++) limit=Math.min(limit,map[Math.min(2*S-1,Math.max(0,y+b))*S+(x+a+S)%S]);
    if(l>limit-.006){const k=Math.max(.2,(limit-.006)/l);for(let c=0;c<3;c++) p[i+c]=center[c]+v[c]*k;}
  }
}

// Parts to wear plus the skin triangles they hide. `body.rows` names the base point of every skin vertex.
export function dressHuman(spec,shape,body,skull){
  const rig=spec.rig??'light',list=check(spec),parts=[],above=new Map(),cover=new Set();
  const finish=(file,fitted,item)=>{
    const {weights}=file.arrays,normals=smoothNormals(fitted.positions,fitted.indices);
    return {name:file.label.replace(/[^a-z0-9]+/gi,'_'),kind:file.kind,id:file.id,item,positions:fitted.positions,indices:fitted.indices,normals,uvs:Float32Array.from(file.arrays.uv,v=>v/65535),influences:pinnedRows(file.arrays.pins,weights,rig),
      outer:fitted.outer,outerIndices:fitted.indices.subarray(0,3*fitted.faces),
      ...(spec.surface?{}:{colors:pointColors(file.arrays.color,file.tint?item.color??'#8a8f98':null)}),
      texture:{id:file.id,tint:file.tint?item.color??'#8a8f98':null,normal:Boolean(file.normal)}};
  };
  const styled=spec.hair?.id&&spec.hair.id!=='strands';
  if(styled){
    const file=wearFile(spec.hair.id);
    if(file.kind!=='hair') throw new RangeError('Choose a hairstyle.');
    const q=pinnedPoints(file,shape),indices=Uint32Array.from(file.arrays.index);
    parts.push({...finish(file,{positions:q,indices,outer:q.length/3,faces:indices.length/3},{color:spec.hair.color}),name:'Hair'});
  }
  // A tucked shirt goes under the waistband, so the trousers are fitted first.
  for(const kind of list.some(w=>w.id==='tucked-tee')?TUCKED:LAYERS) for(const item of list){
    const file=wearFile(item.id);
    if(file.kind!==kind) continue;
    const fitted=fit(file,shape,kind==='hat'?new Map():above,item.loose);
    if(kind==='shoes') stand(fitted.positions,shape.unit);
    if(kind!=='hat') record(above,fitted);
    // Skin behind torn cloth has to stay.
    if(!item.damage) file.arrays.cover.forEach((bits,i)=>{for(let k=0;k<8;k++) if(bits>>k&1) cover.add(8*i+k);});
    parts.push(finish(file,fitted,item));
    if(kind==='hat'&&styled&&skull) pressHair(parts[0],fitted,skull);
  }
  // A foot can reach through the sole of its shoe, where no ray from inside finds cloth, so the bottom of it is left out too.
  if(list.some(item=>wearFile(item.id).kind==='shoes'&&!item.damage)) body.rows.forEach((row,i)=>{if(body.positions[3*i+1]<.35*shape.unit) cover.add(row);});
  const hidden=[];
  if(cover.size) for(let i=0;i<body.indices.length;i+=3) if([0,1,2].every(k=>cover.has(body.rows[body.indices[i+k]]))) hidden.push(i/3);
  clearSkin(parts.filter(p=>p.kind!=='hair'&&p.kind!=='hat'),body,hidden,shape.unit);
  return {parts,hidden,cover};
}
export function shownIndices(indices,hidden){
  if(!hidden.length) return indices;
  const drop=new Set(hidden);
  return indices.filter((_,i)=>!drop.has(Math.floor(i/3)));
}

const hash=(x,y,s)=>{let h=Math.imul(x,374761393)+Math.imul(y,668265263)+Math.imul(s,1442695041)|0;h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967296;};
function noise(x,y,s){const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,a=u*u*(3-2*u),b=v*v*(3-2*v),m=(p,q,t)=>p+(q-p)*t;return m(m(hash(i,j,s),hash(i+1,j,s),a),m(hash(i,j+1,s),hash(i+1,j+1,s),a),b);}
// Holes, frayed edges and dirt painted into a cloth texture. The lining shares the map, so a hole goes right through.
export function tear(data,width,{damage=0,dirt=0,seed=1}={}){
  if(!damage&&!dirt) return data;
  const out=new Uint8ClampedArray(data),height=data.length/4/width,s=8/Math.max(width,height);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const q=4*(y*width+x),u=x*s,v=y*s;
    const n=noise(u*1.3,v*1.3,seed)*.5+noise(u*3.1,v*2.2,seed+1)*.3+noise(u*9,v*5,seed+2)*.13+noise(u*40,v*14,seed+3)*.07,edge=n-(.24+damage/100*.27);
    let k=1;
    if(damage){if(edge<0) out[q+3]=0;else k*=1-.5*Math.max(0,1-edge/.035);}
    if(dirt){const m=noise(u*.9,v*.9,seed+7)*.5+noise(u*4,v*4,seed+8)*.3+noise(u*16,v*16,seed+9)*.2,t=Math.min(1,Math.max(0,(m-(.72-dirt/100*.42))/.2))*dirt/100*.8;for(let c=0;c<3;c++) out[q+c]=out[q+c]*(1-t)+[52,42,32][c]*t;}
    if(k<1) for(let c=0;c<3;c++) out[q+c]*=k;
  }
  return out;
}
