// G20.33: pairing a rigged mesh cuts closed loops where it bends, without changing its shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Bone,CylinderGeometry,Float32BufferAttribute,MeshBasicMaterial,Skeleton,SkinnedMesh,Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {mergeVertices} from '../app/src/main/assets/vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import {cageTriangles,inspect,pairSourceTriangles,quadPanels,trace} from '../app/src/main/assets/js/retopo.mjs';
import {rigJoints} from '../app/src/main/assets/js/joint-loops.mjs';
import {transferSkinWeights} from '../app/src/main/assets/js/region-transfer.mjs';

// A limb whose straight joint plane falls between two rows of triangles.
function limb(){
  const raw=new CylinderGeometry(.3,.3,2,12,9);raw.deleteAttribute('uv');raw.deleteAttribute('normal');
  const geometry=mergeVertices(raw,1e-5),count=geometry.attributes.position.count;
  geometry.setAttribute('skinIndex',new Float32BufferAttribute(new Float32Array(count*4),4));
  geometry.setAttribute('skinWeight',new Float32BufferAttribute(new Float32Array(count*4).fill(.25),4));
  const root=new Bone(),mid=new Bone(),tip=new Bone();
  root.position.y=-1;mid.position.y=1.04;tip.position.y=.9;root.add(mid);mid.add(tip);
  const mesh=new SkinnedMesh(geometry,new MeshBasicMaterial());mesh.add(root);mesh.updateMatrixWorld(true);
  mesh.bind(new Skeleton([root,mid,tip]));
  return mesh;
}
const volume=(points,indices)=>{
  let sum=0;const at=i=>new Vector3(...points[i]);
  for(let i=0;i<indices.length;i+=3)sum+=at(indices[i]).dot(at(indices[i+1]).cross(at(indices[i+2])));
  return sum/6;
};

test('a joint gets a closed loop with a support loop on each side',()=>{
  const mesh=limb(),joints=rigJoints(mesh);
  // Root and middle bones have a child to point at; the tip does not.
  assert.equal(joints.length,2);
  const plain=pairSourceTriangles(mesh.geometry),cage=pairSourceTriangles(mesh.geometry,{joints:[joints.find(j=>Math.abs(j.at[1]-.04)<1e-6)]});
  assert.equal(cage.jointLoops,1);
  const state=inspect(cage);
  assert.equal(state.pinched.length,0);assert.equal(state.winding,0);
  const added=cage.faces.filter(face=>face.length===4&&face.every(i=>i>=plain.points.length)),loops=new Set();
  for(const [,a,b] of added){
    const ids=trace(cage,[a,b],'loop'),set=new Set(ids);
    if(ids.every(i=>[...state.neighbors[i]].filter(n=>set.has(n)).length===2&&state.neighbors[i].size===4))loops.add([...set].sort((x,y)=>x-y).join());
  }
  assert.ok(loops.size>=3,`${loops.size} closed loops`);
  const source=mesh.geometry.attributes.position.array,before=volume(Array.from({length:source.length/3},(_,i)=>[...source.slice(i*3,i*3+3)]),mesh.geometry.index.array);
  assert.ok(Math.abs(volume(cage.points,cageTriangles(cage))-before)<1e-6);
});

test('a mesh without joints pairs exactly as before',()=>{
  const {geometry}=limb();
  assert.deepEqual(pairSourceTriangles(geometry,{joints:[]}),pairSourceTriangles(geometry));
  assert.deepEqual(rigJoints(undefined),[]);
});

test('a cage that keeps some triangles can still become a mesh',()=>{
  const cage={points:[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[2,.5,0]],edges:[],faces:[[0,1,2,3],[1,4,2]]};
  assert.throws(()=>quadPanels(cage));
  assert.deepEqual(cageTriangles(cage),[0,1,2,0,2,3,1,4,2]);
});

test('weights transfer to as many points as a cage can hold',()=>{
  const mesh=limb(),{position,skinWeight}=mesh.geometry.attributes,target=new Float32Array(10000*3);
  for(let i=0;i<target.length;i++)target[i]=position.array[i%position.array.length];
  const source={positions:Float32Array.from(position.array),indices:Uint32Array.from(mesh.geometry.index.array),
    skinIndices:Uint16Array.from({length:position.count*4},(_,i)=>i%4===3?0:i%4),skinWeights:Float32Array.from(skinWeight.array),boneCount:3};
  assert.equal(transferSkinWeights(source,target,.1).skinWeights.length,40000);
});
