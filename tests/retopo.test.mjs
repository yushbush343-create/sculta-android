import test from 'node:test';
import assert from 'node:assert/strict';
import {edit, inspect, trace, obj} from '../app/src/main/assets/js/retopo.mjs';
const cage={points:[[0,0,0],[1,0,0],[1,1,0],[0,1,0]],edges:[],faces:[[0,1,2,3]]};
test('mirror welds seam and reverses winding',()=>{
 const out=edit(cage,'mirror',[]);
 assert.equal(out.points.length,6);
 assert.equal(inspect(out).asymmetric,0);
 assert.equal(obj(out).match(/^f /gm).length,2);
 assert.deepEqual(trace(out,[1,2],'ring').sort(),[0,1,2,3,4,5]);
 assert.deepEqual(trace(out,[0,1],'loop').sort(),[0,1,4]);
});
test('reject invalid edits without damaging source',()=>{
 assert.throws(()=>edit(cage,'face',[3,2,1,0]));
 assert.throws(()=>edit(cage,'merge',[0,2]));
 assert.throws(()=>inspect({...cage,faces:[[0,1,8]]}));
 assert.equal(cage.points.length,4);
});
test('bridge and relax on surface',()=>{
 const out=edit({...cage,edges:[[0,1],[2,3]],faces:[]},'bridge',[0,1,2,3]);
 assert.deepEqual(out.faces,cage.faces);
 assert.equal(edit(out,'relax',[1],p=>[...p.slice(0,2),2]).points[1][2],2);
});
test('reject a third face on an edge and flag reversed neighbors',()=>{
 const patch={...cage,points:[...cage.points,[0,-1,0],[1,-1,0]],faces:[...cage.faces,[0,1,4]]};
 assert.equal(inspect(patch).winding,1);
 assert.deepEqual(inspect(patch).windingEdges,[[0,1]]);
 assert.deepEqual(inspect(cage).windingEdges,[]);
 assert.throws(()=>edit(patch,'face',[1,0,5]),/Non-manifold/);
});
test('move a corner and slide an edge without mutating originals',()=>{
 const moved=edit(cage,'move',[1],()=>[2,0,0]);
 assert.equal(moved.points[1][0],2);
 const slid=edit(cage,'slide',[0,1,2]);
 assert.equal(slid.points[1][1],0.25);
 assert.equal(cage.points[1][1],0);
});

test('pinched cage vertex is diagnosed without rejecting an editable draft',async()=>{
 const {quadPanels}=await import('../app/src/main/assets/js/retopo.mjs');
 const draft={points:[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[-1,0,0],[-1,-1,0],[0,-1,0]],
   edges:[],faces:[[0,1,2,3],[0,4,5,6]]};
 assert.deepEqual(inspect(draft).pinched,[0]);
 assert.throws(()=>quadPanels(draft),/pinched.*vertex|vertex.*fan/i);
 assert.deepEqual(quadPanels(cage),[0,1,2,0,2,3]);
 const fixed={...draft,points:[...draft.points,[-1,1,0]],faces:[...draft.faces,[0,3,7,4]]};
 assert.deepEqual(inspect(fixed).pinched,[]);
 assert.equal(quadPanels(fixed).length,18);
});

test('topology-based pairing converts a non-convex torus without projecting through its hole',async()=>{
 const {TorusGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {pairSourceTriangles,quadPanels}=await import('../app/src/main/assets/js/retopo.mjs');
 const {buildSculptConnectivity}=await import('../app/src/main/assets/js/sculpt-connectivity.mjs');
 const geometry=new TorusGeometry(2,.6,12,16);
 const paired=pairSourceTriangles(geometry);
 const info=inspect(paired);
 assert.equal(info.quads,192);
 assert.equal(info.winding,0);assert.deepEqual(info.pinched,[]);
 const positions=Float32Array.from(paired.points.flat());
 const topo=buildSculptConnectivity(positions,Uint32Array.from(quadPanels(paired)));
 assert.equal(topo.boundaryCount,0);
 assert.equal(topo.vertexCount-topo.edges.length+topo.faces.length,0);
});

test('triangle pairing does not make a quad across a hard corner',async()=>{
 const {BufferGeometry,Float32BufferAttribute}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {pairSourceTriangles}=await import('../app/src/main/assets/js/retopo.mjs');
 const geometry=new BufferGeometry();
 geometry.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,0,1,0,0,0,1],3));
 geometry.setIndex([0,1,2,1,0,3]);
 const draft=pairSourceTriangles(geometry);
 assert.equal(inspect(draft).quads,0);assert.equal(draft.faces.length,2);
});

test('a split render seam is not paired when preserving the original UV charts',async()=>{
 const {BufferGeometry,Float32BufferAttribute}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {pairSourceTriangles}=await import('../app/src/main/assets/js/retopo.mjs');
 const geometry=new BufferGeometry();
 geometry.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,0,0,1,1,0,0,1,0],3));
 assert.equal(inspect(pairSourceTriangles(geometry)).quads,1);
 const protectedDraft=pairSourceTriangles(geometry,{keepRenderSeams:true});
 assert.equal(inspect(protectedDraft).quads,0);
 assert.equal(protectedDraft.renderIndices,undefined);
 geometry.setIndex([0,1,2,0,2,5]);
 const paired=pairSourceTriangles(geometry,{keepRenderSeams:true});
 const orient=indices=>Array.from({length:indices.length/3},(_,i)=>{
   const t=Array.from(indices.slice(3*i,3*i+3)),first=t.indexOf(Math.min(...t));
   return [...t.slice(first),...t.slice(0,first)].join(',');
 }).sort();
 assert.deepEqual(orient(paired.renderIndices),orient(geometry.index.array));
});

test('an unmatched face can reclaim a greedy pairing through a valid three-edge swap',async()=>{
 const {BufferGeometry,Float32BufferAttribute}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {pairSourceTriangles}=await import('../app/src/main/assets/js/retopo.mjs');
 const geometry=new BufferGeometry();
 geometry.setAttribute('position',new Float32BufferAttribute([
   .89,.46,0,-.06,1,0,-.72,.7,0,-.92,-.38,0,.03,-1,0,.88,-.48,0
 ],3));
 geometry.setIndex([0,1,2,0,2,3,0,3,4,0,4,5]);
 const draft=pairSourceTriangles(geometry,{keepRenderSeams:true});
 assert.equal(inspect(draft).quads,2);
 assert.equal(inspect(draft).winding,0);
 assert.equal(draft.renderIndices.length,geometry.index.count);
 assert.deepEqual(pairSourceTriangles(geometry,{keepRenderSeams:true}),draft);
});

test('voxel quads create a fresh cage from a closed concave source and refuse an open plane',async()=>{
 const {TorusGeometry,PlaneGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const geometry=new TorusGeometry(2,.6,12,16),prior=geometry.attributes.position.array.slice();
 const result=voxelQuadCage(geometry);
 assert.equal(inspect(result).quads,658);
 assert.equal(geometry.index.count/6,192,'The new quads do not just pair source triangles.');
 assert.deepEqual(geometry.attributes.position.array,prior);
 assert.throws(()=>voxelQuadCage(new PlaneGeometry(2,2)),/closed solid/i);
});

test('voxel quad density changes cage resolution while rejecting grids over the preview cap',async()=>{
 const {TorusGeometry,BoxGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const g=new TorusGeometry(2,.6,12,16);
 const counts=[12,16,24].map(cells=>voxelQuadCage(g,{cells}).faces.length);
 assert.deepEqual(counts,[302,658,1346]);
 assert.throws(()=>voxelQuadCage(g,{cells:17}),/12, 16, 24, 36 or 64 cells/i);
 assert.throws(()=>voxelQuadCage(new BoxGeometry(2,2,2),{cells:24}),/quad budget/i);
});

test('mirror X voxel quads preserve exact reflected vertices and reject an asymmetric source',async()=>{
 const {BoxGeometry,TorusGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const torus=new TorusGeometry(2,.6,12,16);
 const mirrored=voxelQuadCage(torus,{mirrorX:true});
 assert.equal(inspect(mirrored).asymmetric,0);
 const lookup=new Map(mirrored.points.map((p,i)=>[p.join(','),i]));
 const faces=new Set(mirrored.faces.map(f=>[...f].sort((a,b)=>a-b).join(',')));
 for(const f of mirrored.faces)assert.ok(faces.has(f.map(i=>{
  const [x,y,z]=mirrored.points[i];return lookup.get([-x,y,z].join(','));
 }).sort((a,b)=>a-b).join(',')));
 const uneven=new BoxGeometry(2,2,2),p=uneven.attributes.position;
 for(let i=0;i<p.count;i++)if(p.getX(i)>0&&p.getY(i)>0)p.setZ(i,p.getZ(i)+.2);
 const prior=p.array.slice();
 assert.throws(()=>voxelQuadCage(uneven,{mirrorX:true}),/mirror|symmetric/i);
 assert.deepEqual(p.array,prior);
});

test('relaxed voxel quads keep the same symmetric topology and improve edge regularity',async()=>{
 const {TorusGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const source=new TorusGeometry(2,.6,12,16);
 const before=voxelQuadCage(source,{mirrorX:true}),after=voxelQuadCage(source,{mirrorX:true,relax:true});
 const variance=cage=>{
  const lengths=inspect(cage).lines.map(([a,b])=>Math.hypot(...cage.points[a].map((v,i)=>v-cage.points[b][i])));
  const mean=lengths.reduce((t,v)=>t+v,0)/lengths.length;
  return lengths.reduce((t,v)=>t+(v/mean-1)**2,0)/lengths.length;
 };
 assert.equal(after.relaxed,true);
 assert.deepEqual(after.faces,before.faces);
 assert.equal(inspect(after).asymmetric,0);
 assert.ok(variance(after)<variance(before)*.97,'Relaxation should reduce relative edge-length variation.');
});

test('Detail voxel grid preserves a thin-limbed generated humanoid as one closed cage',async()=>{
 const {BufferGeometry,BufferAttribute}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {createCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const b=createCharacter({bodyType:'average',facialDetails:false,hair:{strands:2}}).meshes[0],g=new BufferGeometry();
 g.setAttribute('position',new BufferAttribute(b.positions,3));g.setIndex(new BufferAttribute(b.indices,1));
 const detail=voxelQuadCage(g,{cells:36}),topology=inspect(detail);
 assert.equal(detail.faces.length,684);
 assert.equal(detail.points.length-topology.links.size+detail.faces.length,2);
 assert.ok(Math.abs(Math.max(...detail.points.map(p=>p[0]))-Math.max(...b.positions.filter((_,i)=>i%3===0)))<.06);
 assert.ok(Math.min(...detail.points.map(p=>p[1]))<.04);
});

test('voxel cage can keep exact X, Y and Z mirrors without guessing an asymmetric source',async()=>{
 const {BoxGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const source=new BoxGeometry(2,1.6,1);
 const result=voxelQuadCage(source,{mirrorAxes:['x','y','z'],relax:true});
 const keys=new Map(result.points.map((p,i)=>[p.join(','),i]));
 const identity=face=>face.slice().sort((a,b)=>a-b).join(',');
 const faces=new Set(result.faces.map(identity));
 for(const axis of [0,1,2])for(const face of result.faces){
  const mapped=face.map(i=>keys.get(result.points[i].map((v,k)=>k===axis?-v:v).join(',')));
  assert.ok(mapped.every(Number.isInteger)&&faces.has(identity(mapped)));
 }
 const shifted=source.clone();shifted.translate(0,.1,0);
 assert.throws(()=>voxelQuadCage(shifted,{mirrorAxes:['x','y']}),/centered on local Y=0/i);
 assert.throws(()=>voxelQuadCage(source,{mirrorAxes:['a']}),/invalid voxel mirror axis/i);
});

test('two greedy pairs can be replaced by three valid quads along a five-edge strip',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {pairSourceTriangles}=await import('../app/src/main/assets/js/retopo.mjs');
 let x=0;const p=[];
 for(const [i,gap] of [0,1,1,2,1,2,1,1].entries()){x+=gap;p.push(x,i%2,0);}
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(p,3));
 g.setIndex(Array.from({length:6},(_,i)=>i%2?[i,i+1,i+2]:[i+1,i,i+2]).flat());
 const result=pairSourceTriangles(g,{keepRenderSeams:true});
 assert.equal(inspect(result).quads,3);
 assert.equal(result.renderIndices.length,18);
 assert.deepEqual(pairSourceTriangles(g,{keepRenderSeams:true}),result);
 // Split the render vertices across one needed join: pairing may not cross it.
 const seamed=g.clone(),indices=Array.from(g.index.array);
 const points=p.slice(),offset=p.length/3;
 for(let i=0;i<3;i++){points.push(...p.slice(indices[i]*3,indices[i]*3+3));indices[i]=offset+i;}
 seamed.setAttribute('position',new T.Float32BufferAttribute(points,3));seamed.setIndex(indices);
 assert.equal(inspect(pairSourceTriangles(seamed,{keepRenderSeams:true})).quads,2);
 assert.equal(inspect(pairSourceTriangles(seamed)).quads,3);
});

test('quad pairing preserves face-set borders and emits exact labels in packed render order',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {pairSourceTriangles}=await import('../app/src/main/assets/js/retopo.mjs');
 const g=new T.PlaneGeometry(2,1,2,1);
 const labeled=pairSourceTriangles(g,{faceIds:Uint8Array.of(3,3,7,7)});
 assert.equal(inspect(labeled).quads,2);
 assert.deepEqual(labeled.renderFaceIds,Uint8Array.of(3,3,7,7));
 const {projectGuidedMesh}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 assert.deepEqual(projectGuidedMesh({positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array),
  strategy:'pairing',faceIds:Uint8Array.of(3,3,7,7)}),labeled);
 const interrupted=pairSourceTriangles(g,{faceIds:Uint8Array.of(3,7,7,7)});
 assert.ok(inspect(interrupted).quads<2);
 assert.equal(interrupted.renderIndices,undefined);
 assert.throws(()=>pairSourceTriangles(g,{faceIds:Uint8Array.of(3)}),/face sets/i);
});

test('quad pairs stay inside material slots and report the reordered triangle materials',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {pairSourceTriangles}=await import('../app/src/main/assets/js/retopo.mjs');
 const g=new T.PlaneGeometry(2,1,2,1);
 const paired=pairSourceTriangles(g,{materialIds:Uint8Array.of(1,1,0,0)});
 assert.equal(inspect(paired).quads,2);
 assert.deepEqual(paired.renderMaterialIds,Uint8Array.of(1,1,0,0));
 const cut=pairSourceTriangles(g,{materialIds:Uint8Array.of(1,0,0,0)});
 assert.ok(inspect(cut).quads<2);
 assert.equal(cut.renderIndices,undefined);
 assert.throws(()=>pairSourceTriangles(g,{materialIds:Uint8Array.of(0)}),/material/i);
});

test('high-detail voxel grids preserve supported humanoids without raising the triangle budget',async()=>{
 const {BufferGeometry,BufferAttribute,BoxGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {createCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 for(const [bodyType,quads] of [['average',2306],['petite',2390]]){
  const source=createCharacter({bodyType,facialDetails:false,hair:{strands:1}});
  const b=source.meshes[0],g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(b.positions,3));g.setIndex(new BufferAttribute(b.indices,1));
  const current=voxelQuadCage(g,{cells:64}),stats=inspect(current);
  assert.equal(current.points.length-stats.links.size+current.faces.length,2);
  assert.equal(stats.winding,0);
  assert.equal(current.faces.length,quads);
 }
 assert.throws(()=>voxelQuadCage(new BoxGeometry(2,1,.7),{cells:64}),/quad budget/i);
});

test('high-detail cage resolves the modeled-thumb fixture without weakening coarser safety guards',async()=>{
 const {BufferGeometry,BufferAttribute}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {createCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const {quadPanels}=await import('../app/src/main/assets/js/retopo.mjs');
 const {buildSculptConnectivity}=await import('../app/src/main/assets/js/sculpt-connectivity.mjs');
 const b=createCharacter({bodyType:'average',detailHands:true,facialDetails:false,hair:{strands:1}}).meshes[0];
 const g=new BufferGeometry(),positions=b.positions.slice(),indices=b.indices.slice();
 g.setAttribute('position',new BufferAttribute(b.positions,3));g.setIndex(new BufferAttribute(b.indices,1));
 assert.throws(()=>voxelQuadCage(g,{cells:24}),/changed the source topology|detail tolerance|ambiguous voxel/i);
 assert.equal(voxelQuadCage(g,{cells:36}).faces.length,688);
 const result=voxelQuadCage(g,{cells:64});
 assert.equal(result.faces.length,2198);
 const topology=buildSculptConnectivity(Float32Array.from(result.points.flat()),Uint32Array.from(quadPanels(result)));
 assert.equal(topology.boundaryCount,0);
 assert.equal(topology.vertexCount-topology.edges.length+topology.faces.length,2);
 assert.deepEqual(g.attributes.position.array,positions);
 assert.deepEqual(g.index.array,indices);
});

const bridgeGap=()=>({
 points:[[-.87,-.43,0],[-.32,-.43,0],[-.32,.43,0],[-.87,.43,0],
   [.32,-.43,0],[.87,-.43,0],[.87,.43,0],[.32,.43,0]],
 edges:[],faces:[[0,1,2,3],[4,5,6,7]]
});

test('bridge orients a quad against both existing boundary edges',()=>{
 const source=bridgeGap();
 const result=edit(source,'bridge',[1,2,7,4]);
 assert.equal(inspect(result).winding,0);
 assert.deepEqual(result.faces.at(-1),[1,4,7,2]);
 assert.equal(inspect(result).quads,3);
 assert.deepEqual(source,bridgeGap());
});

test('bridge refuses incompatible winding without mutating either boundary',()=>{
 const source=bridgeGap();
 source.faces[1].reverse();
 const before=structuredClone(source);
 assert.throws(()=>edit(source,'bridge',[1,2,7,4]),/bridge.*winding/i);
 assert.deepEqual(source,before);
});

const rowGap=()=>({
 points:[-.87,-.32,.32,.87].flatMap(x=>[-.65,0,.65].map(y=>[x,y,0])),
 edges:[],faces:[[0,3,4,1],[1,4,5,2],[6,9,10,7],[7,10,11,8]]
});

test('bridge rows joins two open three-point chains with a consistently wound quad strip',()=>{
 const source=rowGap(),rows=[3,4,5,6,7,8];
 const out=edit(source,'bridge-rows',rows),report=inspect(out);
 assert.deepEqual(out.faces.slice(-2),[[3,6,7,4],[4,7,8,5]]);
 assert.equal(report.quads,6);assert.equal(report.winding,0);assert.deepEqual(report.pinched,[]);
 assert.deepEqual(source,rowGap());
 assert.throws(()=>edit(source,'bridge-rows',[3,5,4,6,7,8]),/existing.*edges/i);
 assert.throws(()=>edit(source,'bridge-rows',[3,4,5,8,7,6]),/bridge.*winding/i);
});

test('bridge rows refuses a winding contradiction atomically',()=>{
 const source=rowGap();
 source.faces[2].reverse();
 source.faces[3].reverse();
 const before=structuredClone(source);
 assert.throws(()=>edit(source,'bridge-rows',[3,4,5,6,7,8]),/bridge.*winding/i);
 assert.deepEqual(source,before);
});

test('reverse a selected draft face by unordered corners and repair a conflicting bridge',()=>{
 const source=bridgeGap();
 source.faces[1].reverse();
 const before=structuredClone(source);
 const fixed=edit(source,'reverse-face',[6,4,7,5]);
 assert.deepEqual(fixed.faces[0],source.faces[0]);
 assert.deepEqual(fixed.faces[1],[7,4,5,6],'The original first corner and diagonal must stay fixed.');
 const bridged=edit(fixed,'bridge',[1,2,7,4]);
 assert.equal(inspect(bridged).winding,0);
 assert.deepEqual(source,before);
 assert.throws(()=>edit(source,'reverse-face',[3,4,7]),/select the corners of one existing face/i);
});

test('repair island winding preserves the seed orientation and leaves other islands alone',()=>{
 const draft={points:[...cage.points,[2,0,0],[2,1,0],[4,0,0],[5,0,0],[4,1,0]],
   edges:[],faces:[[0,1,2,3],[1,2,5,4],[6,8,7]]};
 const before=structuredClone(draft);
 const fixed=edit(draft,'repair-winding',[2,0,3,1]);
 assert.deepEqual(fixed.faces[0],draft.faces[0]);
 assert.deepEqual(fixed.faces[1],[1,4,5,2]);
 assert.deepEqual(fixed.faces[2],draft.faces[2]);
 assert.deepEqual(inspect(fixed).windingEdges,[]);
 assert.deepEqual(draft,before);
 assert.throws(()=>edit(fixed,'repair-winding',[0,1,2,3]),/already consistently wound/i);
});

test('repair island winding refuses a Möbius strip rather than committing a partial flip',()=>{
 const n=5,points=[],faces=[];
 for(let i=0;i<n;i++){
  const t=i*2*Math.PI/n;
  for(const w of [-.3,.3]){
   const r=2+w*Math.cos(t*.5);
   points.push([r*Math.cos(t),r*Math.sin(t),w*Math.sin(t*.5)]);
  }
 }
 for(let i=0;i<n;i++){
  const a=2*i,b=a+1,c=i===n-1?1:a+2,d=i===n-1?0:a+3;
  faces.push([a,b,d],[a,d,c]);
 }
 const source={points,faces,edges:[]},before=structuredClone(source);
 assert.doesNotThrow(()=>inspect(source));
 assert.throws(()=>edit(source,'repair-winding',[0,1,3]),/cannot make.*winding consistent/i);
 assert.deepEqual(source,before);
});

test('moving a cage point across the opposite edge cannot flip a valid triangle',()=>{
 const source={points:[[-.7,-.25,0],[.7,-.25,0],[0,.5,0]],edges:[],faces:[[0,1,2]]};
 const before=structuredClone(source);
 assert.throws(()=>edit(source,'move',[2],()=>[0,-.6,0]),/flip.*cage face/i);
 assert.deepEqual(source,before);
 assert.deepEqual(edit(source,'move',[2],()=>[.1,.5,.2]).points[2],[.1,.5,.2]);
});

test('shrinkwrap must not turn an entire quad backwards while retaining its winding count',()=>{
 const source=structuredClone(cage);
 assert.throws(()=>edit(source,'wrap',[],([x,y,z])=>[-x,y,z]),/flip.*cage face/i);
 assert.deepEqual(edit(source,'wrap',[],([x,y,z])=>[x,y,z+.1]).faces,source.faces);
 assert.deepEqual(source,cage);
});

test('bounded high-detail origins support the heavy thumb preset while still rejecting over-budget child topology',async()=>{
 const {BufferGeometry,BufferAttribute}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {createCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const {quadPanels}=await import('../app/src/main/assets/js/retopo.mjs');
 const {buildSculptConnectivity}=await import('../app/src/main/assets/js/sculpt-connectivity.mjs');
 function geometry(bodyType){
  const body=createCharacter({bodyType,detailHands:true,facialDetails:false,hair:{strands:1}}).meshes[0];
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(body.positions,3));g.setIndex(new BufferAttribute(body.indices,1));
  return g;
 }
 const child=geometry('child'),source=child.attributes.position.array.slice();
 assert.throws(()=>voxelQuadCage(child,{cells:64}),/voxel quad budget exceeded/i);
 assert.deepEqual(child.attributes.position.array,source);
 const result=voxelQuadCage(geometry('heavy'),{cells:64});
 assert.equal(result.faces.length,2404);
 const topology=buildSculptConnectivity(Float32Array.from(result.points.flat()),Uint32Array.from(quadPanels(result)));
 assert.equal(topology.boundaryCount,0);
 assert.equal(topology.vertexCount-topology.edges.length+topology.faces.length,2);
});

test('explicit auto voxel detail reports its finest acceptable grid without changing manual limits',async()=>{
 const {TorusGeometry,BoxGeometry,PlaneGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const torus=new TorusGeometry(2,.6,12,16),prior=torus.attributes.position.array.slice();
 assert.throws(()=>voxelQuadCage(torus,{cells:64}),/quad budget/i);
 const manual=voxelQuadCage(torus,{cells:24});
 const {voxelDensity,densityAttempts,...auto}=voxelQuadCage(torus,{cells:'auto'});
 assert.equal(voxelDensity,24);
 assert.deepEqual(densityAttempts,[64,36,24]);
 assert.deepEqual(auto,manual);
 assert.deepEqual(torus.attributes.position.array,prior);
 const box=voxelQuadCage(new BoxGeometry(2,2,2),{cells:'auto'});
 assert.equal(box.voxelDensity,16);
 assert.deepEqual(box.densityAttempts,[64,36,24,16]);
 assert.equal(box.faces.length,1536);
 assert.throws(()=>voxelQuadCage(new PlaneGeometry(2,2),{cells:'auto'}),/closed solid/i);
});

test('the voxel worker reports each actual Auto density attempt in order',async()=>{
 const {TorusGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {projectGuidedMesh}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const g=new TorusGeometry(2,.6,12,16),events=[];
 const output=projectGuidedMesh({positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array),
   strategy:'voxel',voxelCells:'auto'},event=>events.push(event));
 assert.equal(output.voxelDensity,24);
 assert.deepEqual(events,Array.from([64,36,24],(cells,i)=>({stage:'voxel-grid',cells,attempt:i+1,total:5})));
});

test('Relax can pin the open border without preventing interior point movement',()=>{
 const source={
  points:[-.65,0,.65].flatMap(y=>[-.65,0,.65].map(x=>[x,y,0])),
  edges:[],faces:[[0,1,4,3],[1,2,5,4],[3,4,7,6],[4,5,8,7]]
 };
 source.points[4]=[-.21,.17,0];
 const pinned=edit(source,'relax',[],p=>p,{pinBoundary:true});
 assert.deepEqual(pinned.points.filter((_,i)=>i!==4),source.points.filter((_,i)=>i!==4));
 assert.notDeepEqual(pinned.points[4],source.points[4]);
 assert.deepEqual(pinned.faces,source.faces);
 assert.notDeepEqual(edit(source,'relax',[]).points[0],source.points[0]);
 assert.throws(()=>edit(source,'relax',[0],p=>p,{pinBoundary:true}),/no unpinned points moved/i);
});

test('three Relax passes equal three individual passes as one bounded edit',()=>{
 const source={
  points:[-.65,0,.65].flatMap(y=>[-.65,0,.65].map(x=>[x,y,0])),
  edges:[],faces:[[0,1,4,3],[1,2,5,4],[3,4,7,6],[4,5,8,7]]
 };
 source.points[4]=[-.21,.17,0];
 const before=structuredClone(source);
 const apply=cage=>edit(cage,'relax',[],p=>p,{pinBoundary:true});
 const repeated=apply(apply(apply(source)));
 const batched=edit(source,'relax',[],p=>p,{pinBoundary:true,passes:3});
 assert.deepEqual(batched,repeated);
 assert.deepEqual(source,before);
 for(const invalid of [0,2.5,6])assert.throws(()=>edit(source,'relax',[],p=>p,{passes:invalid}),/one to five relax passes/i);
});

test('voxel quad budgets count faces, preserve manual density and restrict Auto output',async()=>{
 const {TorusGeometry,BoxGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {projectGuidedMesh}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const run=(g,voxelCells,voxelBudget)=>projectGuidedMesh({positions:g.attributes.position.array,indices:g.index.array,
  strategy:'voxel',voxelCells,voxelBudget});
 const torus=new TorusGeometry(2,.6,12,16);
 assert.equal(run(torus,'auto',700).voxelDensity,16);
 assert.throws(()=>run(torus,24,700),/quad budget/i);
 for(const bad of [0,2501,600.5,NaN])assert.throws(()=>run(torus,16,bad),/quad budget/i);
 const box=new BoxGeometry(2,2,2);
 assert.equal(run(box,'auto',1536).faces.length,1536);
 assert.equal(run(box,'auto',1535).faces.length,864);
 assert.throws(()=>run(box,'auto',800),/no safe voxel detail/i);
});
