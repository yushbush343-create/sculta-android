import {inheritRegions, saveRegions, restoreRegions} from './regions.mjs';
import * as THREE from '../vendor/three/build/three.module.js';
import {bytesToBase64,base64ToBytes} from './core.mjs';
import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {joinedNormals,setSoftCopies,softCopies} from './seams.mjs';
import {compose} from './sculpt-layers.mjs';
import {validOrderedMaterialGroups} from './project-material-groups.mjs';

// Keep live geometry out of Three.js userData and ordinary GLB exports.
export const levelsFor = new WeakMap();
export const MAX_TRIANGLES = 40000;
// The light person's 3,634 faces reach 58,144 at level two. Keep the
// exception inside the existing 60k project and vertex limits.
export function levelTriangleLimit(state){
  return state?.characterRest&&state.active===1?58400:MAX_TRIANGLES;
}
export const MAX_LEVEL = 5;
const MAX_VERTICES = 60000;
const UV_ATTRIBUTES=['uv','uv1','uv2','uv3'];
const LEVEL_ATTRIBUTES=['position',...UV_ATTRIBUTES,'color'];

const readGroups=geometry=>geometry.groups.map(({start,count,materialIndex})=>[start,count,materialIndex]);
function requireLevelGroups(groups,count,materialCount){
  if(!Array.isArray(groups)||groups.some(g=>!Array.isArray(g)||g.length!==3)||
     !validOrderedMaterialGroups(groups,count,materialCount))
    throw Error('Invalid subdivision material groups.');
}

export function startLevels(geometry,mask,{materialCount=0,characterRest=false}={}) {
  const position=geometry.attributes.position;
  if (!geometry.index || !position || !geometry.index.count || geometry.index.count%3 ||
      position.itemSize!==3 || position.count>MAX_VERTICES ||
      !geometry.index.array.every(i=>i<position.count))
    throw Error('Select an indexed triangle mesh within the vertex limit.');
  if (Object.keys(geometry.attributes).some(name=>name!=='normal'&&!LEVEL_ATTRIBUTES.includes(name)))
    throw Error('This mesh has unsupported vertex attributes. Export a simplified copy first.');
  const {color}=geometry.attributes;
  for(let i=1;i<UV_ATTRIBUTES.length;i++){
    if(geometry.attributes[UV_ATTRIBUTES[i]]&&!geometry.attributes[UV_ATTRIBUTES[i-1]])
      throw Error('UV'+i+' support requires UV'+(i-1)+' on the base mesh.');
  }
  for(const [name,attr,widths] of [...UV_ATTRIBUTES.map((key,i)=>['UV'+i,geometry.attributes[key],[2]]),['Color',color,[3,4]]]){
    if(attr&&(!widths.includes(attr.itemSize)||attr.count!==position.count))
      throw Error(name+' vertex count or item size does not match mesh positions.');
  }
  if(materialCount)requireLevelGroups(readGroups(geometry),geometry.index.count,materialCount);
  return {active:0,levels:[{geometry,mask}],...(characterRest?{characterRest:true}:{}),...(materialCount?{materialCount}:{})};
}

export function refreshGeometry(geometry) {
  geometry.attributes.position.needsUpdate=true;
  joinedNormals(geometry);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

function interpolate(source,width,pairs) {
  const values=new Float32Array(source.length+pairs.length/2*width);
  values.set(source);
  let cursor=source.length;
  for(let i=0;i<pairs.length;i+=2) {
    for(let axis=0;axis<width;axis++) {
      values[cursor++]=(source[width*pairs[i]+axis]+source[width*pairs[i+1]+axis])*0.5;
    }
  }
  return values;
}

function attributeData(attr) {
  if (!attr.isInterleavedBufferAttribute && !attr.normalized) return new Float32Array(attr.array);
  const data=new Float32Array(attr.itemSize*attr.count);
  for(let i=0;i<attr.count;i++) for(let j=0;j<attr.itemSize;j++)
    data[i*attr.itemSize+j]=attr.getComponent(i,j);
  return data;
}

// Loop interior weights, with all open edges pinned to preserve imported seams and hard edges.
// `first` names the copies of points that a UV seam split: they follow the stencil of the whole point.
// Store the index-only stencils for coarse-edit rebuilds; regenerate them on load.
function smoothStencil(source,index,edgeIds,first){
  const one=v=>first?first[v]:v,topology=buildSculptConnectivity(source,first?index.map(one):index),n=topology.vertexCount;
  const count=new Uint32Array(n),pinned=new Uint8Array(n),opposite=new Int32Array(2*edgeIds.size).fill(-1),across=new Map();
  for(const {a,b,faces} of topology.edges){
    count[a]++;count[b]++;
    if(faces.length===1){pinned[a]=1;pinned[b]=1;continue;}
    across.set(Math.min(a,b)*n+Math.max(a,b),faces.map(f=>topology.faces[f].find(id=>id!==a&&id!==b)));
  }
  for(const [key,id] of edgeIds){
    const a=one(Math.floor(key/n)),b=one(key%n);
    across.get(Math.min(a,b)*n+Math.max(a,b))?.forEach((v,i)=>{opposite[2*(id-n)+i]=v;});
  }
  const own=new Uint32Array(n+1),offset=new Uint32Array(n+1),blend=new Float64Array(n);
  for(let v=0;v<n;v++)own[v+1]=own[v]+count[v];
  const around=new Uint32Array(own[n]),write=own.slice(0,n);
  for(const {a,b} of topology.edges){around[write[a]++]=b;around[write[b]++]=a;}
  for(let v=0;v<n;v++){
    const f=one(v);offset[v+1]=offset[v]+count[f];
    if(!pinned[f]&&count[f]>=3)blend[v]=.625-(.375+.25*Math.cos(2*Math.PI/count[f]))**2;
  }
  let neighbors=around;
  if(first){neighbors=new Uint32Array(offset[n]);for(let v=0;v<n;v++)neighbors.set(around.subarray(own[one(v)],own[one(v)+1]),offset[v]);}
  return {offset,neighbors,blend,opposite};
}
// Copies of the finer level: old points keep theirs, and an edge that a seam split has two middles.
function finerCopies(first,pairs){
  const n=first.length,out=new Uint32Array(n+pairs.length/2),middle=new Map();
  out.set(first);
  for(let i=0;i<pairs.length;i+=2){
    const a=first[pairs[i]],b=first[pairs[i+1]],key=Math.min(a,b)*n+Math.max(a,b),v=n+i/2;
    if(!middle.has(key))middle.set(key,v);
    out[v]=middle.get(key);
  }
  return out;
}

export function predictPositions(source,pairs,smooth){
  const out=interpolate(source,3,pairs);
  if(!smooth)return out;
  const {offset,neighbors,blend,opposite}=smooth;
  for(let v=0;v<blend.length;v++)if(blend[v]){
    const first=offset[v],end=offset[v+1],weight=blend[v]/(end-first);
    for(let k=0;k<3;k++){
      let sum=0;
      for(let j=first;j<end;j++)sum+=source[3*neighbors[j]+k];
      out[3*v+k]=(1-blend[v])*source[3*v+k]+weight*sum;
    }
  }
  for(let j=0;j<pairs.length;j+=2)if(opposite[j]>=0){
    const [a,b,c,d]=[pairs[j],pairs[j+1],opposite[j],opposite[j+1]];
    for(let k=0;k<3;k++)out[source.length+j/2*3+k]=.375*(source[3*a+k]+source[3*b+k])+
      .125*(source[3*c+k]+source[3*d+k]);
  }
  return out;
}

export function subdivide(state,method='linear',layers) {
  if(!['linear','smooth'].includes(method))throw Error('Invalid subdivision method.');
  const {levels,active}=state;
  if(active!==levels.length-1) throw Error('Switch to the highest level before subdividing.');
  const parent=levels[active], source=parent.geometry;
  const index=source.index.array, n=source.attributes.position.count;
  const groups=state.materialCount?readGroups(source):null;
  if(groups)requireLevelGroups(groups,index.length,state.materialCount);
  const limit=levelTriangleLimit(state);
  if(active>=MAX_LEVEL || index.length*4>limit*3)
    throw Error('Mobile limit reached. Use at most 5 subdivisions and '+limit.toLocaleString()+' triangles.');
  const edges=new Map(), pairs=[];
  function midpoint(a,b) {
    const key=Math.min(a,b)*n+Math.max(a,b);
    if(!edges.has(key)) {
      if(n+edges.size>=MAX_VERTICES) throw Error('Mobile vertex limit reached.');
      edges.set(key,n+edges.size);
      pairs.push(a,b);
    }
    return edges.get(key);
  }
  const triangles=new Uint32Array(index.length*4);
  for(let i=0;i<index.length;i+=3) {
    const a=index[i], b=index[i+1], c=index[i+2];
    const ab=midpoint(a,b), bc=midpoint(b,c), ca=midpoint(c,a);
    triangles.set([a,ab,ca, ab,b,bc, ca,bc,c, ab,bc,ca],4*i);
  }
  const sourcePositions=attributeData(source.attributes.position);
  const first=softCopies(source),smooth=method==='smooth'?smoothStencil(sourcePositions,index,edges,first):null;
  const positions=predictPositions(sourcePositions,pairs,smooth);
  // Both subdivision stencils are linear. Apply the identical weights to
  // authored displacements, including layers currently hidden or locked.
  let refined;
  if(layers){
    if(positions.length>120000||layers.base.length!==sourcePositions.length)
      throw Error('Subdivision needs matching layers and at most 40,000 output vertices.');
    const predict=values=>{
      if(values.length!==sourcePositions.length)throw Error('Layer subdivision topology changed.');
      const result=predictPositions(values,pairs,smooth);
      if(!result.every(Number.isFinite))throw Error('Layer subdivision overflow.');
      return result;
    };
    refined={...layers,base:predict(layers.base),items:layers.items.map(item=>({...item,delta:predict(item.delta)}))};
    const visible=compose(refined);
    if(visible.some((value,i)=>Math.abs(value-positions[i])>1e-5*Math.max(1,Math.abs(value))))
      throw Error('Cannot subdivide this layer stack without changing its visible surface.');
    positions.set(visible);
  }
  const finer=first&&finerCopies(first,pairs);
  if(smooth)buildSculptConnectivity(positions,finer?triangles.map(v=>finer[v]):triangles);
  const geometry=new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(triangles,1));
  // Each parent triangle emits four contiguous children in the same slot.
  if(groups)for(const [start,count,slot] of groups)geometry.addGroup(start*4,count*4,slot);
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  for(const name of LEVEL_ATTRIBUTES) {
    const attr=source.attributes[name];
    if(name!=='position'&&attr)geometry.setAttribute(name,new THREE.BufferAttribute(interpolate(attributeData(attr),attr.itemSize,pairs),attr.itemSize));
  }
  setSoftCopies(geometry,finer);
  refreshGeometry(geometry);
  inheritRegions(source,geometry);
  levels.push({geometry,method,smooth,pairs:new Uint32Array(pairs),detail:new Float64Array(positions.length),
    mask:parent.mask && interpolate(parent.mask,1,pairs)});
  state.active++;
  if(refined)commitDetail(state,state.active);
  return refined;
}

// Rebuild using the same method that created the level, retaining authored detail.
function updateLevel(state,i,capture) {
  const level=state.levels[i],parent=state.levels[i-1].geometry.attributes.position;
  const source=parent.isInterleavedBufferAttribute||parent.normalized?attributeData(parent):parent.array;
  const predicted=predictPositions(source,level.pairs,level.smooth);
  const position=level.geometry.attributes.position.array;
  if(capture){
    for(let j=0;j<position.length;j++)level.detail[j]=position[j]-predicted[j];
  }else{
    for(let j=0;j<position.length;j++)if(level.detail[j]!==0)predicted[j]+=level.detail[j];
    if(!predicted.every(Number.isFinite))throw Error('Invalid detail coordinates.');
    position.set(predicted);
    refreshGeometry(level.geometry);
  }
}

export function commitDetail(state,level) {
  if(level) updateLevel(state,level,true);
  for(let i=level+1;i<state.levels.length;i++) updateLevel(state,i,false);
}

// Compose the new hierarchy before replacing any finer buffer. Keep the fine
// layer deltas separate from the unlayered rest detail.
export function rebaseCoarseLayers(state,index,layers,recordedBase){
  const highest=state.levels.length-1,top=state.levels[highest],old=top.geometry.attributes.position.array;
  if(index<0||index>=highest||layers.base.length!==old.length||
     recordedBase&&recordedBase.length!==old.length)throw Error('Layered subdivision topology changed.');
  const pending=[];
  let source=attributeData(state.levels[index].geometry.attributes.position);
  for(let n=index+1;n<highest;n++){
    const level=state.levels[n],next=predictPositions(source,level.pairs,level.smooth);
    for(let i=0;i<next.length;i++)if(level.detail[i]!==0)next[i]+=level.detail[i];
    if(!next.every(Number.isFinite))throw Error('Invalid detail coordinates.');
    pending.push(next);
    source=next;
  }
  const predicted=predictPositions(source,top.pairs,top.smooth);
  const base=recordedBase??Float32Array.from(predicted,(value,i)=>{
    const unlayered=layers.base[i],previousPrediction=old[i]-top.detail[i];
    return value===previousPrediction?unlayered:value+(unlayered-previousPrediction);
  });
  const result={...layers,base},composed=compose(result);
  if(index)updateLevel(state,index,true);
  pending.push(composed);
  pending.forEach((points,i)=>{
    const level=state.levels[index+1+i];
    level.geometry.attributes.position.array.set(points);
    refreshGeometry(level.geometry);
  });
  for(let i=0;i<composed.length;i++)top.detail[i]=composed[i]-predicted[i];
  return result;
}

function encode(array) {
  return bytesToBase64(new Uint8Array(array.buffer,array.byteOffset,array.byteLength));
}

function compactLevelDetail(detail){
  if(!detail)return;
  const changed=v=>v!==0||Object.is(v,-0);
  let count=0;
  for(const v of detail){
    if(changed(v)&&++count*12+64>=detail.byteLength)return;
  }
  const indices=new Uint32Array(count),values=new Float64Array(count);
  for(let i=0,j=0;i<detail.length;i++){
    if(changed(detail[i])){indices[j]=i;values[j++]=detail[i];}
  }
  return {indices:encode(indices),values:encode(values)};
}

function matchesInheritedMask({mask,pairs},parent){
  if(!mask||!parent||mask.length!==parent.length+pairs.length/2)return false;
  for(let i=0;i<parent.length;i++)if(!Object.is(mask[i],parent[i]))return false;
  for(let i=0;i<pairs.length;i+=2){
    if(!Object.is(mask[parent.length+i/2],Math.fround((parent[pairs[i]]+parent[pairs[i+1]])*.5)))return false;
  }
  return true;
}

export function packLevels(state,{compactDetail=false,compactMasks=false}={}) {
  const base=state.levels[0].geometry;
  const attributes={};
  for(const name of LEVEL_ATTRIBUTES) {
    const attr=base.attributes[name];
    if(attr) attributes[name]={width:attr.itemSize,data:encode(attributeData(attr))};
  }
  const {materialCount}=state,groups=materialCount?readGroups(base):null;
  if(groups)requireLevelGroups(groups,base.index.count,materialCount);
  const patches=compactDetail?state.levels.map(level=>compactLevelDetail(level.detail)):[];
  const inherit=compactMasks?state.levels.map((level,i)=>i>0&&matchesInheritedMask(level,state.levels[i-1].mask)):[];
  const first=softCopies(base),seams=first&&Uint32Array.from([...first].flatMap((f,i)=>f===i?[]:[i,f]));
  const version=seams?8:attributes.uv2?7:inherit.some(Boolean)?6:patches.some(Boolean)?5:groups?4:state.levels.some(level=>level.method==='smooth')?3:attributes.uv1?2:1;
  return {version,active:state.active,attributes,indices:encode(new Uint32Array(base.index.array)),...(seams?{seams:encode(seams)}:{}),
    ...(groups?{groups,materialCount}:{}),
    levels:state.levels.map(({geometry,detail,mask,method},i)=>({
      regions:saveRegions(geometry),...(method==='smooth'?{method}:{}),
      ...(patches[i]?{detailSparse:patches[i]}:{detail:detail && encode(detail)}),
      ...(inherit[i]?{maskInherited:true}:{mask:mask && encode(mask)})
    }))};
}

function decode(data,Type,max) {
  if(typeof data!=='string' || data.length>4*Math.ceil(max*Type.BYTES_PER_ELEMENT/3))
    throw Error('Invalid level data size.');
  const array=new Type(base64ToBytes(data).buffer);
  if(!array.length || array.length>max || !array.every(Number.isFinite))
    throw Error('Invalid level data.');
  return array;
}

function unpackCompactDetail(patch,size){
  const fail=()=>{throw Error('Invalid sparse subdivision detail.');};
  if(!patch||typeof patch.indices!=='string'||typeof patch.values!=='string')fail();
  const detail=new Float64Array(size);
  if(patch.indices===''&&patch.values==='')return detail;
  let indices,values;
  try{indices=decode(patch.indices,Uint32Array,size);values=decode(patch.values,Float64Array,indices.length);}
  catch{fail();}
  if(indices.length!==values.length||indices.some((v,i)=>v>=size||i>0&&v<=indices[i-1]))fail();
  for(let i=0;i<indices.length;i++)detail[indices[i]]=values[i];
  return detail;
}

function unpackSeams(saved,position){
  const n=position.count,first=Uint32Array.from({length:n},(_,i)=>i),pairs=decode(saved,Uint32Array,2*n),at=(v,k)=>position.array[3*v+k];
  for(let i=0;i<pairs.length;i+=2){
    const [v,f]=[pairs[i],pairs[i+1]];
    if(!(f<v&&v<n)||first[f]!==f||[0,1,2].some(k=>at(v,k)!==at(f,k)))throw Error('Invalid subdivision seams.');
    first[v]=f;
  }
  return first;
}

export function unpackLevels(data,{materialCount=0,characterRest=false}={}) {
  if(![1,2,3,4,5,6,7,8].includes(data?.version) || !Array.isArray(data.levels) || data.levels.length<2 ||
      data.levels.length>MAX_LEVEL+1 || !Number.isInteger(data.active) ||
      data.active<0 || data.active>=data.levels.length) throw Error('Invalid multiresolution snapshot.');
  if((data.version===8)!==(data.seams!==undefined))throw Error('Invalid seam multiresolution snapshot version.');
  if(data.version!==8&&(data.version===7)!==Boolean(data.attributes?.uv2||data.attributes?.uv3))
    throw Error('Invalid extended UV multiresolution snapshot version.');
  if(data.version<3&&(data.version===2)!==Boolean(data.attributes?.uv1))
    throw Error('Invalid UV1 multiresolution snapshot version.');
  const geometry=new THREE.BufferGeometry();
  for(const name of LEVEL_ATTRIBUTES) {
    const attr=data.attributes[name];
    if(!attr && name!=='position') continue;
    if(!(name==='color'?[3,4]:[name==='position'?3:2]).includes(attr.width)) throw Error('Invalid level attribute.');
    const array=decode(attr.data,Float32Array,MAX_VERTICES*attr.width);
    if(array.length%attr.width || (name!=='position' && array.length/attr.width!==geometry.attributes.position.count))
      throw Error('Inconsistent level attributes.');
    geometry.setAttribute(name,new THREE.BufferAttribute(array,attr.width));
  }
  geometry.setIndex(new THREE.BufferAttribute(decode(data.indices,Uint32Array,MAX_TRIANGLES*3/4),1));
  // Snapshots from before seams were joined keep the shape they were saved with.
  setSoftCopies(geometry,data.seams===undefined?null:unpackSeams(data.seams,geometry.attributes.position));
  if(data.version===4||data.version>=5&&materialCount){
    if(data.materialCount!==materialCount)throw Error('Subdivision material groups do not match the mesh.');
    requireLevelGroups(data.groups,geometry.index.count,materialCount);
    for(const [start,count,slot] of data.groups)geometry.addGroup(start,count,slot);
  }else if(materialCount||data.groups!==undefined||data.materialCount!==undefined){
    throw Error('Missing or unexpected subdivision material groups.');
  }
  const state=startLevels(geometry,undefined,{materialCount,characterRest});
  refreshGeometry(geometry);
  data.levels.forEach((saved,i)=>{
    if(saved.method!=null&&(i===0||data.version<3))throw Error('Invalid saved subdivision method.');
    if(i)subdivide(state,saved.method??'linear');
    const level=state.levels[i], count=level.geometry.attributes.position.count;
    const sparse=saved.detailSparse!==undefined;
    if(sparse&&(data.version<5||!i||Object.hasOwn(saved,'detail')))
      throw Error('Invalid sparse subdivision detail.');
    if(i) {
      level.detail=sparse?unpackCompactDetail(saved.detailSparse,count*3):decode(saved.detail,Float64Array,count*3);
      if(level.detail.length!==count*3) throw Error('Incomplete sculpt detail.');
      updateLevel(state,i,false);
    }
    restoreRegions(level.geometry,saved.regions);
    if(Object.hasOwn(saved,'maskInherited')){
      if(data.version<6||saved.maskInherited!==true||!i||Object.hasOwn(saved,'mask')||!level.mask)
        throw Error('Invalid inherited subdivision mask.');
    }else if(saved.mask!=null) {
      level.mask=decode(saved.mask,Float32Array,count);
      if(level.mask.length!==count || !level.mask.every(v=>v>=0 && v<=1)) throw Error('Invalid level mask.');
    }else{
      // Subdivision can inherit a parent's mask, but a saved level is the
      // authority on its own mask, including when it was never painted.
      delete level.mask;
    }
  });
  state.active=data.active;
  return state;
}

export function renderCoarse(mesh,draw) {
  const state=levelsFor.get(mesh);
  if(!state?.active) return draw();
  const original=mesh.geometry;
  const overlays=mesh.children.filter(child=>child.userData.componentOverlay && child.visible);
  try {
    mesh.geometry=state.levels[0].geometry;
    for(const child of overlays) child.visible=false;
    return draw();
  } finally {
    mesh.geometry=original;
    for(const child of overlays) child.visible=true;
  }
}
