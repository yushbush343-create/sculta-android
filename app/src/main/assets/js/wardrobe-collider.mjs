import {Box3,Matrix4,Ray,Triangle,Vector3} from '../vendor/three/build/three.module.js';
import {surfaceOf} from './springs.mjs';

const MAX_TRIANGLES=12000,MAX_VERTICES=18000,MAX_BONES=128,LEAF_SIZE=8;

// A dressed person: clothes hide the skin below them, so the cape rests on skin and clothes taken together as one soft surface.
export const wornOn=mesh=>(mesh.parent?.children??[]).filter(m=>m.isSkinnedMesh&&m.skeleton===mesh.skeleton&&m.userData.scultaWear&&m.userData.scultaWear.kind!=='hair');
function dressed(mesh){
  const worn=wornOn(mesh);
  if(!worn.length&&!mesh.userData.scultaCovered) return null;
  const parts=[mesh,...worn],version=()=>parts.map(m=>m.geometry.uuid+m.geometry.attributes.position.version).join(),q=new Vector3(),way=new Vector3(),out=new Vector3(),back=new Matrix4();
  let made,surface,gap,size=1;
  return {
    spots:()=>gap.now, // [x,y,z, nx,ny,nz] in the world
    refresh(){
      if(made!==version()){surface=surfaceOf(parts);made=version();}
      for(const bone of mesh.skeleton.bones) bone.updateWorldMatrix(true,false);
      gap=surface.at();back.copy(mesh.matrixWorld).invert();size=mesh.matrixWorld.getMaxScaleOnAxis();return surface.points>0;
    },
    // away: where a cape has room. Without it an arm that swings back would push the cloth into the gap to the trunk. No push is
    // longer than 15 mm, so the points around can keep up.
    project(p,padding,range,previous,away){
      // Cloth is flat between its points and a jacket is not, so it keeps a little more room.
      padding+=.006;q.copy(p).applyMatrix4(mesh.matrixWorld);const d=gap(q.x,q.y,q.z)/size;if(!(d<padding)) return false;
      way.set(...gap.up);if(away){out.copy(away).transformDirection(mesh.matrixWorld);if(way.dot(out)<.3) way.copy(out);}
      p.copy(q.addScaledVector(way,Math.min(.015,padding-d)*size).applyMatrix4(back));return true;
    }
  };
}

// Keep the topology tree across frames. Refit its bounds from the current skinned
// positions, so queries see the same surface as the viewport even at bent joints.
export function makeWardrobeCollider(mesh){
  const own=mesh.isSkinnedMesh&&dressed(mesh);if(own) return own;
  const g=mesh.geometry,{position,skinIndex,skinWeight}=g.attributes;
  let index=g.index,indexVersion=index?.version;
  const triangles=(index?.count??position?.count)/3;
  if(!mesh.isSkinnedMesh||!mesh.skeleton?.bones.length||mesh.skeleton.bones.length>MAX_BONES||
    !position||position.count>MAX_VERTICES||!Number.isInteger(triangles)||!triangles||triangles>MAX_TRIANGLES||
    skinIndex?.count!==position.count||skinWeight?.count!==position.count) return null;
  const faces=new Uint32Array(triangles*3),centers=new Float32Array(triangles*3);
  const vertices=new Float32Array(position.count*3),nodes=[];
  for(let i=0;i<faces.length;i++){
    const v=index?index.getX(i):i;
    if(!Number.isInteger(v)||v<0||v>=position.count) return null;
    faces[i]=v*3;
    const j=i-i%3;
    centers[j]+=position.getX(v)/3;
    centers[j+1]+=position.getY(v)/3;
    centers[j+2]+=position.getZ(v)/3;
  }
  if(!centers.every(Number.isFinite)) return null;
  const order=Array.from({length:triangles},(_,i)=>i*3);
  function split(start,end,depth){
    const n={start,end,left:-1,right:-1};
    const id=nodes.push(n)-1;
    if(end-start>LEAF_SIZE){
      const mid=(start+end)>>1,axis=depth%3;
      const sorted=order.slice(start,end).sort((a,b)=>centers[a+axis]-centers[b+axis]);
      for(let j=start;j<end;j++) order[j]=sorted[j-start];
      n.left=split(start,mid,depth+1);
      n.right=split(mid,end,depth+1);
    }
    return id;
  }
  split(0,triangles,0);
  const triangle=new Triangle(),point=new Vector3(),closest=new Vector3(),normal=new Vector3();
  const contact=new Vector3(),surfaceNormal=new Vector3();
  function readFace(f){
    triangle.a.fromArray(vertices,faces[f]);
    triangle.b.fromArray(vertices,faces[f+1]);
    triangle.c.fromArray(vertices,faces[f+2]);
  }
  function refresh(){
    if(mesh.geometry!==g||(g.index?.count??position.count)!==faces.length||g.attributes.position!==position||
      g.attributes.skinIndex?.count!==position.count||g.attributes.skinWeight?.count!==position.count||
      !mesh.skeleton?.bones.length||mesh.skeleton.bones.length>MAX_BONES) return false;
    if(g.index!==index||g.index?.version!==indexVersion){
      // Refitting bounds only works if collider faces also follow edited indices.
      for(let i=0;i<faces.length;i++){
        const v=g.index?g.index.getX(i):i;
        if(!Number.isInteger(v)||v<0||v>=position.count) return false;
      }
      for(let i=0;i<faces.length;i++) faces[i]=(g.index?g.index.getX(i):i)*3;
      index=g.index;
      indexVersion=index?.version;
    }
    try{
      for(const bone of mesh.skeleton.bones) bone.updateWorldMatrix(true,false);
      for(let i=0;i<position.count;i++){
        mesh.getVertexPosition(i,point);
        if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||!Number.isFinite(point.z)) return false;
        point.toArray(vertices,i*3);
      }
    }catch{
      // An incomplete imported skin should still have a working proxy preview.
      return false;
    }
    // A folded-to-zero imported pose can have finite coordinates but no
    // contact surface. Keep the proxy until a real triangle reappears.
    let hasSurface=false;
    for(let f=0;f<faces.length;f+=3){
      readFace(f);
      if(triangle.getNormal(normal).lengthSq()>0){hasSurface=true;break;}
    }
    if(!hasSurface) return false;
    for(let i=nodes.length-1;i>=0;i--){
      const n=nodes[i];
      if(n.left!==-1){
        const a=nodes[n.left],b=nodes[n.right];
        n.x0=Math.min(a.x0,b.x0); n.y0=Math.min(a.y0,b.y0); n.z0=Math.min(a.z0,b.z0);
        n.x1=Math.max(a.x1,b.x1); n.y1=Math.max(a.y1,b.y1); n.z1=Math.max(a.z1,b.z1);
      }else{
        n.x0=n.y0=n.z0=Infinity; n.x1=n.y1=n.z1=-Infinity;
        for(let j=n.start;j<n.end;j++) for(let k=0;k<3;k++){
          const v=faces[order[j]+k],x=vertices[v],y=vertices[v+1],z=vertices[v+2];
          n.x0=Math.min(n.x0,x); n.y0=Math.min(n.y0,y); n.z0=Math.min(n.z0,z);
          n.x1=Math.max(n.x1,x); n.y1=Math.max(n.y1,y); n.z1=Math.max(n.z1,z);
        }
      }
    }
    return true;
  }
  const stack=new Int32Array(32);
  const ray=new Ray(),bounds=new Box3(),hit=new Vector3();
  function sweep(p,previous,padding,range){
    const travel=ray.direction.subVectors(p,previous).length();
    if(travel<=padding*2||travel>range) return false;
    ray.origin.copy(previous);
    ray.direction.divideScalar(travel);
    let top=0,best=travel,found=false;
    stack[top++]=0;
    while(top){
      const n=nodes[stack[--top]];
      if(Math.max(p.x,previous.x)<n.x0||Math.min(p.x,previous.x)>n.x1||
         Math.max(p.y,previous.y)<n.y0||Math.min(p.y,previous.y)>n.y1||
         Math.max(p.z,previous.z)<n.z0||Math.min(p.z,previous.z)>n.z1) continue;
      bounds.min.set(n.x0,n.y0,n.z0);bounds.max.set(n.x1,n.y1,n.z1);
      if(!ray.intersectsBox(bounds)) continue;
      if(n.left!==-1){stack[top++]=n.left;stack[top++]=n.right;continue;}
      for(let i=n.start;i<n.end;i++){
        readFace(order[i]);
        // Ignore exit faces. Catch the closest surface the particle entered.
        if(!ray.intersectTriangle(triangle.a,triangle.b,triangle.c,true,hit)) continue;
        const d=hit.distanceTo(previous);
        if(d>=best) continue;
        best=d;found=true;
        contact.copy(hit);
        triangle.getNormal(surfaceNormal);
      }
    }
    if(found) p.copy(contact).addScaledVector(surfaceNormal,padding);
    return found;
  }
  function project(p,padding,range,previous){
    if(previous&&sweep(p,previous,padding,range)) return true;
    let best=range*range,top=0,found=false;
    stack[top++]=0;
    while(top){
      const n=nodes[stack[--top]];
      const dx=Math.max(n.x0-p.x,p.x-n.x1,0),dy=Math.max(n.y0-p.y,p.y-n.y1,0),dz=Math.max(n.z0-p.z,p.z-n.z1,0);
      if(dx*dx+dy*dy+dz*dz>best) continue;
      if(n.left!==-1){
        stack[top++]=n.left; stack[top++]=n.right;
        continue;
      }
      for(let i=n.start;i<n.end;i++){
        const f=order[i];
        readFace(f);
        triangle.getNormal(normal);
        if(!normal.lengthSq()) continue;
        triangle.closestPointToPoint(p,closest);
        const d=p.distanceToSquared(closest);
        if(d>=best) continue;
        best=d;found=true;
        contact.copy(closest);surfaceNormal.copy(normal);
      }
    }
    if(!found) return false;
    const signed=point.subVectors(p,contact).dot(surfaceNormal);
    // Don't snap an exterior particle sideways to a distant open edge.
    if(signed>=padding||(best>padding*padding&&signed>=-.3*Math.sqrt(best))) return false;
    p.copy(contact).addScaledVector(surfaceNormal,padding);
    return true;
  }
  return {refresh,project};
}
