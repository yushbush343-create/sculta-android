import * as T from '../vendor/three/build/three.module.js';

const marker='scultaMaterialGroups';
export function validOrderedMaterialGroups(groups,indexCount,materialCount){
 if(!Array.isArray(groups)||groups.length<2||groups.length>256||
   !Number.isInteger(materialCount)||materialCount<1||materialCount>8)return false;
 const slots=new Set();
 let covered=0;
 for(const [start,count,slot] of groups){
  if(!Number.isSafeInteger(start)||start!==covered||!Number.isSafeInteger(count)||count<=0||count%3||
     !Number.isInteger(slot)||slot<0||slot>=materialCount)return false;
  covered+=count;slots.add(slot);
 }
 return covered===indexCount&&slots.size===materialCount;
}

export function captureProjectMaterialGroups(mesh){
 const g=mesh.geometry,index=g?.index,materials=mesh.material;
 if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||Object.keys(g.morphAttributes).length||
    !index||!Array.isArray(materials)||g.drawRange.start!==0||g.drawRange.count<index.count||
    index.count>300000||g.attributes.position.count>100000)return;
 const groups=g.groups.map(({start,count,materialIndex})=>[start,count,materialIndex]);
 if(validOrderedMaterialGroups(groups,index.count,materials.length))return {version:1,groups,materialCount:materials.length};
}

export function projectMaterialIds(mesh){
 if(!Array.isArray(mesh.material))return;
 const captured=captureProjectMaterialGroups(mesh);
 if(!captured)throw Error('Paired materials need a static indexed mesh with complete, ordered groups across at most eight slots.');
 const ids=new Uint8Array(mesh.geometry.index.count/3);
 for(const [start,count,slot] of captured.groups)ids.fill(slot,start/3,(start+count)/3);
 return ids;
}

export function restoreProjectMaterialGroups(scene,associations,project){
 const nodes=[];
 scene.traverse(node=>{
  if(Object.hasOwn(node.userData,marker))nodes.push(node);
 });
 for(const node of nodes){
  const metadata=node.userData[marker];
  delete node.userData[marker];
  if(!project)continue;
  const {groups,materialCount}=metadata??{},error=()=>new Error('Invalid grouped material mesh in project.');
  if(metadata?.version!==1||!Array.isArray(groups)||groups.some(g=>!Array.isArray(g)||g.length!==3)||
     groups.length<2||groups.length>256||!node.isGroup||!node.parent)
   throw error();
  const meshId=associations?.get(node)?.meshes;
  if(!Number.isInteger(meshId))throw error();
  const parts=[];
  for(const child of node.children){
   const ref=associations.get(child);
   if(ref?.meshes!==meshId||ref.nodes!==undefined||!Number.isInteger(ref.primitives))continue;
   if(parts[ref.primitives]||ref.primitives<0||ref.primitives>=groups.length)
    throw error();
   parts[ref.primitives]=child;
  }
  const first=parts[0],firstGeometry=first?.geometry,vertexCount=firstGeometry?.attributes.position?.count;
  const count=groups.reduce((n,g)=>n+(Number.isSafeInteger(g[1])?g[1]:NaN),0);
  if(!Number.isInteger(vertexCount)||vertexCount<1||vertexCount>100000||
    !Number.isInteger(count)||count>300000||!validOrderedMaterialGroups(groups,count,materialCount))
   throw error();
  const attributes=Object.entries(firstGeometry.attributes),indices=new Uint32Array(count);
  const materials=new Array(materialCount),geometry=new T.BufferGeometry();
  for(let i=0;i<groups.length;i++){
   const p=parts[i],g=p?.geometry,[start,length,slot]=groups[i];
   if(!p?.isMesh||p.isSkinnedMesh||p.isInstancedMesh||p.children.length||!p.material?.isMaterial||
      Object.keys(g.morphAttributes).length||g.index?.count!==length||
      Object.keys(g.attributes).length!==attributes.length||attributes.some(([key,attr])=>g.attributes[key]!==attr)||
      !g.index.array.every(v=>Number.isInteger(v)&&v>=0&&v<vertexCount)||
      materials[slot]&&materials[slot]!==p.material)throw error();
   indices.set(g.index.array,start);
   materials[slot]=p.material;
   geometry.addGroup(start,length,slot);
  }
  for(const [name,attribute] of attributes)geometry.setAttribute(name,attribute);
  geometry.setIndex(new T.BufferAttribute(vertexCount<=65536?Uint16Array.from(indices):indices,1));
  const merged=new T.Mesh(geometry,materials),parent=node.parent,position=parent.children.indexOf(node);
  merged.name=node.name;
  merged.uuid=node.uuid;
  merged.userData=node.userData;
  merged.position.copy(node.position);merged.quaternion.copy(node.quaternion);merged.scale.copy(node.scale);
  merged.matrix.copy(node.matrix);merged.matrixAutoUpdate=node.matrixAutoUpdate;
  merged.visible=node.visible;merged.layers.mask=node.layers.mask;
  for(const child of [...node.children])if(!parts.includes(child))merged.add(child);
  node.removeFromParent();
  parent.add(merged);
  parent.children.splice(parent.children.indexOf(merged),1);
  parent.children.splice(position,0,merged);
  for(const g of new Set(parts.map(p=>p.geometry)))g.dispose();
 }
}
