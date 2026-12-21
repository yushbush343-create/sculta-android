import * as T from '../vendor/three/build/three.module.js';

// Roblox Creator Hub character-bodies/specifications and dynamic-heads/specifications.
// Scene distances are meters. Report bounds in studs using the standard 28 cm reference.
export const stud=.28;
const sides=['Left','Right'];
const parents={Root:null,HumanoidRootNode:'Root',LowerTorso:'HumanoidRootNode',UpperTorso:'LowerTorso',Head:'UpperTorso'};
const anchors={
  Head:{FaceCenter:[0,0,0],FaceFront:[0,0,1],Hat:[0,1,0],Hair:[0,.8,0]},
  UpperTorso:{LeftCollar:[.75,.92,0],RightCollar:[-.75,.92,0],Neck:[0,1,0],BodyBack:[0,0,-1],BodyFront:[0,0,1]},
  LowerTorso:{Root:[0,0,0],WaistFront:[0,0,1],WaistBack:[0,0,-1],WaistCenter:[0,.25,0]}
};
for(const side of sides){
  for(const limb of ['Arm','Leg']){
    const upper=side+'Upper'+limb,lower=side+'Lower'+limb;
    parents[upper]=limb==='Arm'?'UpperTorso':'LowerTorso';
    parents[lower]=upper;
    parents[side+(limb==='Arm'?'Hand':'Foot')]=lower;
  }
  anchors[side+'UpperArm']={[side+'Shoulder']:[0,.85,0]};
  anchors[side+'Hand']={[side+'Grip']:[0,0,0]};
  anchors[side+'Foot']={[side+'Foot']:[0,0,0]};
}
const parts=Object.keys(parents).slice(2);
export const markers=Object.entries(anchors).flatMap(([part,list])=>
  Object.entries(list).map(([key,offset])=>({part,name:key+'_Att',offset})));
const required=['LeftEyeClosed','RightEyeClosed','EyesLookDown','JawDrop','Pucker','LeftLipCornerPuller',
  'RightLipCornerPuller','ChinRaiser','ChinRaiserUpperLip','LeftCheekRaiser','RightCheekRaiser',
  'LeftInnerBrowRaiser','RightInnerBrowRaiser','LeftLipCornerDown','RightLipCornerDown',
  'LeftLowerLipDepressor','RightLowerLipDepressor'];

// Rounded, closed sections with a duplicated UV seam. The front faces +Z.
function shell(name,center,size,index,palette){
  const head=name==='Head',torso=name==='UpperTorso';
  const count=head?32:12,positions=[],colors=[],uv=[],tri=[],joints=[],weights=[];
  const rings=head?[-1,-.9,-.68,-.55,-.4,-.32,-.13,.13,.32,.4,.62,.86,1]:[-1,-.84,-.62,-.46,.46,.64,.84,1];
  const [main,trim,dark,glow]=palette;
  const rounded=x=>Math.sign(x)*Math.pow(Math.abs(x),.58);
  for(let row=0;row<rings.length;row++){
    const y=rings[row],edge=Math.abs(y);
    const r=edge===1?.73:edge>.8?.94:1;
    for(let i=0;i<=count;i++){
      const a=((i%count)/count-.5)*Math.PI*2;
      const x=r*rounded(Math.sin(a)),z=r*rounded(Math.cos(a));
      const v=new T.Vector3(x,y,z).multiply(size).multiplyScalar(.5).add(center);
      positions.push(...v.toArray());
      const b=Math.abs(i-count/2);
      let color=/Hand|Foot|LowerTorso|UpperLeg/.test(name)?dark:main;
      if(edge===1||row===2) color=trim;
      if(torso&&z>.5&&Math.abs(x)<.5&&edge<.5) color=glow;
      if(head&&edge<=.4&&b<=7) color=edge<.2&&b===2?glow:dark;
      colors.push(...color.toArray());
      uv.push(i/count,(y+1)*.33);
      joints.push(index,0,0,0);weights.push(1,0,0,0);
      if(row&&i){
        const k=positions.length/3-1,l=k-count-1;
        tri.push(l-1,l,k,k,k-1,l-1);
      }
    }
  }
  const end=(rings.length-1)*(count+1);
  // Keep each cap on its own UV island, with a hard normal at the rim.
  for(const start of [0,end]){
    const first=positions.length/3;
    for(let i=0;i<count;i++){
      const k=(start+i)*3;
      positions.push(positions[k],positions[k+1],positions[k+2]);
      colors.push(colors[k],colors[k+1],colors[k+2]);
      joints.push(index,0,0,0);weights.push(1,0,0,0);
      const x=(positions[k]-center.x)/size.x,z=(positions[k+2]-center.z)/size.z;
      uv.push((start?.75:.25)+x*.4,.83+z*(start?-.4:.4));
    }
    for(let i=1;i<count-1;i++){
      if(start) tri.push(first,first+i,first+i+1);
      else tri.push(first,first+i+1,first+i);
    }
  }
  const g=new T.BufferGeometry();
  for(const [key,data,width] of [['position',positions,3],['color',colors,3],['uv',uv,2],['skinWeight',weights,4]])
    g.setAttribute(key,new T.Float32BufferAttribute(data,width));
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(joints,4));
  g.setIndex(tri);g.computeVertexNormals();g.computeBoundingBox();
  return g;
}

function anchorPoint(bounds,offset){
  return bounds.getSize(new T.Vector3()).multiplyScalar(.5).multiply(new T.Vector3(...offset))
    .add(bounds.getCenter(new T.Vector3()));
}

export function starter(kind,percent){
  if(!['Harbor','Summit'].includes(kind)||!Number.isInteger(percent)||percent<85||percent>125)
    throw Error('Choose an R15 starter and scale from 85 to 125%.');
  const tall=kind==='Summit',leg=tall?1.24:1,w=tall?.9:1;
  const palette=(tall?[0x704ab8,0xffb647,0x211e40,0xffeed0]:[0x158c94,0xf27539,0x14283f,0x91ffea]).map(x=>new T.Color(x));
  const vec=(...xyz)=>new T.Vector3(...xyz).multiplyScalar(stud*percent/100);
  const layout={
    LowerTorso:[[0,0,0],[1.6*w,.66,.91],[0,0,0]],
    UpperTorso:[[0,.96,0],[1.85*w,1.35,1],[0,.3,0]],
    Head:[[0,2.25,0],[1.37,1.33,1.24],[0,1.59,0]]
  };
  for(const side of sides){
    const sign=side==='Left'?1:-1,x=sign*(.92*w+.35),hip=sign*.42*w;
    layout[side+'UpperArm']=[[x,1.12,0],[.74,1.24,.76],[x,1.44,0]];
    layout[side+'LowerArm']=[[x,.07,0],[.66,.97,.72],[x,.52,0]];
    layout[side+'Hand']=[[x,-.61,.04],[.61,.55,.63],[x,-.37,0]];
    layout[side+'UpperLeg']=[[hip,-.26-.53*leg,0],[.79*w,1.15*leg,.85],[hip,-.26,0]];
    layout[side+'LowerLeg']=[[hip,-.26-1.58*leg,0],[.75*w,1.05*leg,.8],[hip,-.26-1.07*leg,0]];
    layout[side+'Foot']=[[hip,-.43-2.08*leg,.16],[.8*w,.48,1.16],[hip,-.26-2.08*leg,0]];
  }
  const material=new T.MeshStandardMaterial({vertexColors:true,roughness:.51});
  material.name=kind+' enamel';
  return assemble({name:kind,percent,material,pivots:Object.fromEntries(parts.map(name=>[name,layout[name][2]])),
    geometry:(name,index)=>shell(name,vec(...layout[name][0]),vec(...layout[name][1]),index,palette)});
}

// Rigid parts on one shared R15 skeleton. Pivots are in studs, geometry in meters at the bind pose.
export function assemble({name:title,percent,material,pivots,geometry}){
  const root=new T.Scene(),rig=new T.Group();
  root.userData.r15Percent=percent;
  root.name=title;rig.name='Skeleton';root.add(rig);
  const bones=[],byName=new Map(),definitions=[];
  const pivot=name=>new T.Vector3(...(pivots[name]??[0,0,0])).multiplyScalar(stud*percent/100);
  for(const [name,parentId] of Object.entries(parents)){
    const b=new T.Bone();
    b.name=b.userData.scultaBoneId=name;
    b.position.copy(pivot(name).sub(pivot(parentId)));
    (byName.get(parentId)??rig).add(b);
    byName.set(name,b);bones.push(b);
    definitions.push({name,id:name,parentId,restTransform:{position:b.position.toArray(),quaternion:[0,0,0,1],scale:[1,1,1]}});
  }
  root.updateMatrixWorld(true);
  const skeleton=new T.Skeleton(bones);
  for(const name of parts){
    const m=new T.SkinnedMesh(geometry(name,bones.indexOf(byName.get(name))),material);
    m.name=name+'_Geo';
    if(name==='LowerTorso') m.userData.scultaAnimationId='r15-body';
    root.add(m);m.bind(skeleton,new T.Matrix4());
  }
  const mark=new T.MeshStandardMaterial({color:0xffba48});
  for(const {name,part,offset} of markers){
    const m=new T.Mesh(new T.BoxGeometry(.013,.013,.013),mark);
    m.name=name;
    m.position.copy(anchorPoint(root.getObjectByName(part+'_Geo').geometry.boundingBox,offset));
    if(name.includes('Grip')) m.rotation.x=Math.PI/2;
    m.position.sub(pivot(part));
    byName.get(part).add(m);
  }
  return {root,animation:{rigs:[{meshObjectId:'r15-body',bones:definitions,tracks:[]}]}};
}

function partBox(mesh){
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
}
// Evaluate attachments against the bind pose even while the character is posed.
function restParent(marker,mesh){
  const index=mesh?.skeleton?.bones.indexOf(marker.parent)??-1;
  if(index<0) return marker.parent.matrixWorld.clone();
  return mesh.matrixWorld.clone().multiply(mesh.bindMatrix.clone().invert())
    .multiply(mesh.skeleton.boneInverses[index].clone().invert());
}
export function locate(root,name){
  const marker=markers.find(m=>m.name===name);
  if(!marker) throw Error('Choose an attachment.');
  root?.updateWorldMatrix(true,true);
  const obj=root?.getObjectByName(name),part=root?.getObjectByName(marker.part+'_Geo');
  if(!obj?.isMesh||!part?.isMesh) throw Error('Missing '+name+' or '+marker.part+'_Geo.');
  const target=anchorPoint(partBox(part),marker.offset);
  return {obj,target:target.applyMatrix4(restParent(obj,part).invert())};
}

export function inspectR15(root){
  const errors=new Set(),fail=s=>errors.add(s);
  const meshes=new Map(),bounds=new Map(),skeletons=new Set();
  root?.updateWorldMatrix(true,true);
  root?.traverseVisible(m=>{
    if(!m.isMesh||m.userData.componentOverlay) return;
    if(meshes.has(m.name)) fail('Duplicate '+m.name);
    meshes.set(m.name,m);
  });
  const budgets=new Map(),total=new T.Box3();
  let found=0;
  for(const part of parts){
    const name=part+'_Geo',m=meshes.get(name);
    if(!m){fail('Missing '+name);continue;}
    found++;
    const g=m.geometry,{position,skinIndex:j,skinWeight:w}=g.attributes;
    if(!position?.count){fail(name+' has no vertices');continue;}
    const box=partBox(m);
    bounds.set(part,box);total.union(box);
    if(!m.matrixWorld.equals(new T.Matrix4())) fail(name+' freeze position, rotation and scale');
    const side=part.startsWith('Left')?'Left':'Right';
    const asset=part==='Head'?'Head':part.endsWith('Torso')?'Torso':side+(/Leg|Foot/.test(part)?'Leg':'Arm');
    if(!budgets.has(asset)) budgets.set(asset,{box:new T.Box3(),tris:0});
    const group=budgets.get(asset);
    group.box.union(box);group.tris+=(g.index?.count??position.count)/3;
    const bones=m.skeleton?.bones;
    if(!bones||!j||!w||w.itemSize!==4||j.itemSize!==4||j.count!==position.count||w.count!==position.count){
      fail(name+' needs skin weights and four joint slots');continue;
    }
    skeletons.add(m.skeleton);
    for(let i=0;i<position.count;i++){
      let sum=0;
      for(let k=0;k<4;k++){
        const weight=w.getComponent(i,k),bone=bones[j.getComponent(i,k)];
        if(!bone||!Number.isFinite(weight)||weight<0) fail(name+' invalid skin weights or joint');
        if(weight>0&&bone?.name==='Root') fail(name+' Root influence');
        sum+=weight;
      }
      if(Math.abs(sum-1)>.0001) fail(name+' weights must total one');
    }
  }
  const sizes={Head:[4000,[.5,.5,.5],[3,3,3]],Torso:[1750,[.4,.65,.4],[4,4,4]],
    Arm:[1248,[.15,.5,.15],[2,4.5,2]],Leg:[1248,[.15,.5,.15],[2,4.5,2]],Total:[10742,[1,4,.5],[8,10,4]]};
  budgets.set('Total',{box:total,tris:[...budgets.values()].reduce((s,b)=>s+b.tris,0)});
  for(const [name,{box,tris}] of budgets){
    const [max,lo,hi]=sizes[name.replace(/^(Left|Right)/,'')];
    if(tris>max) fail(name+' exceeds '+max+' triangles');
    if(box.getSize(new T.Vector3()).divideScalar(stud).toArray().some((v,i)=>!Number.isFinite(v)||v<lo[i]-.001||v>hi[i]+.001))
      fail(name+' scale outside I-pose bounds');
  }
  let reference;
  for(const s of skeletons){
    const joints=new Map(s.bones.map(b=>[b.name,b]));
    if(joints.size!==s.bones.length) fail('Duplicate joint names');
    for(const [name,parent] of Object.entries(parents)){
      const b=joints.get(name);
      if(!b){fail('Missing joint '+name);continue;}
      if(reference&&reference.get(name)!==b) fail('Body parts must share joints');
      if(parent?b.parent!==joints.get(parent):b.parent?.isBone) fail(name+' parent should be '+(parent||'the rig'));
      if(['Root','LowerTorso'].includes(name)&&b.getWorldPosition(new T.Vector3()).length()>1e-5) fail(name+' pivot must be at origin');
    }
    reference=joints;
  }
  let attachments=0;
  for(const {name,part,offset} of markers){
    const m=meshes.get(name),box=bounds.get(part);
    if(!m){fail('Missing '+name);continue;}
    attachments++;
    if(!box) continue;
    if(m.parent.isBone&&m.parent.name!==part) fail(name+' should follow '+part);
    const rest=restParent(m,meshes.get(part+'_Geo')).multiply(m.matrix);
    const p=new T.Vector3().setFromMatrixPosition(rest);
    const delta=p.clone().sub(box.getCenter(new T.Vector3()));
    if(name==='Root_Att'&&p.length()>1e-5) fail('Root_Att must be at origin');
    if(!box.clone().expandByScalar(.001).containsPoint(p)||offset.some((v,i)=>v*delta.getComponent(i)<-.001))
      fail(name+' outside expected region of '+part);
    if(name.includes('Grip')&&Math.abs(new T.Vector3(0,1,0).transformDirection(rest).y)>.01)
      fail(name+' grip must be perpendicular to the arm');
  }
  let outerCages=0;
  for(const [name,m] of meshes){
    if(!/_OuterCage$/i.test(name)) continue;
    outerCages++;
    const {position,uv}=m.geometry.attributes;
    if(!position?.count||position.itemSize!==3){fail(name+' missing cage vertices');continue;}
    if(!uv||uv.itemSize!==2||uv.count!==position.count) fail(name+' missing or mismatched UVs');
    for(let i=0;i<position.count;i++){
      if(![position.getX(i),position.getY(i),position.getZ(i)].every(Number.isFinite)) fail(name+' invalid vertex');
      if(uv&&(!Number.isFinite(uv.getX(i))||!Number.isFinite(uv.getY(i)))) fail(name+' invalid UV');
    }
    const index=m.geometry.index;
    if((index?.count??position.count)%3||index?.count===0) fail(name+' incomplete triangles');
    if(index) for(let i=0;i<index.count;i++){
      const v=index.getX(i);
      if(!Number.isInteger(v)||v<0||v>=position.count){fail(name+' invalid vertex index');break;}
    }
  }
  const head=meshes.get('Head_Geo');
  const missing=required.filter(key=>{
    const i=head?.morphTargetDictionary?.[key];
    const target=head?.geometry.morphAttributes.position?.[i];
    const base=head?.geometry.attributes.position;
    if(!Number.isInteger(i)||!target||target.itemSize!==3||target.count!==base?.count) return true;
    let moved=false;
    for(let v=0;v<target.count;v++) for(let c=0;c<3;c++){
      const delta=target.getComponent(v,c)-(head.geometry.morphTargetsRelative?0:base.getComponent(v,c));
      if(!Number.isFinite(delta)) return true;
      if(Math.abs(delta)>1e-7) moved=true;
    }
    return !moved;
  });
  return {parts:found,attachments,outerCages,height:total.getSize(new T.Vector3()).y/stud,errors:[...errors],missing};
}
