import {inheritRegions, saveRegions, restoreRegions} from './regions.mjs';
import * as THREE from '../vendor/three/build/three.module.js';
import {bytesToBase64,base64ToBytes} from './core.mjs';

// Keep live geometry out of Three.js userData and ordinary GLB exports.
export const levelsFor = new WeakMap();
export const MAX_TRIANGLES = 40000;
export const MAX_LEVEL = 5;
const MAX_VERTICES = 60000;
const LEVEL_ATTRIBUTES=['position','uv','uv1','color'];

export function startLevels(geometry,mask) {
  const position=geometry.attributes.position;
  if (!geometry.index || !position || !geometry.index.count || geometry.index.count%3 ||
      position.itemSize!==3 || position.count>MAX_VERTICES ||
      !geometry.index.array.every(i=>i<position.count))
    throw Error('Select an indexed triangle mesh within the vertex limit.');
  if (Object.keys(geometry.attributes).some(name=>name!=='normal'&&!LEVEL_ATTRIBUTES.includes(name)))
    throw Error('This mesh has unsupported vertex attributes. Export a simplified copy first.');
  const {uv,uv1,color}=geometry.attributes;
  if(uv1&&!uv)throw Error('UV1 support requires UV0 on the base mesh.');
  for(const [name,attr,widths] of [['UV0',uv,[2]],['UV1',uv1,[2]],['Color',color,[3,4]]]){
    if(attr&&(!widths.includes(attr.itemSize)||attr.count!==position.count))
      throw Error(name+' vertex count or item size does not match mesh positions.');
  }
  return {active:0,levels:[{geometry,mask}]};
}

export function refreshGeometry(geometry) {
  geometry.attributes.position.needsUpdate=true;
  geometry.computeVertexNormals();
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

export function subdivide(state) {
  const {levels,active}=state;
  if(active!==levels.length-1) throw Error('Switch to the highest level before subdividing.');
  const parent=levels[active], source=parent.geometry;
  const index=source.index.array, n=source.attributes.position.count;
  if(active>=MAX_LEVEL || index.length*4>MAX_TRIANGLES*3)
    throw Error('Mobile limit reached. Use at most 5 subdivisions and 40,000 triangles.');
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
  const geometry=new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(triangles,1));
  for(const name of LEVEL_ATTRIBUTES) {
    const attr=source.attributes[name];
    if(attr) geometry.setAttribute(name,new THREE.BufferAttribute(interpolate(attributeData(attr),attr.itemSize,pairs),attr.itemSize));
  }
  refreshGeometry(geometry);
  inheritRegions(source,geometry);
  levels.push({geometry,pairs:new Uint32Array(pairs),detail:new Float64Array(geometry.attributes.position.array.length),
    mask:parent.mask && interpolate(parent.mask,1,pairs)});
  state.active++;
}

// A level stores the residual from its parent's linear subdivision.
// Editing coarse positions rebuilds descendants without baking their detail down.
function updateLevel(state,i,capture) {
  const level=state.levels[i];
  const predicted=interpolate(state.levels[i-1].geometry.attributes.position.array,3,level.pairs);
  const position=level.geometry.attributes.position.array;
  for(let j=0;j<position.length;j++) {
    if(capture) level.detail[j]=position[j]-predicted[j];
    else position[j]=level.detail[j]===0?predicted[j]:predicted[j]+level.detail[j];
  }
  if(!capture) {
    if(!position.every(Number.isFinite)) throw Error('Invalid detail coordinates.');
    refreshGeometry(level.geometry);
  }
}

export function commitDetail(state,level) {
  if(level) updateLevel(state,level,true);
  for(let i=level+1;i<state.levels.length;i++) updateLevel(state,i,false);
}

function encode(array) {
  return bytesToBase64(new Uint8Array(array.buffer,array.byteOffset,array.byteLength));
}

export function packLevels(state) {
  const base=state.levels[0].geometry;
  const attributes={};
  for(const name of LEVEL_ATTRIBUTES) {
    const attr=base.attributes[name];
    if(attr) attributes[name]={width:attr.itemSize,data:encode(attributeData(attr))};
  }
  return {version:attributes.uv1?2:1,active:state.active,attributes,indices:encode(new Uint32Array(base.index.array)),
    levels:state.levels.map(({geometry,detail,mask})=>({
      regions:saveRegions(geometry),
      detail:detail && encode(detail),mask:mask && encode(mask)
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

export function unpackLevels(data) {
  if(![1,2].includes(data?.version) || !Array.isArray(data.levels) || data.levels.length<2 ||
      data.levels.length>MAX_LEVEL+1 || !Number.isInteger(data.active) ||
      data.active<0 || data.active>=data.levels.length) throw Error('Invalid multiresolution snapshot.');
  if((data.version===2)!==Boolean(data.attributes?.uv1))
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
  const state=startLevels(geometry);
  refreshGeometry(geometry);
  data.levels.forEach((saved,i)=>{
    if(i) subdivide(state);
    const level=state.levels[i], count=level.geometry.attributes.position.count;
    if(i) {
      level.detail=decode(saved.detail,Float64Array,count*3);
      if(level.detail.length!==count*3) throw Error('Incomplete sculpt detail.');
      updateLevel(state,i,false);
    }
    restoreRegions(level.geometry,saved.regions);
    if(saved.mask) {
      level.mask=decode(saved.mask,Float32Array,count);
      if(level.mask.length!==count || !level.mask.every(v=>v>=0 && v<=1)) throw Error('Invalid level mask.');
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
