import test from 'node:test';
import assert from 'node:assert/strict';
import * as geo from '../app/src/main/assets/js/ai-geometry.mjs';
const tetra={positions:[0,0,0,1,0,0,0,1,0,0,0,1],indices:[0,2,1,0,1,3,0,3,2,1,2,3]};
test('closed oriented tetrahedron has no bad edges or isolated vertices',()=>{
  const m=geo.diagnoseMesh(tetra);
  assert.equal(m.boundaryEdges,0);assert.equal(m.nonManifoldEdges,0);assert.equal(m.windingEdges,0);
  assert.equal(m.degenerateTriangles,0);assert.equal(m.connectedComponents,1);
  assert.equal(m.disconnectedVertexFans,0);
});
test('degeneracy, duplicate faces, boundary, non-manifold edges and isolated vertices are counted',()=>{
  const m=geo.diagnoseMesh({positions:[...tetra.positions,2,0,0,2,4,0],indices:[...tetra.indices,0,1,2,0,1,4]});
  assert.equal(m.duplicateTriangles,1);assert.equal(m.degenerateTriangles,1);
  assert.ok(m.nonManifoldEdges>0);assert.equal(m.isolatedVertices,1);
});
test('triangles sharing just one point create disconnected fans and components',()=>{
  const m=geo.diagnoseMesh({positions:[0,0,0,1,0,0,0,1,0,0,-1,0,-1,0,0],indices:[0,1,2,0,3,4]});
  assert.equal(m.disconnectedVertexFans,1);
  assert.equal(m.connectedComponents,2);
});
test('repair removes duplicate and degenerate triangles and compacts unreferenced attributes',()=>{
  const p={positions:[...tetra.positions,2,0,0,3,0,0],indices:[...tetra.indices,0,1,2,0,1,4],colors:new Array(18).fill(.7)};
  const clean=geo.repairMesh(p);
  assert.deepEqual(clean.mesh.positions,tetra.positions);
  assert.deepEqual(clean.mesh.indices,tetra.indices);
  assert.deepEqual(clean.mesh.colors,new Array(12).fill(.7));
  assert.equal(clean.after.degenerateTriangles,0);assert.equal(clean.after.duplicateTriangles,0);
  assert.equal(clean.after.boundaryEdges,0);assert.equal(clean.before.nonManifoldEdges>0,true);
  assert.equal(p.indices.length,18); // non-destructive
});
test('nonfinite positions and out-of-range indices are rejected',()=>{
  assert.throws(()=>geo.diagnoseMesh({positions:[0,0,NaN],indices:[]}),/finite/);
  assert.throws(()=>geo.diagnoseMesh({positions:tetra.positions,indices:[0,1,4]}),/index/i);
});
test('detects intersections between nonadjacent triangles and explicitly bounds larger scans',()=>{
  const data={positions:[-1,0,-1,1,0,-1,0,0,1,0,-1,0,0,1,0,0,1,2],indices:[0,1,2,3,4,5]};
  const hit=geo.diagnoseMesh(data);
  assert.equal(hit.intersectionPairs,1);
  assert.equal(hit.intersectionsChecked,true);
  const many={positions:[...tetra.positions],indices:Array.from({length:2001},(_,i)=>[0,1,2]).flat()};
  assert.equal(geo.diagnoseMesh(many).intersectionsChecked,false);
});
test('coplanar intersecting disjoint triangles are detected',()=>{
  const d={positions:[0,0,0,3,0,0,0,3,0,1,0.1,0,2,0.1,0,1,1,0],indices:[0,1,2,3,4,5]};
  assert.equal(geo.diagnoseMesh(d).intersectionPairs,1);
});
test('selected geometry repair produces a separate copy and does not mutate source attributes',async()=>{
  const T=await import('three');
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([...tetra.positions,2,0,0],3));
  g.setIndex([...tetra.indices,0,1,2,0,1,4]);
  const mesh=new T.Mesh(g,new T.MeshStandardMaterial());
  mesh.name='Damaged';
  const data=geo.selectedMeshData(mesh);
  const repair=geo.repairMesh(data);
  assert.equal(repair.after.triangles,4);
  assert.equal(mesh.geometry.index.count,18);
  assert.equal(repair.mesh.name,'Damaged repaired');
  mesh.material.map=new T.Texture();
  assert.throws(()=>geo.selectedMeshData(mesh,{repair:true}),/material|texture/i);
});
const openCube={positions:[0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1],indices:[0,2,1,0,3,2,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]};
test('conservative native cap closes one planar loop without changing source vertices or colors',async()=>{
  const data={...openCube,colors:Array(24).fill(.5)};
  const r=await geo.fillSingleHole(data);
  assert.equal(r.before.boundaryEdges,4);
  assert.equal(r.after.boundaryEdges,0);
  assert.equal(r.after.windingEdges,0);
  assert.equal(r.after.intersectionPairs,0);
  assert.equal(r.addedTriangles,2);
  assert.deepEqual(r.mesh.positions,data.positions);
  assert.deepEqual(r.mesh.colors,data.colors);
  assert.equal(data.indices.length,30);
});
test('cap refuses UV or rig buffers, warped rims, and multiple boundary loops',async()=>{
  await assert.rejects(()=>geo.fillSingleHole({...openCube,uvs:Array(16).fill(0)}),/UV|attribute/i);
  const warped={...openCube,positions:openCube.positions.slice()};warped.positions[6*3+2]=1.3;
  await assert.rejects(()=>geo.fillSingleHole(warped),/planar/i);
  await assert.rejects(()=>geo.fillSingleHole({...openCube,indices:openCube.indices.slice(6)}),/one boundary/i);
});
test('native meshoptimizer LOD reduces planar grid with exact retained attributes and bounded silhouettes',async()=>{
 const n=16,p=[],uv=[],color=[],ix=[];
 for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){p.push(x/n,y/n,0);uv.push(x/n,y/n);color.push(x/n,y/n,.5);}
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){let a=y*(n+1)+x,b=a+1,c=a+n+2,d=a+n+1;ix.push(a,b,c,a,c,d);}
 const source={version:1,name:'Grid',positions:p,indices:ix,uvs:uv,colors:color};
 const r=await geo.makeLodCopy(source,{ratio:.5,maxError:.01});
 assert.ok(r.after.triangles<r.before.triangles);
 assert.equal(Math.min(...r.silhouetteIoU),1);
 assert.equal(r.uvOverlapPairs,0);
 for(let k=0;k<r.mesh.positions.length;k+=3){
   const i=p.findIndex((v,j)=>j%3===0&&v===r.mesh.positions[k]&&p[j+1]===r.mesh.positions[k+1]&&p[j+2]===r.mesh.positions[k+2])/3;
   assert.ok(i>=0);assert.deepEqual(r.mesh.uvs.slice(k/3*2,k/3*2+2),uv.slice(i*2,i*2+2));
   assert.deepEqual(r.mesh.colors.slice(k,k+3),color.slice(i*3,i*3+3));
 }
 assert.equal(source.indices.length,n*n*6);
});

test('explicit multi-rim repair closes both independent planar holes atomically',async()=>{
 const data={...openCube,indices:openCube.indices.slice(6),colors:Array(24).fill(.7)};
 const snapshot=JSON.stringify(data),r=await geo.fillPlanarHoles(data,{maxLoops:4});
 assert.equal(r.before.boundaryEdges,8);assert.equal(r.after.boundaryEdges,0);
 assert.equal(r.after.intersectionPairs,0);assert.equal(r.after.windingEdges,0);
 assert.equal(r.closedLoops,2);assert.equal(r.addedTriangles,4);
 assert.deepEqual(r.mesh.positions,data.positions);assert.deepEqual(r.mesh.colors,data.colors);
 assert.equal(JSON.stringify(data),snapshot);
 await assert.rejects(()=>geo.fillPlanarHoles(data,{maxLoops:1}),/boundary loop/i);
 const warped={...data,positions:data.positions.slice()};warped.positions[6*3+2]=1.3;
 await assert.rejects(()=>geo.fillPlanarHoles(warped,{maxLoops:4}),/planar/i);
 assert.equal(JSON.stringify(data),snapshot);
});
test('explicit hole repair triangulates a simple concave planar L-shaped opening without filling the notch',async()=>{
 const rim=[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]],n=rim.length;
 const positions=[...rim.flatMap(([x,y])=>[x,y,0]),...rim.flatMap(([x,y])=>[x,y,1])],indices=[];
 for(let i=0;i<n;i++){const j=(i+1)%n;indices.push(i,j,j+n,i,j+n,i+n);}
 // L-shaped base, reversed winding.
 indices.push(0,2,1,0,3,2,0,5,3,3,5,4);
 const r=await geo.fillSingleHole({positions,indices});
 assert.equal(r.closedLoops,1);assert.equal(r.addedTriangles,4);assert.equal(r.after.boundaryEdges,0);
 const cap=r.mesh.indices.slice(indices.length);let area=0;
 for(let i=0;i<cap.length;i+=3){const a=rim[cap[i]-n],b=rim[cap[i+1]-n],c=rim[cap[i+2]-n];assert.ok(a&&b&&c);area+=Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/2;}
 assert.equal(area,3);
});
test('overlapping or self-crossing planar boundary is refused instead of triangulating invalid surface',async()=>{
 const rim=[[0,0],[2,2],[0,2],[2,0],[3,1]],n=rim.length;
 const positions=[...rim.flatMap(([x,y])=>[x,y,0]),...rim.flatMap(([x,y])=>[x,y,1])],indices=[];
 for(let i=0;i<n;i++){const j=(i+1)%n;indices.push(i,j,j+n,i,j+n,i+n);}
 await assert.rejects(()=>geo.fillPlanarHoles({positions,indices}),/intersection|simple planar disk|degenerate/i);
});
test('winding repair only reverses inconsistent faces, preserving exact source attributes and face order',()=>{
 const data={...tetra,indices:[0,1,2,...tetra.indices.slice(3)],colors:Array(12).fill(.123),uvs:[0,0,1,0,0,1,1,1],materialIndices:[0,1,0,1]};
 const snapshot=JSON.stringify(data),r=geo.repairWinding(data);
 assert.equal(r.before.windingEdges,3);assert.equal(r.after.windingEdges,0);assert.equal(r.flippedFaces,1);
 assert.deepEqual(r.mesh.indices,tetra.indices);assert.deepEqual(r.mesh.positions,data.positions);
 assert.deepEqual(r.mesh.colors,data.colors);assert.deepEqual(r.mesh.uvs,data.uvs);assert.deepEqual(r.mesh.materialIndices,data.materialIndices);
 assert.equal(JSON.stringify(data),snapshot);
 assert.throws(()=>geo.repairWinding({...data,indices:[...data.indices,0,1,2]}),/manifold|duplicate/i);
});
test('guided paired quads honor user-specified existing source edge rather than crossing it',async()=>{
 const T=await import('three'),{pairSourceTriangles,inspect}=await import('../app/src/main/assets/js/retopo.mjs');
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0],3));g.setIndex([0,1,2,0,2,3]);
 assert.equal(inspect(pairSourceTriangles(g)).quads,1);
 const guarded=pairSourceTriangles(g,{guideEdges:[[0,2]]});
 assert.equal(inspect(guarded).quads,0);assert.equal(guarded.renderIndices,undefined);
 assert.equal(inspect(pairSourceTriangles(g,{guideEdges:[[0,1]]})).quads,1);
 assert.throws(()=>pairSourceTriangles(g,{guideEdges:[[1,3]]}),/source edge/i);
 assert.throws(()=>pairSourceTriangles(g,{guideEdges:[[0,99]]}),/guide/i);
});
test('rig design inspection validates normalized skin, actual posed morphology and read-only geometry',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0],3));g.setIndex([0,1,2,0,2,3]);
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,0,0,0,1,0,0,0,0,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));
 g.morphTargetsRelative=true;g.morphAttributes.position=[new T.Float32BufferAttribute(Array(12).fill(.01),3)];
 const mesh=new T.SkinnedMesh(g,new T.MeshStandardMaterial()),root=new T.Bone(),tip=new T.Bone();
 mesh.add(root);root.add(tip);tip.position.x=1;mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([root,tip]));
 mesh.morphTargetInfluences[0]=.3;tip.position.x=3.2;
 const r=await geo.diagnoseRigPose(mesh);
 assert.equal(r.invalidWeightVertices,0);assert.equal(r.invalidBoneReferences,0);assert.equal(r.morphTargets,1);assert.ok(r.pose.stretchedEdges>=2);
 assert.equal(tip.position.x,3.2);assert.equal(mesh.morphTargetInfluences[0],.3);
 assert.deepEqual([...g.attributes.position.array],[0,0,0,1,0,0,1,1,0,0,1,0]);
 g.attributes.skinWeight.setX(0,.5);g.attributes.skinIndex.setX(1,99);
 const bad=await geo.diagnoseRigPose(mesh);assert.equal(bad.invalidWeightVertices,1);assert.equal(bad.invalidBoneReferences,1);assert.equal(bad.pose,null);
});
test('rig LOD candidate evaluates retained positions across actual and isolated joint pose samples',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const n=12,p=[],ix=[],si=[],sw=[];
 for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){p.push(x/n,y/n,0);si.push(0,0,0,0);sw.push(1,0,0,0);}
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const a=y*(n+1)+x,b=a+1,c=a+n+2,d=a+n+1;ix.push(a,b,c,a,c,d);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(ix);g.setAttribute('skinIndex',new T.Uint16BufferAttribute(si,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(sw,4));
 const mesh=new T.SkinnedMesh(g),bone=new T.Bone();mesh.add(bone);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([bone]));bone.rotation.z=.2;
 const result=await geo.auditRigLodCandidate(mesh,{ratio:.5,maxError:.01});
 assert.ok(result.after.triangles<result.before.triangles);assert.equal(result.poses.length,3);
 for(const pose of result.poses){assert.equal(pose.maxRetainedPositionError,0);assert.equal(pose.candidate.collapsedFaces,0);assert.ok(Math.min(...pose.silhouetteIoU)>=.98);}
 assert.equal(bone.rotation.z,.2);assert.equal(g.index.count,ix.length);
});

test('rig LOD copy candidate exposes exact source vertex mapping for registered rig insertion',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const n=8,p=[],ix=[],si=[],sw=[];
 for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){p.push(x/n,y/n,0);si.push(0,0,0,0);sw.push(1,0,0,0);}
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const a=y*(n+1)+x,b=a+1,c=a+n+2,d=a+n+1;ix.push(a,b,c,a,c,d);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(ix);g.setAttribute('skinIndex',new T.Uint16BufferAttribute(si,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(sw,4));
 const mesh=new T.SkinnedMesh(g),bone=new T.Bone();mesh.add(bone);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([bone]));
 const result=await geo.auditRigLodCandidate(mesh,{ratio:.5,maxError:.01},{forCopy:true});
 assert.equal(result.acceptable,true);assert.ok(result.retainedVertices.length<p.length/3);
 assert.equal(result.candidateGeometry.attributes.skinIndex.count,result.retainedVertices.length);
 assert.equal(result.candidateGeometry.index.count, result.after.triangles*3);
 result.candidateGeometry.dispose();
});
test('nonmanifold edge blocks both cap and winding correction for the intended reason',async()=>{
 const source={positions:[0,0,0,1,0,0,0,1,0,0,0,1,0,-1,0],indices:[0,1,2,1,0,3,0,1,4]};
 const before=geo.diagnoseMesh(source);
 assert.equal(before.nonManifoldEdges,1);assert.equal(before.degenerateTriangles,0);assert.equal(before.duplicateTriangles,0);assert.equal(before.intersectionPairs,0);
 assert.throws(()=>geo.repairWinding(source),/nonmanifold/i);
 await assert.rejects(()=>geo.fillPlanarHoles(source),/repair other topology errors/i);
 assert.equal(source.indices.length,9);
});
test('mild nonplanar hole cap is explicit, bounded, and retains actual warped vertices',async()=>{
 const positions=[0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1.025,0,1,1],indices=[0,2,1,0,3,2,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7];
 const source={positions,indices};
 await assert.rejects(()=>geo.fillPlanarHoles(source),/planar/i);
 const r=await geo.fillPlanarHoles(source,{allowMildWarp:true});
 assert.equal(r.before.boundaryEdges,4);assert.equal(r.after.boundaryEdges,0);
 assert.equal(r.after.intersectionPairs,0);assert.deepEqual(r.mesh.positions,positions);assert.equal(r.addedTriangles,2);
 const extreme={...source,positions:positions.slice()};extreme.positions[20]=1.7;
 await assert.rejects(()=>geo.fillPlanarHoles(extreme,{allowMildWarp:true}),/planar|warp/i);
});
test('confirmed debris removal removes only explicitly selected intersecting closed component and preserves attributes',()=>{
 const p=[...tetra.positions,...tetra.positions.map((x,i)=>x*.7+.15)],ix=[...tetra.indices,...tetra.indices.map(i=>i+4)];
 const source={positions:p,indices:ix,colors:[...Array(12).fill(.2),...Array(12).fill(.8)]};
 const summary=geo.intersectingComponents(source);
 assert.equal(summary.components.length,2);assert.ok(summary.intersectionPairs>0);
 const repaired=geo.removeIntersectingComponent(source,{component:1});
 assert.equal(repaired.after.intersectionPairs,0);assert.equal(repaired.after.connectedComponents,1);
 assert.deepEqual(repaired.mesh.positions,tetra.positions);assert.deepEqual(repaired.mesh.colors,Array(12).fill(.2));
 assert.equal(source.indices.length,24);
 const clean={...source,positions:[...tetra.positions,...tetra.positions.map(x=>x+3)]};
 assert.throws(()=>geo.removeIntersectingComponent(clean,{component:1}),/intersect/i);
});
test('automatic limb-axis flow protects longitudinal and circumferential edges and generates native quads',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js'),{pairSourceTriangles,inspect}=await import('../app/src/main/assets/js/retopo.mjs');
 const p=[],ix=[],n=8,rows=5;
 for(let y=0;y<rows;y++)for(let i=0;i<n;i++){const a=i*2*Math.PI/n;p.push(Math.cos(a),y*.8,Math.sin(a));}
 for(let y=0;y<rows-1;y++)for(let i=0;i<n;i++){const a=y*n+i,b=y*n+(i+1)%n,c=b+n,d=a+n;ix.push(a,d,c,a,c,b);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(ix);
 const cage=pairSourceTriangles(g,{autoFlowAxis:1});
 assert.equal(inspect(cage).quads,n*(rows-1));assert.equal(cage.renderIndices.length,ix.length);
 assert.ok(cage.autoFlowProtectedEdges>=n*rows+n*(rows-1));
 for(const f of cage.faces){const heights=f.map(id=>cage.points[id][1]);assert.equal(new Set(heights).size,2);assert.equal(heights.filter(y=>y===Math.min(...heights)).length,2);}
});
test('closed irregular sphere receives real voxel quad topology with bounded silhouette and editable cage',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const g=new T.IcosahedronGeometry(1,2);
 // Non-indexed render geometry intentionally has no existing quad pairs.
 const result=await geo.makeVerifiedQuadCage(g,{cells:16,maxFaces:2500,minSilhouette:.90});
 assert.ok(result.quads>0);assert.equal(result.cage.faces.length,result.quads);
 assert.ok(result.cage.faces.every(f=>f.length===4));assert.ok(Math.min(...result.silhouetteIoU)>=.90);
 assert.equal(result.after.nonManifoldEdges,0);assert.equal(result.after.boundaryEdges,0);
});

test('non-round torus remesh has closed topology, full intersection scan and bounded projected area',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const g=new T.TorusGeometry(1,.4,12,24),r=await geo.makeVerifiedQuadCage(g,{cells:12,maxFaces:1500,minSilhouette:.9});
 assert.equal(r.after.intersectionsChecked,true);assert.equal(r.after.intersectionPairs,0);
 assert.ok(r.projectedAreaRatio.every(x=>x>=.9&&x<=1.1));
 assert.ok(r.silhouetteIoU.every(x=>x>=.9));assert.equal(r.after.boundaryEdges,0);
});
test('rig LOD audit samples actual authored bone clips without mutating live bones',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const n=8,p=[],ix=[],si=[],sw=[];
 for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){p.push(x/n,y/n,0);si.push(0,0,0,0);sw.push(1,0,0,0);}
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const a=y*(n+1)+x,b=a+1,c=a+n+2,d=a+n+1;ix.push(a,b,c,a,c,d);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(ix);g.setAttribute('skinIndex',new T.Uint16BufferAttribute(si,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(sw,4));
 const mesh=new T.SkinnedMesh(g),bone=new T.Bone();mesh.add(bone);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([bone]));
 const track=(name,axis)=>new T.AnimationClip(name,1,[new T.VectorKeyframeTrack(bone.uuid+'.position',[0,1],[0,0,0,...axis])]);
 const clips=[track('slide right',[.2,0,0]),track('slide up',[0,.2,0])];
 const r=await geo.auditRigLodCandidate(mesh,{ratio:.5,maxError:.01},{clips});
 assert.equal(r.acceptable,true);assert.equal(r.authoredClips.length,2);assert.ok(r.authoredClips.every(c=>c.samples===5));
 assert.equal(r.poses.length,13);assert.deepEqual(bone.position.toArray(),[0,0,0]);
});
