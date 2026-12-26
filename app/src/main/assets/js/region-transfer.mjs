import {Box3, BufferAttribute, BufferGeometry, Triangle, Vector3} from '../vendor/three/build/three.module.js';
import {SparseCapacityError} from './sparse-sculpt-volume.mjs';
import {classifyRemeshUvCharts} from './sparse-remesh-uv.mjs';

export class CollapsedSparseUvError extends SparseCapacityError {}

// Nearest surface queries run in the cancellable remesh worker. Split along
// the longest bounding-box axis and prune boxes beyond the best distance.
function tree(faces) {
  const bounds=new Box3();
  for(const {triangle:t} of faces) bounds.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c);
  if(faces.length<=8) return {bounds,faces};
  const size=bounds.getSize(new Vector3());
  const axis=size.x>=size.y && size.x>=size.z?'x':size.y>=size.z?'y':'z';
  faces.sort((a,b)=>a.center[axis]-b.center[axis]);
  const mid=faces.length>>1;
  return {bounds,left:tree(faces.slice(0,mid)),right:tree(faces.slice(mid))};
}

function collectSurface(parts) {
  const faces=[];
  let nextId=1;
  for(const {positions,indices,mask,faceIds,colors} of parts) {
    const ids=new Map([[0,0]]);
    const point=i=>new Vector3().fromArray(positions,i*3);
    for(let i=0;i<indices.length;i+=3) {
      const a=indices[i], b=indices[i+1], c=indices[i+2];
      const triangle=new Triangle(point(a),point(b),point(c));
      if(!triangle.getArea()) continue;
      const label=faceIds?.[i/3] || 0;
      if(!ids.has(label)) ids.set(label,parts.length===1?label:nextId++);
      if(nextId>256) throw Error('Too many face sets for fusion.');
      faces.push({triangle,center:triangle.getMidpoint(new Vector3()),id:ids.get(label),sourceFace:i/3,vertices:[a,b,c],
        weights:mask && new Vector3(mask[a],mask[b],mask[c]),color:colors});
    }
  }
  if(!faces.length) throw Error('No surface for mask transfer.');
  return faces;
}

const MAX_PROJECTION_CHECKS=2500000;
export function createSurfaceProjection(parts,maxChecks=MAX_PROJECTION_CHECKS){
  if(!Number.isInteger(maxChecks)||maxChecks<1||maxChecks>MAX_PROJECTION_CHECKS)
    throw new RangeError('Invalid surface projection work budget.');
  const faces=collectSurface(parts);
  let globalTree,globalTrees=0,triangleChecks=0;
  return {
    faces,
    get root(){if(!globalTree){globalTree=tree(faces.slice());globalTrees++;}return globalTree;},
    visit(){
      if(++triangleChecks>maxChecks)throw new SparseCapacityError('Surface projection work budget exceeded. Use a coarser mesh.');
    },
    stats:()=>({globalTrees,triangleChecks})
  };
}

function closest(root,point,onTriangle,accept,limit=Infinity) {
  let distance=limit, face;
  const nearest=new Vector3(), temp=new Vector3();
  function visit(node) {
    if(node.faces) {
      for(const item of node.faces) {
        onTriangle?.();
        if(accept&&!accept(item))continue;
        item.triangle.closestPointToPoint(point,temp);
        const d=point.distanceTo(temp);
        if(d<distance) {
          distance=d;
          nearest.copy(temp);
          face=item;
        }
      }
      return;
    }
    const a=node.left.bounds.distanceToPoint(point), b=node.right.bounds.distanceToPoint(point);
    if(Math.min(a,b)<distance) visit(a<=b?node.left:node.right);
    if(Math.max(a,b)<distance) visit(a<=b?node.right:node.left);
  }
  visit(root);
  return {face,nearest,distance};
}

// Capture an actual source triangle plane rather than differentiating a
// voxel field that blends the normals on either side of a sharp edge.
export function nearestSurfacePlane(context,point,limit){
  const {face,nearest}=closest(context.root,new Vector3(...point),context.visit,undefined,limit);
  if(!face)return null;
  return {point:nearest.toArray(),normal:face.triangle.getNormal(new Vector3()).toArray()};
}

// Cage snapping retains the old scan's exact tie-break: the first
// source triangle wins when two distinct points are equidistant.
export function nearestStableCagePoint(context,coords){
  const point=new Vector3(...coords),temp=new Vector3(),nearest=new Vector3();
  let best=Infinity,first=Infinity;
  const lower=node=>node.bounds.clampPoint(point,temp).distanceToSquared(point);
  function visit(node){
    if(node.faces){
      for(const item of node.faces){
        context.visit();
        const d=item.triangle.closestPointToPoint(point,temp).distanceToSquared(point);
        if(d<best||d===best&&item.sourceFace<first){
          best=d;first=item.sourceFace;nearest.copy(temp);
        }
      }
      return;
    }
    const a=lower(node.left),b=lower(node.right);
    if(Math.min(a,b)<=best)visit(a<=b?node.left:node.right);
    if(Math.max(a,b)<=best)visit(a<=b?node.right:node.left);
  }
  visit(context.root);
  if(!Number.isFinite(best))throw Error('No safe source surface for shrinkwrap.');
  return nearest.toArray();
}

export function nearestSurfaceDistance(context,point){
  return closest(context.root,new Vector3(...point),context.visit).distance;
}

// Sample both meshes rather than treating simplifier error as a surface-distance guarantee.
export function validateSurfaceDeviation(before,after,limit,work=MAX_PROJECTION_CHECKS){
  if(!Number.isFinite(limit)||limit<=0)throw new RangeError('Invalid sparse deviation limit.');
  const sourceFaces=collectSurface([before]),outputFaces=collectSurface([after]);
  const sourceTree=tree(sourceFaces),outputTree=tree(outputFaces);
  const point=new Vector3();
  let max=0,checks=0;
  const onTriangle=()=>{
    if(++checks>work)throw new SparseCapacityError('Sparse surface deviation budget exceeded.');
  };
  function sample(root,v){
    const {distance}=closest(root,v,onTriangle);
    if(!Number.isFinite(distance)||distance>limit)
      throw new SparseCapacityError('Sparse surface deviation exceeds the detail tolerance. Raise the triangle budget.');
    max=Math.max(max,distance);
  }
  for(let i=0;i<before.positions.length;i+=3)sample(outputTree,point.fromArray(before.positions,i));
  for(const face of sourceFaces)sample(outputTree,face.center);
  for(let i=0;i<after.positions.length;i+=3)sample(sourceTree,point.fromArray(after.positions,i));
  for(const face of outputFaces)sample(sourceTree,face.center);
  return max;
}

// Retopology vertices share the source bind-space coordinates, not posed world positions.
export function transferSkinWeights(source,target,maxDistance,{normals}={}){
  const {positions,indices,skinIndices,skinWeights,boneCount}=source,count=positions?.length/3;
  if(!(positions instanceof Float32Array)||!count||!Number.isInteger(count)||count>90000||
     !(indices instanceof Uint32Array)||indices.length<3||indices.length%3||indices.length>90000||
     !indices.every(i=>i<count)||!positions.every(Number.isFinite)||
     !(target instanceof Float32Array)||!target.length||target.length%3||target.length>12000||
     !target.every(Number.isFinite)||!Number.isFinite(maxDistance)||maxDistance<=0)
    throw Error('Invalid or oversized skin projection mesh.');
  if(normals!==undefined&&(!(normals instanceof Float32Array)||normals.length!==target.length||!normals.every(Number.isFinite)))
    throw Error('Invalid target normals for skin transfer.');
  if(!(skinIndices instanceof Uint16Array)||!(skinWeights instanceof Float32Array)||skinIndices.length!==count*4||
     skinWeights.length!==count*4||!Number.isInteger(boneCount)||boneCount<1||boneCount>256)
    throw Error('Invalid source skin attributes.');
  for(let i=0;i<skinWeights.length;i+=4){
    let total=0;
    for(let k=0;k<4;k++){
      const value=skinWeights[i+k];
      if(!Number.isFinite(value)||value<0||value>1||value>0&&skinIndices[i+k]>=boneCount)
        throw Error('Invalid source skin weight.');
      total+=value;
    }
    if(Math.abs(total-1)>1e-3)throw Error('Invalid source skin normalization.');
  }
  const root=tree(collectSurface([{positions,indices}]));
  const joints=new Uint16Array(target.length/3*4),weights=new Float32Array(joints.length);
  const p=new Vector3(),barycentric=new Vector3(),normal=new Vector3();
  let evaluations=0;
  const onTriangle=()=>{
    if(++evaluations>2500000)throw Error('Skin weight projection exceeded its work limit. Use a coarser cage.');
  };
  const facing=face=>{
    face.normal??=face.triangle.getNormal(new Vector3());
    return face.normal.dot(normal)>=.25;
  };
  for(let i=0;i<target.length/3;i++){
    let hit=closest(root,p.fromArray(target,3*i),onTriangle);
    if(!hit.face||hit.distance>maxDistance)throw Error('A cage point is too far from the source skin. Shrinkwrap it before transferring.');
    if(normals&&normal.fromArray(normals,3*i).lengthSq()>1e-10){
      normal.normalize();
      if(!facing(hit.face)){
        // Prefer a nearby front face, but never jump to a distant limb.
        const limit=Math.min(maxDistance,hit.distance+maxDistance*.2);
        const oriented=closest(root,p,onTriangle,facing,limit);
        if(oriented.face)hit=oriented;
      }
    }
    const {face,nearest}=hit;
    if(!face.triangle.getBarycoord(nearest,barycentric))throw Error('Cannot determine source skin coordinates.');
    const row=new Map();
    face.vertices.forEach((vertex,corner)=>{
      const fraction=Math.max(0,Math.min(1,barycentric.getComponent(corner)));
      for(let k=0;k<4;k++){
        const weight=fraction*skinWeights[4*vertex+k],id=skinIndices[4*vertex+k];
        if(weight>0)row.set(id,(row.get(id)??0)+weight);
      }
    });
    const best=[...row].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,4);
    const sum=best.reduce((a,b)=>a+b[1],0);
    if(!(sum>0))throw Error('Invalid interpolated skin weights.');
    best.forEach(([id,weight],slot)=>{joints[4*i+slot]=id;weights[4*i+slot]=weight/sum;});
  }
  return {skinIndices:joints,skinWeights:weights};
}

export function transferRegions(parts,output,projection,maxDistance=Infinity) {
  const masks=parts.some(part=>part.mask);
  const sets=parts.some(part=>part.faceIds);
  const colored=parts.length===1&&parts[0].colors;
  const width=colored?colored.length/(parts[0].positions.length/3):0;
  const materialIds=parts.length===1&&!parts[0].uv?parts[0].materialIds:undefined;
  if(!masks&&!sets&&!colored&&!materialIds)return;
  const context=projection??createSurfaceProjection(parts),root=context.root;
  const {positions,indices}=output, count=positions.length/3;
  const p=new Vector3(), weights=new Vector3();
  const clamp=v=>Math.max(0,Math.min(1,v));
  if(masks)output.mask=new Float32Array(count);
  if(colored)output.colors=new Float32Array(count*width);
  if(masks||colored)for(let i=0;i<count;i++){
    const {face,nearest}=closest(root,p.fromArray(positions,3*i),context.visit,undefined,maxDistance);
    if(!face)throw Error('A cage corner is too far from the source.');
    if(!face.triangle.getBarycoord(nearest,weights))continue;
    if(masks&&face.weights)output.mask[i]=clamp(weights.dot(face.weights));
    if(colored){
      const {color:data,vertices:[a,b,c]}=face;
      for(let k=0;k<width;k++)output.colors[i*width+k]=clamp(
        weights.x*data[a*width+k]+weights.y*data[b*width+k]+weights.z*data[c*width+k]);
    }
  }
  if(sets||materialIds) {
    if(sets)output.faceIds=new Uint8Array(indices.length/3);
    if(materialIds)output.materialIds=new Uint8Array(indices.length/3);
    for(let i=0;i<indices.length;i+=3) {
      p.set(0,0,0);
      for(let k=0;k<3;k++) p.add(weights.fromArray(positions,3*indices[i+k]));
      const face=closest(root,p.multiplyScalar(1/3),context.visit).face;
      if(sets)output.faceIds[i/3]=face.id;
      if(materialIds)output.materialIds[i/3]=materialIds[face.sourceFace];
    }
    if(materialIds&&new Set(output.materialIds).size!==new Set(materialIds).size)
      throw new SparseCapacityError('Sparse remesh lost a material region. Use a finer mesh.');
  }
}


// Assign each target face to a source chart first. Corners on a chart boundary
// get distinct render vertices but use the same normals of the welded surface.
// Reuse the same centroid query/tie policy as final reprojection.
export function createSparseRegionSampler(part,context,triangleChart,sharpFaces){
  const {faceIds,materialIds}=part;
  const root=context.root,p=new Vector3();
  return point=>{
    const face=closest(root,p.fromArray(point),context.visit).face;
    if(sharpFaces?.[face.sourceFace])return -2; // Mixed-cell boundary marker.
    return (triangleChart?.[face.sourceFace]??0)*2048+(faceIds?.[face.sourceFace]??0)*8+(materialIds?.[face.sourceFace]??0);
  };
}

export function sampleSparseUvCharts(part,{positions,indices},triangleChart,projection){
  const context=projection??createSurfaceProjection([part]);
  const all=context.root,center=new Vector3(),point=new Vector3();
  return Uint16Array.from({length:indices.length/3},(_,face)=>{
    center.set(0,0,0);
    for(let i=0;i<3;i++)center.add(point.fromArray(positions,3*indices[3*face+i]));
    return triangleChart[closest(all,center.multiplyScalar(1/3),context.visit).face.sourceFace];
  });
}

export function transferSparseUv(part,output,{triangleChart,chartCount,chartMaterials,internalSeams=0,seamPairs,poleVertices},retainedCharts,{maxDistance=Infinity,onTriangle,copySourceColors=false,copySourceMask=false,projection,rejectCollapsedUv=false}={}){
  const {positions,indices,colors,mask}=output,count=positions.length/3;
  const sourceColors=copySourceColors?part.colors:undefined,sourceMask=copySourceMask?part.mask:undefined;
  const width=sourceColors?sourceColors.length/(part.positions.length/3):colors?colors.length/count:0;
  const charts=Array.from({length:chartCount},()=>[]),context=projection??createSurfaceProjection([part]);
  for(const source of context.faces)charts[triangleChart[source.sourceFace]].push(source);
  const all=retainedCharts&&!internalSeams?null:context.root,chartTrees=charts.map(tree);
  const visit=()=>{context.visit();onTriangle?.();};
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(positions,3));
  g.setIndex(new BufferAttribute(indices,1));g.computeVertexNormals();
  const normal=g.attributes.normal.array;
  const sourceFaces=triangleChart.length;
  const seamKey=(a,b)=>Math.min(a,b)*sourceFaces+Math.max(a,b);
  const wrappedNeighbors=new Set(),poles=new Set(poleVertices);
  if(seamPairs)for(let i=0;i<seamPairs.length;i+=2)wrappedNeighbors.add(seamKey(seamPairs[i],seamPairs[i+1]));
  const center=new Vector3(),point=new Vector3(),bary=new Vector3(),inside=new Vector3(),sidePoint=new Vector3(),priorBary=new Vector3(),searchPoint=new Vector3();
  const uvAt=(face,weights,uv,k)=>{
    const [a,b,c]=face.vertices;
    return weights.x*uv[2*a+k]+weights.y*uv[2*b+k]+weights.z*uv[2*c+k];
  };
  const crosses=(oldFace,oldWeights,newFace,newWeights,uv)=>uv&&(
    Math.abs(uvAt(oldFace,oldWeights,uv,0)-uvAt(newFace,newWeights,uv,0))>.5||
    Math.abs(uvAt(oldFace,oldWeights,uv,1)-uvAt(newFace,newWeights,uv,1))>.5);
  const remap=new Map(),newPositions=[],newNormals=[],newUv=[],newUvAlt=[],newColors=[],newMask=[];
  const newIndices=new Uint32Array(indices.length);
  const materialIds=chartMaterials&&new Uint8Array(indices.length/3);
  try{
    for(let slot=0;slot<indices.length;slot+=3){
      let chart;
      if(internalSeams||!retainedCharts){
        center.set(0,0,0);
        for(let j=0;j<3;j++)center.add(point.fromArray(positions,3*indices[slot+j]));
        center.multiplyScalar(1/3);
      }
      const centerHit=!retainedCharts||internalSeams?closest(all,center,visit):null;
      if(retainedCharts)chart=retainedCharts[slot/3];
      else chart=triangleChart[centerHit.face.sourceFace];
      if(materialIds)materialIds[slot/3]=chartMaterials[chart];
      for(let j=0;j<3;j++){
        const vertex=indices[slot+j],target=point.fromArray(positions,3*vertex);
        let key=vertex+':'+chart,hit;
        if(internalSeams){
          hit=closest(chartTrees[chart],target,visit);
          const side=closest(chartTrees[chart],inside.copy(target).lerp(center,.32),visit).face;
          const cornerWeights=hit.face.triangle.getBarycoord(hit.nearest,bary);
          const atPole=cornerWeights&&hit.face.vertices.some((v,i)=>poles.has(v)&&cornerWeights.getComponent(i)>.999);
          const sideCandidates=atPole&&side!==centerHit.face?[centerHit.face,side]:
            side===centerHit.face?[side]:[side,centerHit.face];
          for(const side of sideCandidates){
            if(side===hit.face||triangleChart[side.sourceFace]!==chart)continue;
            side.triangle.closestPointToPoint(target,sidePoint);
            const previous=hit.face.triangle.getBarycoord(hit.nearest,priorBary);
            const preferred=side.triangle.getBarycoord(sidePoint,bary);
            // Probe toward the target face interior to keep corners on
            // this side of a seam, not whichever copy is globally nearest.
            const crossed=previous&&preferred&&(atPole||
              wrappedNeighbors.has(seamKey(hit.face.sourceFace,side.sourceFace))||
              crosses(hit.face,previous,side,preferred,part.uv)||crosses(hit.face,previous,side,preferred,part.uvAlt));
            if(crossed){
              const distance=sidePoint.distanceTo(target);
              hit={face:side,nearest:sidePoint,distance};
              key+=':'+side.sourceFace;
              break;
            }
          }
        }
        if(internalSeams&&centerHit&&triangleChart[centerHit.face.sourceFace]===chart){
          const atCenter=centerHit.face.triangle.getBarycoord(centerHit.nearest,priorBary);
          const atCorner=hit.face.triangle.getBarycoord(hit.nearest,bary);
          if(atCenter&&atCorner&&(crosses(centerHit.face,atCenter,hit.face,atCorner,part.uv)||
            crosses(centerHit.face,atCenter,hit.face,atCorner,part.uvAlt))){
            // Only retry a visibly discontinuous corner, and cap how far
            // it can move on the source. The shared projection budget applies.
            const matching=closest(chartTrees[chart],target,visit,face=>{
              face.triangle.closestPointToPoint(target,searchPoint);
              const weights=face.triangle.getBarycoord(searchPoint,bary);
              return weights&&!crosses(centerHit.face,atCenter,face,weights,part.uv)&&
                !crosses(centerHit.face,atCenter,face,weights,part.uvAlt);
            },hit.distance+Math.max(1e-6,target.distanceTo(center)*.5));
            if(matching.face){
              hit=matching;
              key=vertex+':'+chart+':'+matching.face.sourceFace;
            }
          }
        }
        let out=remap.get(key);
        if(out===undefined){
          out=newPositions.length/3;
          if(out>=20000)throw new SparseCapacityError('Sparse remesh UV seams exceed the vertex budget.');
          const {face,nearest,distance}=hit??closest(chartTrees[chart],target,visit);
          if(distance>maxDistance)throw Error('A cage corner is too far from its source UV island. Move that panel closer.');
          if(!face.triangle.getBarycoord(nearest,bary))throw Error('Sparse remesh could not project a UV corner.');
          const [a,b,c]=face.vertices,src=part.uv;
          for(let k=0;k<2;k++)newUv.push(bary.x*src[2*a+k]+bary.y*src[2*b+k]+bary.z*src[2*c+k]);
          if(part.uvAlt)for(let k=0;k<2;k++)newUvAlt.push(
            bary.x*part.uvAlt[2*a+k]+bary.y*part.uvAlt[2*b+k]+bary.z*part.uvAlt[2*c+k]);
          for(let k=0;k<3;k++){newPositions.push(positions[3*vertex+k]);newNormals.push(normal[3*vertex+k]);}
          if(sourceColors)for(let k=0;k<width;k++)newColors.push(Math.max(0,Math.min(1,
            bary.x*sourceColors[width*a+k]+bary.y*sourceColors[width*b+k]+bary.z*sourceColors[width*c+k])));
          else if(colors)for(let k=0;k<width;k++)newColors.push(colors[vertex*width+k]);
          if(sourceMask)newMask.push(Math.max(0,Math.min(1,bary.x*sourceMask[a]+bary.y*sourceMask[b]+bary.z*sourceMask[c])));
          else if(mask)newMask.push(mask[vertex]);
          remap.set(key,out);
        }
        newIndices[slot+j]=out;
      }
    }
  }finally{g.dispose();}
  const uv=Float32Array.from(newUv),uvAlt=part.uvAlt&&Float32Array.from(newUvAlt);
  if(rejectCollapsedUv||internalSeams){
    // Test the Float32 values the viewport and exported file will actually use.
    const collapsed=(uv,a,b,c)=>{
      const ax=uv[2*a],ay=uv[2*a+1],bx=uv[2*b],by=uv[2*b+1],cx=uv[2*c],cy=uv[2*c+1];
      return Math.abs((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))<1e-10;
    };
    let count=0,stretched=0;
    const jump=(uv,a,b,c)=>{
      for(let k=0;k<2;k++){
        const x=uv[2*a+k],y=uv[2*b+k],z=uv[2*c+k];
        if(Math.max(x,y,z)-Math.min(x,y,z)>.5)return true;
      }
      return false;
    };
    for(let i=0;i<newIndices.length;i+=3){
      const a=newIndices[i],b=newIndices[i+1],c=newIndices[i+2];
      if(collapsed(uv,a,b,c)||uvAlt&&collapsed(uvAlt,a,b,c)){
        if(rejectCollapsedUv)
          throw new CollapsedSparseUvError('This budget produced collapsed UV triangles. Try a different triangle budget or turn off detail reduction.');
        count++;
      }
      if(internalSeams&&(jump(uv,a,b,c)||uvAlt&&jump(uvAlt,a,b,c)))stretched++;
    }
    if(internalSeams){
      output.wrappedUvCollapsedFaces=count;
      output.wrappedUvStretchFaces=stretched;
    }
  }
  output.positions=Float32Array.from(newPositions);
  output.normals=Float32Array.from(newNormals);
  output.uv=uv;
  if(uvAlt)output.uvAlt=uvAlt;
  if(materialIds){
    if(new Set(materialIds).size!==new Set(chartMaterials).size)
      throw new SparseCapacityError('Sparse remesh lost a material region. Use a finer mesh.');
    output.materialIds=materialIds;
  }
  output.indices=newIndices;
  if(width)output.colors=Float32Array.from(newColors);
  if(mask||sourceMask)output.mask=Float32Array.from(newMask);
}


function validateQuadProjection(part,target,maxDistance){
  const valid=(mesh,maxVertices,maxIndices)=>{
    const n=mesh?.positions?.length/3;
    return Number.isInteger(n)&&n>0&&n<=maxVertices&&mesh.positions instanceof Float32Array&&
      mesh.positions.every(Number.isFinite)&&mesh.indices instanceof Uint32Array&&
      mesh.indices.length>0&&mesh.indices.length%3===0&&mesh.indices.length<=maxIndices&&mesh.indices.every(i=>i<n);
  };
  if(!valid(part,9000,24000)||!valid(target,4000,24000)||target.indices.length%6||
     !Number.isFinite(maxDistance)||maxDistance<=0)throw Error('Invalid or oversized quad projection.');
  if(part.colors!==undefined&&(!(part.colors instanceof Float32Array)||
     ![3,4].includes(part.colors.length/(part.positions.length/3))||!part.colors.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))
    throw Error('Quad projection needs normalized RGB or RGBA vertex colors.');
  if(part.mask!==undefined&&(!(part.mask instanceof Float32Array)||part.mask.length!==part.positions.length/3||
     !part.mask.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw Error('Invalid sculpt mask for cage projection.');
  if(part.faceIds!==undefined&&(!(part.faceIds instanceof Uint8Array)||part.faceIds.length!==part.indices.length/3))
    throw Error('Invalid face sets for cage projection.');
  if(part.materialIds!==undefined&&(!(part.materialIds instanceof Uint8Array)||part.materialIds.length!==part.indices.length/3||
     part.materialIds.some(id=>id>=8)))throw Error('Invalid material groups for cage projection.');
}

function quadPanelLabels(part,target,projection,maxDistance,chartInfo){
  const source=projection.root,center=new Vector3(),point=new Vector3();
  const length=target.indices.length/3;
  const charts=chartInfo&&new Uint16Array(length),faceIds=part.faceIds&&new Uint8Array(length);
  const materialIds=part.materialIds&&new Uint8Array(length);
  for(let i=0;i<target.indices.length;i+=6){
    const [a,b,c,x,y,d]=target.indices.subarray(i,i+6);
    if(a!==x||c!==y||new Set([a,b,c,d]).size!==4)throw Error('Expected intact quad panels for projection.');
    center.set(0,0,0);
    for(const corner of [a,b,c,d])center.add(point.fromArray(target.positions,3*corner));
    const {face}=closest(source,center.multiplyScalar(.25),projection.visit,undefined,maxDistance);
    if(!face)throw Error('A quad panel is too far from the source.');
    if(charts)charts[i/3]=charts[i/3+1]=chartInfo.triangleChart[face.sourceFace];
    if(faceIds)faceIds[i/3]=faceIds[i/3+1]=face.id;
    if(materialIds)materialIds[i/3]=materialIds[i/3+1]=part.materialIds[face.sourceFace];
  }
  return {charts,faceIds,materialIds};
}

export function transferQuadCagePaint(part,target,maxDistance){
  validateQuadProjection(part,target,maxDistance);
  if(!part.colors&&!part.mask&&!part.faceIds&&!part.materialIds)throw Error('Paint the source mesh or assign material groups before projecting cage attributes.');
  const output={...target},projection=createSurfaceProjection([part],1500000);
  const {faceIds,materialIds}=quadPanelLabels(part,target,projection,maxDistance);
  if(faceIds)output.faceIds=faceIds;
  if(materialIds){
    if(new Set(materialIds).size!==new Set(part.materialIds).size)throw Error('Cage projection lost a source material. Try a finer cage.');
    output.materialIds=materialIds;
  }
  // Set labels per panel while sampling continuous attributes per vertex.
  if(part.colors||part.mask)transferRegions([{...part,faceIds:undefined,materialIds:undefined}],output,projection,maxDistance);
  else{
    const p=new Vector3(),root=projection.root;
    for(let i=0;i<target.positions.length;i+=3)
      if(!closest(root,p.fromArray(target.positions,i),projection.visit,undefined,maxDistance).face)
        throw Error('A cage corner is too far from the source.');
  }
  return output;
}

// A panel's diagonal stays inside its source UV island.
export function transferQuadCageUvs(part,target,maxDistance){
  validateQuadProjection(part,target,maxDistance);
  const chartInfo=classifyRemeshUvCharts(part);
  if(chartInfo.internalSeams)throw Error('Wrapped UV seams within one island are not supported for cage projection.');
  const projection=createSurfaceProjection([part],1500000);
  const {charts,faceIds}=quadPanelLabels(part,target,projection,maxDistance,chartInfo);
  const output={...target,...(faceIds?{faceIds}:{})};
  transferSparseUv(part,output,chartInfo,charts,{maxDistance,projection,copySourceColors:true,copySourceMask:true});
  const signedArea=(uv,indices,i)=>{
    const a=2*indices[i],b=2*indices[i+1],c=2*indices[i+2];
    return (uv[b]-uv[a])*(uv[c+1]-uv[a+1])-(uv[b+1]-uv[a+1])*(uv[c]-uv[a]);
  };
  for(const [before,after] of [[part.uv,output.uv],[part.uvAlt,output.uvAlt]]){
    if(!before)continue;
    const reference=new Array(chartInfo.chartCount);
    for(let i=0;i<part.indices.length;i+=3){
      const chart=chartInfo.triangleChart[i/3];
      reference[chart]??=signedArea(before,part.indices,i);
    }
    for(let i=0;i<output.indices.length;i+=3){
      const area=signedArea(after,output.indices,i),original=reference[charts[i/3]];
      if(!original||!Number.isFinite(area)||Math.abs(area)<=Math.abs(original)*1e-9)
        throw Error('A projected panel has collapsed UVs. Move the panel inside its source island.');
      if(Math.sign(area)!==Math.sign(original))
        throw Error('A projected panel has folded UVs. Adjust its corners or cage density.');
    }
  }
  return output;
}
