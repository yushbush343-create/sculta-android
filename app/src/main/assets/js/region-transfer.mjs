import {Box3, Triangle, Vector3} from '../vendor/three/build/three.module.js';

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

function buildSurface(parts) {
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
      faces.push({triangle,center:triangle.getMidpoint(new Vector3()),id:ids.get(label),
        weights:mask && new Vector3(mask[a],mask[b],mask[c]),color:colors&&{data:colors,vertices:[a,b,c]}});
    }
  }
  if(!faces.length) throw Error('No surface for mask transfer.');
  return tree(faces);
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
  const root=buildSurface(parts);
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
      const {data,vertices:[a,b,c]}=face.color;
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
