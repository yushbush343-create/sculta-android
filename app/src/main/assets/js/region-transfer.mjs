import {Box3, BufferAttribute, BufferGeometry, Triangle, Vector3} from '../vendor/three/build/three.module.js';
import {SparseCapacityError} from './sparse-sculpt-volume.mjs';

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

function closest(root,point) {
  let distance=Infinity, face;
  const nearest=new Vector3(), temp=new Vector3();
  function visit(node) {
    if(node.faces) {
      for(const item of node.faces) {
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
  return {face,nearest};
}

export function transferRegions(parts,output) {
  const masks=parts.some(part=>part.mask);
  const sets=parts.some(part=>part.faceIds);
  const colored=parts.length===1&&parts[0].colors;
  const width=colored?colored.length/(parts[0].positions.length/3):0;
  if(!masks&&!sets&&!colored)return;
  const root=tree(collectSurface(parts));
  const {positions,indices}=output, count=positions.length/3;
  const p=new Vector3(), weights=new Vector3();
  const clamp=v=>Math.max(0,Math.min(1,v));
  if(masks)output.mask=new Float32Array(count);
  if(colored)output.colors=new Float32Array(count*width);
  if(masks||colored)for(let i=0;i<count;i++){
    const {face,nearest}=closest(root,p.fromArray(positions,3*i));
    if(!face.triangle.getBarycoord(nearest,weights))continue;
    if(masks&&face.weights)output.mask[i]=clamp(weights.dot(face.weights));
    if(colored){
      const {color:data,vertices:[a,b,c]}=face;
      for(let k=0;k<width;k++)output.colors[i*width+k]=clamp(
        weights.x*data[a*width+k]+weights.y*data[b*width+k]+weights.z*data[c*width+k]);
    }
  }
  if(sets) {
    output.faceIds=new Uint8Array(indices.length/3);
    for(let i=0;i<indices.length;i+=3) {
      p.set(0,0,0);
      for(let k=0;k<3;k++) p.add(weights.fromArray(positions,3*indices[i+k]));
      output.faceIds[i/3]=closest(root,p.multiplyScalar(1/3)).face.id;
    }
  }
}


// Assign each target face to a source chart first. Corners on a chart boundary
// get distinct render vertices but use the same normals of the welded surface.
export function transferSparseUv(part,output,{triangleChart,chartCount}){
  const {positions,indices,colors,mask}=output,count=positions.length/3,width=colors?.length/count;
  const charts=Array.from({length:chartCount},()=>[]),faces=collectSurface([part]);
  for(const source of faces)charts[triangleChart[source.sourceFace]].push(source);
  const all=tree(faces),chartTrees=charts.map(tree);
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(positions,3));
  g.setIndex(new BufferAttribute(indices,1));g.computeVertexNormals();
  const normal=g.attributes.normal.array;
  const center=new Vector3(),point=new Vector3(),bary=new Vector3();
  const remap=new Map(),newPositions=[],newNormals=[],newUv=[],newColors=[],newMask=[];
  const newIndices=new Uint32Array(indices.length);
  try{
    for(let slot=0;slot<indices.length;slot+=3){
      center.set(0,0,0);
      for(let j=0;j<3;j++)center.add(point.fromArray(positions,3*indices[slot+j]));
      const chart=triangleChart[closest(all,center.multiplyScalar(1/3)).face.sourceFace];
      for(let j=0;j<3;j++){
        const vertex=indices[slot+j],key=vertex+':'+chart;
        let out=remap.get(key);
        if(out===undefined){
          out=newPositions.length/3;
          if(out>=20000)throw new SparseCapacityError('Sparse remesh UV seams exceed the vertex budget.');
          const {face,nearest}=closest(chartTrees[chart],point.fromArray(positions,3*vertex));
          if(!face.triangle.getBarycoord(nearest,bary))throw Error('Sparse remesh could not project a UV corner.');
          const [a,b,c]=face.vertices,src=part.uv;
          for(let k=0;k<2;k++)newUv.push(bary.x*src[2*a+k]+bary.y*src[2*b+k]+bary.z*src[2*c+k]);
          for(let k=0;k<3;k++){newPositions.push(positions[3*vertex+k]);newNormals.push(normal[3*vertex+k]);}
          if(colors)for(let k=0;k<width;k++)newColors.push(colors[vertex*width+k]);
          if(mask)newMask.push(mask[vertex]);
          remap.set(key,out);
        }
        newIndices[slot+j]=out;
      }
    }
  }finally{g.dispose();}
  output.positions=Float32Array.from(newPositions);
  output.normals=Float32Array.from(newNormals);
  output.uv=Float32Array.from(newUv);
  output.indices=newIndices;
  if(colors)output.colors=Float32Array.from(newColors);
  if(mask)output.mask=Float32Array.from(newMask);
}
