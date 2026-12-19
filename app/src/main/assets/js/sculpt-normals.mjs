// Refresh only normals affected by a brush dab on indexed Float32 geometry.
// Match Three.js' area weighting and per-triangle Float32 rounding order.
const eligible=(attr,size,Type)=>attr?.itemSize===size&&!attr.isInterleavedBufferAttribute&&!attr.normalized&&attr.array instanceof Type;

function incidence(index,count){
  const offsets=new Uint32Array(count+1),triangles=new Uint32Array(index.length);
  for(let i=0;i<index.length;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2];
    if(a>=count||b>=count||c>=count||a===b||b===c||a===c)return null;
    offsets[a+1]++;offsets[b+1]++;offsets[c+1]++;
  }
  for(let i=1;i<offsets.length;i++)offsets[i]+=offsets[i-1];
  const ends=offsets.slice(0,count);
  for(let i=0;i<index.length;i++)triangles[ends[index[i]]++]=i-i%3;
  return {offsets,triangles};
}

function refresh(positions,indices,normals,{offsets,triangles},moved,count){
  if(moved.size>count/6)return false;
  const affected=new Set();
  for(const v of moved){
    for(let i=offsets[v];i<offsets[v+1];i++){
      const j=triangles[i];
      affected.add(indices[j]);affected.add(indices[j+1]);affected.add(indices[j+2]);
      if(affected.size>count/3)return false;
    }
  }
  for(const v of affected){
    let x=0,y=0,z=0;
    for(let i=offsets[v];i<offsets[v+1];i++){
      const j=triangles[i],a=3*indices[j],b=3*indices[j+1],c=3*indices[j+2];
      const cx=positions[c]-positions[b],cy=positions[c+1]-positions[b+1],cz=positions[c+2]-positions[b+2];
      const ax=positions[a]-positions[b],ay=positions[a+1]-positions[b+1],az=positions[a+2]-positions[b+2];
      x=Math.fround(x+(cy*az-cz*ay));y=Math.fround(y+(cz*ax-cx*az));z=Math.fround(z+(cx*ay-cy*ax));
    }
    const inv=1/(Math.sqrt(x*x+y*y+z*z)||1);
    normals[3*v]=x*inv;normals[3*v+1]=y*inv;normals[3*v+2]=z*inv;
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
      this.entry=null;geometry.computeVertexNormals();return;
    }
    const same=e?.index===index&&e.indexData===index.array&&e.indexVersion===index.version&&e.count===position.count;
    const topology=same?e.topology:incidence(index.array,position.count);
    const local=topology&&same&&e.position===position&&e.positionData===position.array&&
      e.positionVersion+1===position.version&&e.normal===normal&&e.normalData===normal.array&&
      e.normalVersion===normal.version&&refresh(position.array,index.array,normal.array,topology,moved,position.count);
    if(local){normal.needsUpdate=true;uploads?.mark(normal,local);}
    else{geometry.computeVertexNormals();normal=geometry.attributes.normal;}
    this.entry=eligible(normal,3,Float32Array)&&normal.count===position.count?
      {index,indexData:index.array,indexVersion:index.version,topology,count:position.count,
       position,positionData:position.array,positionVersion:position.version,
       normal,normalData:normal.array,normalVersion:normal.version}:null;
  }
}
