import {fabricSettings,makeClothSelfContact} from './clothing.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {makeWardrobeCollider,wornOn} from './wardrobe-collider.mjs';

const vec=(...args)=>new T.Vector3(...args);
const live=new WeakMap();
export const isFabric=mesh=>live.has(mesh);
export const outfit=mesh=>live.get(mesh?.children?.find(isFabric));
export const defaults={hair:'cards',cape:true,length:100,curl:25,fit:100,drop:100,wind:25,
  stiffness:55,fabric:'legacy',hairColor:'#493049',clothColor:'#266699'};

function validate(o){
  if(!o||!['cards','curves','none'].includes(o.hair)||typeof o.cape!=='boolean'||
    (o.hair==='none'&&!o.cape)||![o.hairColor,o.clothColor].every(c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c)))
    throw Error('Choose hair or a cape and valid colors.');
  for(const [k,min,max] of [['length',50,160],['curl',0,100],['fit',80,140],['drop',50,150],
    ['wind',0,100],['stiffness',0,100]]){
    if(!Number.isInteger(o[k])||o[k]<min||o[k]>max) throw Error('Invalid garment or hair setting.');
  }
}

export function resolveCollision(p,center,radius){
  const x=p.x-center.x,y=p.y-center.y,z=p.z-center.z;
  const d=Math.sqrt((x/radius.x)**2+(y/radius.y)**2+(z/radius.z)**2);
  if(d<1){
    if(d<1e-9) p.copy(center).z-=radius.z;
    else p.set(center.x+x/d,center.y+y/d,center.z+z/d);
  }
}

// Starter meshes use the same Y-up measurements as the base generator.
// Other meshes use bounds and assume a centered upright figure facing +Z.
function measure(mesh){
  const spec=mesh.userData.scultaBase;
  const quad=spec?.kind==='creature',toon=spec?.kind==='stylized';
  if(['human','stylized','creature'].includes(spec?.kind)&&
    ['legs','head','width'].every(k=>Number.isInteger(spec[k])&&spec[k]>=75&&spec[k]<=125)){
    const hips=(quad?1.08:toon?1.28:1.75)*spec.legs/100;
    const shoulders=hips+(quad ? .08:toon ? .91:1.12);
    const r=(quad ? .47:toon ? .48:.31)*spec.head/100;
    return {quad,r,head:vec(0,shoulders+(quad ? .27+.65*r:.16+1.25*r),quad ? .97+.78*r:0),
      chest:vec(0,shoulders,quad ? .72:0),hips:vec(0,hips,quad?-.76:0),width:.46*spec.width/100};
  }
  const rigged=backOf(mesh);if(rigged) return rigged;
  mesh.geometry.computeBoundingBox();
  const box=mesh.geometry.boundingBox,mid=box.getCenter(vec()),size=box.getSize(vec()),h=size.y;
  if(!Number.isFinite(h)||h<1e-5||!Number.isFinite(mid.length())) throw Error('Choose an upright character.');
  return {quad:false,r:h*.087,head:mid.clone().setY(box.max.y-h*.10),
    chest:mid.clone().setY(box.max.y-h*.24),hips:mid.clone(),width:Math.min(size.x*.49,h*.155)};
}

// A rigged humanoid is measured by its shoulder, neck and hip joints, and its back by skin and clothes at rest.
function backOf(mesh){
  const bones=mesh.isSkinnedMesh?mesh.skeleton.bones:[],id=b=>b.userData.scultaBoneId??b.name,at=k=>{const i=bones.findIndex(b=>id(b)===k);return i<0?null:vec().setFromMatrixPosition(mesh.skeleton.boneInverses[i].clone().invert());};
  const [left,right,neck,head,hips,chest]=['shoulder.L','shoulder.R','neck','head','hips','chest'].map(at);
  if(!left||!right||!neck||!head||!hips||!chest||Math.abs(left.x-right.x)<.05*(neck.y-hips.y)) return null;
  const wide=Math.abs(left.x-right.x)/2,mid=(left.x+right.x)/2,near=.16*wide,rows=[];
  for(const {geometry:{attributes:{position:p,skinIndex:j,skinWeight:w}}} of [mesh,...wornOn(mesh)]) for(let i=0;i<p.count;i++){
    let k=0;for(let q=1;q<4;q++) if(w.getComponent(i,q)>w.getComponent(i,k)) k=q;
    if(/^(hip|spine|chest|clavicle|shoulder|knee)/.test(id(bones[j.getComponent(i,k)]))&&p.getY(i)<neck.y) rows.push([p.getX(i),p.getY(i),p.getZ(i)]);
  }
  const top=x=>rows.reduce((y,r)=>Math.abs(r[0]-x)<near&&r[2]<left.z+near?Math.max(y,r[1]):y,-Infinity),behind=(x,y)=>rows.reduce((z,r)=>(r[0]-x)**2+(r[1]-y)**2<4*near*near?Math.min(z,r[2]):z,Infinity);
  return rows.length>50&&{quad:false,r:(head.y-neck.y)*1.1,head:head.clone().setY(head.y+.6*(head.y-neck.y)),chest:vec(mid,left.y,left.z),hips,width:1.25*wide,top,behind};
}

function part(name,bone,color){
  const material=new T.MeshStandardMaterial({color,side:T.DoubleSide,roughness:.78,vertexColors:true});
  const mesh=new T.Mesh(new T.BufferGeometry(),material);
  mesh.name=name;
  Object.defineProperty(mesh.userData,'componentOverlay',{value:true});
  mesh.frustumCulled=false;
  return {mesh,bone,rest:[],pins:[],fixed:[],links:[],offsets:[],indices:[],colors:[],uv:[],
    frame:new T.Matrix4(),inverse:new T.Matrix4(),last:new T.Matrix4(),motion:new T.Matrix4(),gravity:vec(),tmp:vec(),contact:vec(),priorContact:vec(),toBody:new T.Matrix4(),fromBody:new T.Matrix4()};
}

function particle(p,v,pin=false){
  if(pin) p.pins.push(p.rest.length);
  p.fixed.push(pin);
  return p.rest.push(v)-1;
}
function link(p,i,j,weight=1,bend=false){
  p.links.push({i,j,length:p.rest[i].distanceTo(p.rest[j]),weight,bend});
}
function vertex(p,id,offset,u,v,shade){
  p.offsets.push({id,offset});
  p.uv.push(u,v);
  p.colors.push(shade,shade,shade);
}
function quad(p,a,b,c,d){p.indices.push(a,b,d,b,c,d);}

function hair(body,o){
  const tube=o.hair==='curves',p=part(tube?'Swept curves':'Hair cards','head',o.hairColor);
  const count=tube?40:32,sides=tube?6:3,steps=14;
  const {head,r}=body;
  for(let strand=0;strand<count;strand++){
    const angle=2*Math.PI*strand/count;
    const x=Math.sin(angle),z=Math.cos(angle),front=Math.max(0,z);
    const right=vec(z,0,-x),radial=vec(x,0,z);
    const end=1.67-.79*front**3;
    const drop=(1-front**2)*o.length/100*(1.1+.22*Math.cos(5*angle));
    for(let j=0;j<=steps;j++){
      const t=j/steps,arc=Math.min(1,t/.6)*end,tail=Math.max(0,(t-.6)/.4);
      const wave=Math.sin(t*8+angle*3)*t*o.curl/450;
      const center=head.clone().addScaledVector(radial,r*(1.065*Math.sin(arc)+tail*.14))
        .addScaledVector(right,r*wave);
      center.y+=r*(1.205*Math.cos(arc)-tail*drop-.07*t*Math.sin(angle*4));
      const id=particle(p,center,j<=3);
      if(j) link(p,id-1,id);
      if(j>1) link(p,id-2,id,.48);
      const normal=radial.clone().multiplyScalar(Math.sin(arc)).setY(Math.cos(arc));
      const width=r*(tube ? .093:.143)*(.38+.62*Math.sin(arc))*(1-.91*tail**4);
      for(let k=0;k<sides;k++){
        const theta=k*2*Math.PI/sides;
        const offset=right.clone().multiplyScalar(width*(tube?Math.cos(theta):k-1))
          .addScaledVector(normal,width*(tube?Math.sin(theta):k===1 ? .18:0));
        vertex(p,id,offset,k/(sides-1),t,.73+.19*Math.sin(strand*4)+.08*Math.cos(theta));
      }
      if(j) for(let k=0;k<(tube?sides:sides-1);k++){
        const a=id*sides+k,b=id*sides+(k+1)%sides;
        quad(p,a-sides,b-sides,b,a);
      }
    }
  }
  return p;
}

function garment(body,o){
  const p=part(body.quad?'Saddle cloth':'Cape','chest',o.clothColor);
  const cols=17,rows=19,{width,chest,hips}=body;
  const length=chest.distanceTo(hips)*o.drop/100;
  // Hangs from the top of the shoulders and falls straight down from whatever sticks out furthest behind.
  const lean=[],gap=.09*width;
  for(let j=0;j<rows;j++) for(let i=0;i<cols;i++){
    const t=j/(rows-1),u=i/(cols-1),x=u*2-1;
    const center=chest.clone();
    center.x+=x*width*(.9+.53*t)*o.fit/100;
    if(body.behind){
      const top=j?lean[i][0]:body.top(chest.x+x*width*.9*Math.min(1,o.fit/100))-.3*gap;center.y=top-1.48*length*t;
      const skin=body.behind(center.x,center.y)-gap,z=Math.min(j?lean[i][1]:Infinity,skin);center.z=Number.isFinite(z)?z:chest.z-.5*width;
      lean[i]=[top,center.z-.012*width];center.z-=.07*width*t*(1+Math.sin(x*14)); // folds that open towards the hem
    }else if(body.quad){
      center.z-=length*t;
      center.y+=width*(.95-.63*x*x);
    }else{
      center.y+=width*.13-1.48*length*t;
      center.z-=width*(.72+.24*t-.24*x*x+.05*Math.sin(x*14));
    }
    const id=particle(p,center,j===0);
    vertex(p,id,vec(),u,t,i===0||i===cols-1||j===rows-1 ? .48:.93);
    if(i) link(p,id-1,id);
    if(j) link(p,id-cols,id);
    if(j&&i){
      quad(p,id-cols-1,id-cols,id,id-1);
      link(p,id-cols-1,id,.65);
      link(p,id-cols,id-1,.65);
    }
    if(j>1) link(p,id-2*cols,id,.25,true);
  }
  return p;
}

function write(p){
  const g=p.mesh.geometry,position=g.attributes.position;
  for(let i=0;i<p.offsets.length;i++){
    const {id,offset}=p.offsets[i],v=p.points[id];
    position.setXYZ(i,v.x+offset.x,v.y+offset.y,v.z+offset.z);
  }
  position.needsUpdate=true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
}

// Creatures, R15 and Mixamo imports name the same bones their own way.
const ALSO={head:/^(mixamorig:?)?head$/i,chest:/^(chest|uppertorso|(mixamorig:?)?spine2)$/i,hips:/^((mixamorig:?)?hips|lowertorso)$/i};
function boneIndex(mesh,id){
  const bones=mesh.skeleton?.bones??[],find=is=>bones.findIndex(b=>is(b.userData.scultaBoneId)||is(b.name)),exact=find(name=>name===id);
  return exact<0&&ALSO[id]?find(name=>ALSO[id].test(name)):exact;
}

function pose(mesh,p){
  const s=mesh.skeleton,index=boneIndex(mesh,p.bone);
  const m=p.mesh.matrix;
  if(index>=0){
    m.copy(mesh.bindMatrixInverse).multiply(s.bones[index].matrixWorld).multiply(s.boneInverses[index]).multiply(mesh.bindMatrix);
    m.decompose(p.mesh.position,p.mesh.quaternion,p.mesh.scale);
  }else{
    p.mesh.position.set(0,0,0);p.mesh.quaternion.identity();p.mesh.scale.setScalar(1);
  }
  p.mesh.updateMatrix();
  p.frame.multiplyMatrices(mesh.matrixWorld,p.mesh.matrix);
  p.inverse.copy(p.frame).invert();
}

function syncBodyPose(mesh){
  mesh.updateWorldMatrix(true,true);
  // updateWorldMatrix doesn't refresh Three's attached skin binding inverse.
  if(mesh.isSkinnedMesh&&mesh.bindMode===T.AttachedBindMode)
    mesh.bindMatrixInverse.copy(mesh.matrixWorld).invert();
}

export const followsRig=part=>boneIndex(part.parent,live.get(part).parts.find(p=>p.mesh===part).bone)>=0;

// Files have no cloth solver, so panel parts leave as skinned meshes: on the bone they hang from at the top,
// passing to a lower joint down the drape. Returns a function that puts the live cloth back.
// shortcut: no sway; to add it, lay spring chains (chains.mjs) through these parts and bake them.
const HANGS={head:'chest',chest:'hips'};
export function skinOutfits(root,skip=new Set()){
  const owners=[],undo=[];
  root.traverse(m=>{if(m.isSkinnedMesh&&outfit(m)) owners.push(m);});
  for(const mesh of owners){
    const joint=i=>vec().setFromMatrixPosition(mesh.bindMatrix.clone().invert().multiply(mesh.skeleton.boneInverses[i].clone().invert()));
    for(const p of outfit(mesh).parts){
      const top=boneIndex(mesh,p.bone);
      if(top<0||skip.has(p)) continue; // The app leaves such a part still as well.
      const low=boneIndex(mesh,HANGS[p.bone]),from=joint(top),way=low<0?vec():joint(low).sub(from),span=way.lengthSq();
      const geometry=p.mesh.geometry.clone(),joints=new Uint16Array(p.offsets.length*4),weights=new Float32Array(p.offsets.length*4);
      p.offsets.forEach(({id},i)=>{
        const down=span?T.MathUtils.clamp(p.tmp.subVectors(p.rest[id],from).dot(way)/span,0,1):0;
        joints.set([down<1?top:0,down?low:0],i*4);weights.set([1-down,down],i*4);
      });
      geometry.setAttribute('skinIndex',new T.BufferAttribute(joints,4));
      geometry.setAttribute('skinWeight',new T.BufferAttribute(weights,4));
      const copy=new T.SkinnedMesh(geometry,p.mesh.material);
      copy.name=p.mesh.name;copy.visible=p.mesh.visible;copy.bind(mesh.skeleton,mesh.bindMatrix);
      p.mesh.removeFromParent();mesh.add(copy);
      undo.push(()=>{copy.removeFromParent();mesh.add(p.mesh);geometry.dispose();});
    }
  }
  return ()=>undo.forEach(f=>f());
}

// The drape as particle places in the body mesh's own space, for baking a clip (cloth-bake.mjs).
export function capture(mesh,state){
  return state.parts.map(p=>{
    const out=new Float32Array(3*p.points.length);
    p.points.forEach((v,i)=>p.tmp.copy(v).applyMatrix4(p.mesh.matrix).toArray(out,3*i));
    return out;
  });
}
// Vertices of one part, in the body mesh's space, for particle places captured at the pose the bones have now.
export function vertices(mesh,p,points){
  syncBodyPose(mesh);pose(mesh,p);
  const out=new Float32Array(3*p.offsets.length),turn=new T.Matrix3().setFromMatrix4(p.mesh.matrix),v=vec();
  p.offsets.forEach(({id,offset},i)=>v.copy(offset).applyMatrix3(turn).add(p.tmp.fromArray(points,3*id)).toArray(out,3*i));
  return out;
}
// Puts baked places on the live cloth, at rest there, so that the solver carries on from them.
export function place(mesh,state,places){
  syncBodyPose(mesh);
  state.parts.forEach((p,n)=>{
    pose(mesh,p);
    const into=p.mesh.matrix.clone().invert();
    p.points.forEach((v,i)=>p.previous[i].copy(v.fromArray(places[n],3*i).applyMatrix4(into)));
    p.last.copy(p.frame);
    write(p);
  });
}

export function reset(mesh,state){
  state.time=state.accumulator=0;
  syncBodyPose(mesh);
  for(const p of state.parts){
    pose(mesh,p);
    p.last.copy(p.frame);
    p.rest.forEach((v,i)=>{p.points[i].copy(v);p.previous[i].copy(v);});
    write(p);
  }
}

// Auto-rig moves existing garments from a static mesh to a new SkinnedMesh.
// Keep their drape and settings but rebuild contact against the new owner.
export function rebindOutfit(mesh){
  const state=outfit(mesh);
  if(!state) return;
  state.bodyCollider=makeWardrobeCollider(mesh);
  state.collisionMode='proxy';
  state.onCollisionMode?.();
}

export function detach(mesh){
  for(const p of outfit(mesh)?.parts??[]){
    live.delete(p.mesh);
    p.mesh.removeFromParent();
    p.mesh.geometry.dispose();
    p.mesh.material.dispose();
  }
}

export function fit(mesh,settings){
  settings={...settings,fabric:settings.fabric??defaults.fabric};
  validate(settings);
  const fabric=settings.fabric==='legacy'?null:fabricSettings(settings.fabric);
  const body=measure(mesh),parts=[];
  if(settings.hair!=='none') parts.push(hair(body,settings));
  if(settings.cape){
    const cape=garment(body,settings);
    if(fabric){
      cape.fabric=fabric;
      cape.selfContact=makeClothSelfContact(cape.indices,cape.rest.length,cape.pins);
      cape.contactPositions=new Float32Array(cape.rest.length*3);
    }
    parts.push(cape);
  }
  const {head,r,chest,hips,width,quad:q}=body;
  const state={settings:{...settings},parts,body,playing:false,bodyCollider:makeWardrobeCollider(mesh),collisionMode:'proxy',colliders:[
    {center:head,radius:vec(1.035*r,1.17*r,r)},
    {center:chest.clone().lerp(hips,.4),radius:q?vec(width,1.02*width,1.08):vec(width,.75,width*.76)},
    {center:hips,radius:vec(width,.31,width*.72)}
  ]};
  for(const p of parts){
    p.points=p.rest.map(v=>v.clone());
    p.previous=p.rest.map(v=>v.clone());
    const g=p.mesh.geometry;
    g.setIndex(p.indices);
    g.setAttribute('position',new T.BufferAttribute(new Float32Array(p.offsets.length*3),3).setUsage(T.DynamicDrawUsage));
    g.setAttribute('color',new T.Float32BufferAttribute(p.colors,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(p.uv,2));
    delete p.indices;delete p.colors;delete p.uv;
  }
  reset(mesh,state);
  detach(mesh);
  for(const p of parts){mesh.add(p.mesh);live.set(p.mesh,state);}
  return state;
}

// Contact of points alone lets a hand slip through between the points of the cloth. So the body's points also push the faces
// of a cape that has got in front of them. In the cape's own frame the back of the wearer is -z.
const CELL=.06,REACH=.1,MOST=.02,key=(x,y)=>(Math.floor(x/CELL)+512)*1024+Math.floor(y/CELL)+512;
function press(p,spots,pad){
  const e=p.inverse.elements,index=p.mesh.geometry.index,cells=new Map(),push=new Float64Array(p.points.length);
  let back=-Infinity;for(const v of p.points) back=Math.max(back,v.z);
  for(let i=0;i<spots.length;i+=6){
    const a=spots[i],b=spots[i+1],c=spots[i+2],z=e[2]*a+e[6]*b+e[10]*c+e[14];
    if(z>back+pad) continue;
    const x=e[0]*a+e[4]*b+e[8]*c+e[12],y=e[1]*a+e[5]*b+e[9]*c+e[13],k=key(x,y);
    let list=cells.get(k);if(!list) cells.set(k,list=[]);list.push(x,y,z);
  }
  for(let f=0;f<index.count;f+=3){
    const i=p.offsets[index.getX(f)].id,j=p.offsets[index.getX(f+1)].id,k=p.offsets[index.getX(f+2)].id,A=p.points[i],B=p.points[j],C=p.points[k];
    const area=(B.x-A.x)*(C.y-A.y)-(C.x-A.x)*(B.y-A.y);if(Math.abs(area)<1e-8) continue;
    for(let gx=Math.floor(Math.min(A.x,B.x,C.x)/CELL);gx<=Math.floor(Math.max(A.x,B.x,C.x)/CELL);gx++)
    for(let gy=Math.floor(Math.min(A.y,B.y,C.y)/CELL);gy<=Math.floor(Math.max(A.y,B.y,C.y)/CELL);gy++){
      const list=cells.get((gx+512)*1024+gy+512);if(!list) continue;
      for(let q=0;q<list.length;q+=3){
        const x=list[q],y=list[q+1],u=((B.x-x)*(C.y-y)-(C.x-x)*(B.y-y))/area,v=((C.x-x)*(A.y-y)-(A.x-x)*(C.y-y))/area,w=1-u-v;
        if(u<0||v<0||w<0) continue;
        const need=u*A.z+v*B.z+w*C.z-list[q+2]+pad;if(need<=0||need>REACH) continue;
        const a=p.fixed[i]?0:u,b=p.fixed[j]?0:v,c=p.fixed[k]?0:w,all=a*a+b*b+c*c;if(!all) continue;
        push[i]=Math.max(push[i],need*a/all);push[j]=Math.max(push[j],need*b/all);push[k]=Math.max(push[k],need*c/all);
      }
    }
  }
  p.points.forEach((v,i)=>{
    if(!push[i]) return;
    const move=Math.min(MOST,push[i]);v.z-=move;p.previous[i].z-=move;p.previous[i].lerp(v,p.fabric.friction);
  });
}

// Two ways to keep links at their length. 'pbd' takes a share of the error away in every pass, so more passes or shorter steps
// make the same fabric stiffer. 'xpbd' (Macklin 2016) gives every link a compliance instead and spends its passes as small steps
// (Macklin 2019), so a fabric keeps its character. scripts/measure-cloth.mjs compares them.
export const SOLVER=Object.freeze({kind:'xpbd',substeps:4,passes:1,rate:60});
const PBD=Object.freeze({kind:'pbd',substeps:1,passes:4,rate:60});
// How far a link gives way under load once four passes of the old solver were done with it, in steps of 1/60 s.
const compliance=share=>{const left=(1-Math.min(1,share))**4;return left/(1-left);};

// Fixed-time Verlet integration with distance, bend, pin and body constraints.
function step(p,state,surface,time){
  const how=p.fabric?state.solver??SOLVER:PBD;
  for(let n=1;n<=how.substeps;n++) substep(p,state,surface,time,how,60/how.rate/how.substeps,n===how.substeps);
}
// h: length of the step in sixtieths of a second.
function substep(p,state,surface,time,{kind,passes},h,contact){
  const {wind,stiffness}=state.settings,xpbd=kind==='xpbd';
  const strand=p.bone==='head',scale=state.body.width,fabric=p.fabric;
  const force=p.gravity.set(0,-1,0).transformDirection(p.inverse).multiplyScalar(scale*.006);
  force.x+=scale*.00005*wind*Math.sin(time*4);
  force.z-=scale*.00004*wind*(1+.4*Math.cos(time*7));
  force.multiplyScalar(h*h);
  const keep=(fabric?1-fabric.damping:.965)**h,home=((strand ? .035:.003)+stiffness*(strand ? .001:.00015))*h*h;
  for(let i=0;i<p.points.length;i++){
    if(p.fixed[i]) continue;
    const v=p.points[i],old=p.previous[i];
    const velocity=p.tmp.subVectors(v,old).multiplyScalar(keep).clampLength(0,scale*.15*h);
    old.copy(v);
    v.add(velocity).add(force).lerp(p.rest[i],home);
  }
  if(xpbd) for(const link of p.links) link.load=0;
  for(let pass=0;pass<passes;pass++){
    for(const link of p.links){
      const {i,j,length,weight,bend}=link;
      if(p.fixed[i]&&p.fixed[j]) continue;
      const a=p.points[i],b=p.points[j],d=p.tmp.subVectors(b,a),dist=d.length();
      if(dist<1e-10) continue;
      const share=weight*(fabric?(bend?fabric.bend*2:fabric.stretch):1),free=p.fixed[i]||p.fixed[j]?1:2;
      if(xpbd){
        const soft=(link.soft??=compliance(share))/(h*h),pull=(length-dist-soft*link.load)/(free+soft);
        link.load+=pull;d.multiplyScalar(-pull/dist);
      }else d.multiplyScalar((1-length/dist)*share/free);
      if(!p.fixed[i]) a.add(d);
      if(!p.fixed[j]) b.sub(d);
    }
    const last=pass===passes-1&&contact;
    if(last&&p.selfContact){
      const buffer=p.contactPositions;
      for(let i=0;i<p.points.length;i++) p.points[i].toArray(buffer,i*3);
      if(p.selfContact(buffer,fabric.thickness*2*scale/.46))
        for(let i=0;i<p.points.length;i++) if(!p.fixed[i]) p.points[i].fromArray(buffer,i*3);
    }
    // One exact contact pass at the end of the constraint solve. The proxy still
    // runs its original four passes on static or over-budget bodies.
    if(!surface||last) for(let i=0;i<p.points.length;i++) if(!p.fixed[i]){
      const v=p.points[i];
      if(surface){
        const hit=p.contact.copy(v).applyMatrix4(p.toBody);
        const previous=p.priorContact.copy(p.previous[i]).applyMatrix4(p.toBody);
        if(surface.project(hit,fabric?fabric.thickness*scale/.46:scale*.035,scale*.65,previous,p.away)){
          hit.applyMatrix4(p.fromBody);
          // Being pushed out must not throw a point: in short steps that push would be a great speed.
          if(fabric) p.previous[i].add(hit).sub(v);
          v.copy(hit);
          if(fabric) p.previous[i].lerp(v,fabric.friction);
        }
      }else{
        for(const c of state.colliders) resolveCollision(v,c.center,c.radius);
      }
    }
    if(last&&fabric&&p.away&&surface?.spots) press(p,surface.spots(),fabric.thickness*scale/.46+.014);
  }
}

export function advance(mesh,state,elapsed,playing){
  syncBodyPose(mesh);
  const rate=state.solver?.rate??60;
  state.accumulator=playing?Math.min(.05,state.accumulator+elapsed):0;
  const steps=Math.floor(state.accumulator*rate+1e-9);
  state.accumulator-=steps/rate;
  let surface;
  if(steps){
    if(state.bodyCollider?.refresh()) surface=state.bodyCollider;
    const mode=surface?'skinned':'proxy';
    if(mode!==state.collisionMode){state.collisionMode=mode;state.onCollisionMode?.();}
  }
  for(const p of state.parts){
    pose(mesh,p);
    if(steps){
      p.motion.multiplyMatrices(p.inverse,p.last);
      for(let i=0;i<p.points.length;i++) if(!p.fixed[i]){
        p.points[i].applyMatrix4(p.motion);
        p.previous[i].applyMatrix4(p.motion);
      }
      if(surface){
        p.toBody.copy(p.mesh.matrix);
        p.fromBody.copy(p.toBody).invert();
        if(p.bone==='chest'&&!state.body.quad) p.away=(p.away??vec()).set(0,0,-1).transformDirection(p.toBody);
      }
      // Sample wind at each fixed substep, even when a display frame groups several.
      for(let n=0;n<steps;n++) step(p,state,surface,state.time+n/rate);
      write(p);
    }
    if(steps||!playing) p.last.copy(p.frame);
  }
  state.time+=steps/rate;
}

// Render from rest without losing a paused simulation or its velocity.
export function saveDrape(mesh,state){
  const {time,accumulator}=state;
  const saved=state.parts.map(p=>({
    points:p.points.map(v=>v.clone()),previous:p.previous.map(v=>v.clone()),last:p.last.clone()
  }));
  return ()=>{
    Object.assign(state,{time,accumulator});
    syncBodyPose(mesh);
    state.parts.forEach((p,i)=>{
      Object.assign(p,saved[i]);
      pose(mesh,p);
      write(p);
    });
  };
}
