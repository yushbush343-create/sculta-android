import {copyLists,incidence,joinedNormals,sharedNormal} from './seams.mjs';

// Refresh only normals affected by a brush dab on indexed Float32 geometry.
const eligible=(attr,size,Type)=>attr?.itemSize===size&&!attr.isInterleavedBufferAttribute&&!attr.normalized&&attr.array instanceof Type;

function refresh(positions,indices,normals,around,moved,count,lists){
  const {offsets,triangles}=around;
  if(moved.size>count/6)return false;
  const affected=new Set();
  for(const v of moved){
    for(let i=offsets[v];i<offsets[v+1];i++){
      const j=triangles[i];
      affected.add(indices[j]);affected.add(indices[j+1]);affected.add(indices[j+2]);
      if(affected.size>count/3)return false;
    }
  }
  // Both sides of a UV seam share a normal.
  if(lists)for(const v of [...affected])for(const other of lists.get(v)??[])affected.add(other);
  for(const v of affected){
    const ids=lists?.get(v);
    if(!ids||ids[0]===v)sharedNormal(positions,indices,normals,around,ids??[v]);
  }
  return affected;
}

export class SculptNormalCache {
  update(geometry,moved,uploads){
    const {position}=geometry.attributes,index=geometry.index;
    let normal=geometry.attributes.normal,e=this.entry;
    if(!eligible(position,3,Float32Array)||position.count<4096||position.count>100000||
       !(eligible(index,1,Uint16Array)||eligible(index,1,Uint32Array))||
       !index.count||index.count%3||index.count>600000){
      this.entry=null;joinedNormals(geometry);return;
    }
    const same=e?.index===index&&e.indexData===index.array&&e.indexVersion===index.version&&e.count===position.count;
    const topology=same?e.topology:incidence(index.array,position.count);
    const local=topology&&same&&e.position===position&&e.positionData===position.array&&
      e.positionVersion+1===position.version&&e.normal===normal&&e.normalData===normal.array&&
      e.normalVersion===normal.version&&refresh(position.array,index.array,normal.array,topology,moved,position.count,copyLists(geometry));
    if(local){normal.needsUpdate=true;uploads?.mark(normal,local);}
    else{joinedNormals(geometry,topology);normal=geometry.attributes.normal;}
    this.entry=eligible(normal,3,Float32Array)&&normal.count===position.count?
      {index,indexData:index.array,indexVersion:index.version,topology,count:position.count,
       position,positionData:position.array,positionVersion:position.version,
       normal,normalData:normal.array,normalVersion:normal.version}:null;
  }
}
