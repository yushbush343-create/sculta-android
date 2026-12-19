import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,SphereGeometry,PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {inspect,edit} from '../app/src/main/assets/js/retopo.mjs';
import {generate,paintBand,bend} from '../app/src/main/assets/js/guided.mjs';
const box=new BoxGeometry(2,4,2);
test('welded outward quads on every guide axis',()=>{
  for(const axis of [0,1,2]){
    const cage=generate(new SphereGeometry(1,16,12),axis);
    const info=inspect(cage);
    assert.equal(info.quads,160);
    assert.equal(info.winding,0);
    assert.ok([...info.links.values()].every(f=>f.length===2));
    assert.equal(info.poles,8);
  }
});
test('paint concentrates loops without changing budget or manual data',()=>{
  const base=generate(box,1);
  const bands=paintBand(undefined,1,0.51,1);
  const dense=generate(box,1,bands);
  const count=c=>c.points.filter(p=>Math.abs(p[1])<0.5).length;
  assert.ok(count(dense)>count(base));
  assert.equal(dense.faces.length,base.faces.length);
  assert.deepEqual(edit(dense,'move',[0]).bands,bands);
  assert.equal(paintBand(bands,1,0.51,-1).weights[4],0);
  assert.throws(()=>inspect({...base,bands:{axis:1,weights:[Infinity]}}));
});
test('reject open surfaces and measure simulated strain without mutating cage',()=>{
  assert.throws(()=>generate(new PlaneGeometry(),1));
  const manual={points:[[-1,-2,1],[1,-2,1],[1,2,1],[-1,2,1]],edges:[],faces:[[0,1,2,3]]};
  const copy=structuredClone(manual);
  assert.ok(bend(manual,box,1).peak>0);
  assert.deepEqual(manual,copy);
});
test('compare a hand-authored box cage and guided cage on the same 60 degree hinge',()=>{
  const manual={
    points:[[-1,-2,-1],[1,-2,-1],[1,-2,1],[-1,-2,1],[-1,2,-1],[1,2,-1],[1,2,1],[-1,2,1]],
    edges:[],faces:[[0,1,2,3],[7,6,5,4],[0,4,5,1],[1,5,6,2],[2,6,7,3],[3,7,4,0]]
  };
  assert.equal(inspect(manual).winding,0);
  const coarse=bend(manual,box,1);
  const guided=bend(generate(box,1),box,1);
  assert.ok(Math.abs(coarse.peak-(1-Math.sqrt(3)/2+0.25))<1e-6);
  assert.ok(guided.hot.length>0);
  console.log('Peak strain manual / guided',coarse.peak,guided.peak);
});

test('guided retopology rejects an open hole that falls between projection rays',()=>{
 const source=new SphereGeometry(1,32,24),indices=Array.from(source.index.array);
 indices.splice(17*3,3);
 source.setIndex(indices);
 assert.throws(()=>generate(source,1,undefined,2),/closed.*boundary|boundary.*closed/i);
 assert.equal(source.index.count,indices.length);
});

test('guided retopology rejects duplicate faces and disconnected solid components before projecting',()=>{
 const source=new BoxGeometry(2,4,2);
 const index=Array.from(source.index.array);
 source.setIndex([...index,...index.slice(0,3)]);
 assert.throws(()=>generate(source,1),/duplicate face|non-manifold edge/i);
 const first=new BoxGeometry(1,1,1).translate(-.52,0,0),second=new BoxGeometry(1,1,1).translate(.52,0,0);
 first.setAttribute('position',new first.attributes.position.constructor(
   [...first.attributes.position.array,...second.attributes.position.array],3));
 first.setIndex([...first.index.array,...second.index.array.map(i=>i+24)]);
 assert.throws(()=>generate(first,1),/single connected/i);
});

test('360-quad preview supports a dense source without an exhaustive ray-by-triangle scan',()=>{
 const source=new SphereGeometry(1,112,96);
 assert.ok(source.index.count/3>20000);
 let metrics;
 const cage=generate(source,1,undefined,6,{onMetrics:info=>{metrics=info;}});
 const result=inspect(cage);
 assert.equal(result.quads,360);
 assert.ok([...result.links.values()].every(f=>f.length===2));
 assert.ok(cage.points.every(p=>Math.abs(Math.hypot(...p)-1)<.002));
 assert.ok(metrics.triangleTests<250000,JSON.stringify(metrics));
});

test('guided projection worker accepts packed snapshots without changing caller buffers',async()=>{
 const {projectGuidedMesh}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const positions=box.attributes.position.array.slice(),indices=Uint32Array.from(box.index.array);
 const input={positions,indices,axis:1,resolution:2};
 const before=structuredClone(input);
 assert.deepEqual(projectGuidedMesh(input),generate(box,1,undefined,2));
 assert.deepEqual(input,before);
 assert.throws(()=>projectGuidedMesh({...input,positions:new Float32Array(270003)}),/invalid guided projection mesh/i);
 assert.throws(()=>projectGuidedMesh({...input,indices:Uint32Array.of(0,1,999)}),/triangular source|source triangle index/i);
});

test('guided worker capture keeps small indices and never transfers live render buffers',async()=>{
 const {captureGuidedGeometry}=await import('../app/src/main/assets/js/guided.mjs');
 const {projectGuidedMesh}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const source=new SphereGeometry(1,24,16);
 const snapshot=captureGuidedGeometry(source);
 assert.ok(snapshot.indices instanceof Uint16Array);
 assert.deepEqual(snapshot.positions,source.attributes.position.array);
 assert.notEqual(snapshot.positions.buffer,source.attributes.position.array.buffer);
 assert.notEqual(snapshot.indices.buffer,source.index.array.buffer);
 const delivered=structuredClone(snapshot,{transfer:[snapshot.positions.buffer,snapshot.indices.buffer]});
 assert.ok(source.attributes.position.array.byteLength>0&&source.index.array.byteLength>0);
 assert.deepEqual(projectGuidedMesh({...delivered,axis:1,resolution:2}),generate(source,1,undefined,2));
 assert.deepEqual(projectGuidedMesh({...delivered,indices:Uint32Array.from(delivered.indices),axis:1,resolution:2}),
  projectGuidedMesh({...delivered,axis:1,resolution:2}));
});

test('guided capture reads interleaved positions independently of the extra source attributes',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {captureGuidedGeometry}=await import('../app/src/main/assets/js/guided.mjs');
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.InterleavedBufferAttribute(
  new T.InterleavedBuffer(Float32Array.from([99,0,0,0,7, 99,1,0,0,7, 99,0,1,0,7]),5),3,1));
 assert.deepEqual(captureGuidedGeometry(g),{positions:Float32Array.from([0,0,0,1,0,0,0,1,0]),indices:null});
});

test('worker shrinkwrap resolves exact nearest ties in source triangle order without changing live buffers',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {projectCageShrinkwrap}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const {captureGuidedGeometry}=await import('../app/src/main/assets/js/guided.mjs');
 const source=new T.BoxGeometry(2,2,2),buffers=captureGuidedGeometry(source);
 const cage={points:[[0,0,0],[0,0,2]],edges:[],faces:[]};
 const snapshot=structuredClone(cage);
 const result=projectCageShrinkwrap({...buffers,cage,ids:[]});
 assert.deepEqual(result.cage.points,[[1,0,0],[0,0,1]]);
 assert.deepEqual(cage,snapshot);
 assert.deepEqual(buffers.indices,source.index.array);
 assert.ok(result.triangleChecks>0&&result.triangleChecks<=2*source.index.count/3);
 assert.throws(()=>projectCageShrinkwrap({...buffers,indices:Uint16Array.of(0,1,999),cage,ids:[]}),/invalid shrinkwrap mesh/i);
});

test('worker relaxation applies the same local averaging and surface snap as the editor',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {projectCageShrinkwrap}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const {captureGuidedGeometry}=await import('../app/src/main/assets/js/guided.mjs');
 const cage={points:[[-.6,-.6,1.1],[.6,-.6,1.1],[.6,.6,1.1],[-.6,.6,1.1]],edges:[],faces:[[0,1,2,3]]};
 const source=captureGuidedGeometry(new T.BoxGeometry(2,2,2));
 const snap=coords=>{
  const triangle=new T.Triangle(),p=new T.Vector3(...coords),hit=new T.Vector3(),nearest=new T.Vector3();
  let best=Infinity;
  for(let i=0;i<source.indices.length;i+=3){
   triangle.a.fromArray(source.positions,source.indices[i]*3);
   triangle.b.fromArray(source.positions,source.indices[i+1]*3);
   triangle.c.fromArray(source.positions,source.indices[i+2]*3);
   const d=triangle.closestPointToPoint(p,hit).distanceToSquared(p);
   if(d<best){best=d;nearest.copy(hit);}
  }
  return nearest.toArray();
 };
 const step=input=>edit(input,'relax',[1],snap);
 const output=projectCageShrinkwrap({...source,cage,ids:[1],action:'relax'});
 assert.deepEqual(output.cage,step(cage));
 const repeated=projectCageShrinkwrap({...source,cage,ids:[1],action:'relax',passes:3});
 assert.deepEqual(repeated.cage,step(step(step(cage))));
 assert.deepEqual(cage.points[1],[.6,-.6,1.1]);
});

test('dense surface relaxation honors the same pinned open border as the editor',async()=>{
 const {projectCageShrinkwrap}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const {captureGuidedGeometry}=await import('../app/src/main/assets/js/guided.mjs');
 const points=[-.65,0,.65].flatMap(y=>[-.65,0,.65].map(x=>[x,y,.1]));
 points[4]=[-.21,.17,.1];
 const cage={points,edges:[],faces:[[0,1,4,3],[1,2,5,4],[3,4,7,6],[4,5,8,7]]};
 const output=projectCageShrinkwrap({...captureGuidedGeometry(new PlaneGeometry(2,2)),cage,ids:[],action:'relax',pinBoundary:true});
 assert.deepEqual(output.cage.points.filter((_,i)=>i!==4),points.filter((_,i)=>i!==4));
 assert.equal(output.cage.points[4][2],0);
 assert.notDeepEqual(output.cage.points[4],points[4]);
});

test('voxel quad retopology accepts exact duplicated capsule pole corners but refuses repeated source indices',async()=>{
 const {CapsuleGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const geometry=new CapsuleGeometry(.5,1,6,24),indices=geometry.index.array;
 const p=geometry.attributes.position.array;
 for(let i=0;i<p.length;i++)if(Math.abs(p[i])<1e-7)p[i]=0;
 const snapshot=indices.slice(),points=p.slice();
 const cage=voxelQuadCage(geometry,{cells:16}),info=inspect(cage);
 assert.ok(cage.faces.length>100&&info.winding===0&&info.pinched.length===0);
 assert.ok([...info.links.values()].every(faces=>faces.length===2));
 assert.equal(cage.points.length-info.links.size+cage.faces.length,2);
 assert.deepEqual(indices,snapshot);assert.deepEqual(geometry.attributes.position.array,points);
 indices[1]=indices[0];
 assert.throws(()=>voxelQuadCage(geometry,{cells:16}),/three distinct vertices/i);
});

test('guarded voxel surface fitting improves the capsule cage without altering quad layout',async()=>{
 const {CapsuleGeometry,Vector3}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const {auditClosedSource}=await import('../app/src/main/assets/js/guided.mjs');
 const {validateSurfaceDeviation}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const {quadPanels}=await import('../app/src/main/assets/js/retopo.mjs');
 const g=new CapsuleGeometry(.5,1,6,24),p=g.attributes.position.array;
 for(let i=0;i<p.length;i++)if(Math.abs(p[i])<1e-7)p[i]=0;
 const source=auditClosedSource(g.attributes.position,g.index,g.index.count,new Vector3(),2,{ignoreExactCoincidentCorners:true});
 const raw=voxelQuadCage(g,{cells:16,surfaceFit:false}),fit=voxelQuadCage(g,{cells:16,surfaceFit:true});
 const deviation=cage=>validateSurfaceDeviation(source,
  {positions:Float32Array.from(cage.points.flat(),v=>v/2),indices:Uint32Array.from(quadPanels(cage))},.125);
 assert.deepEqual(fit.faces,raw.faces);
 assert.equal(inspect(fit).winding,0);
 assert.ok(deviation(fit)<deviation(raw)*.85,'Surface fitting should reduce the sampled maximum error.');
});

test('surface fit retains exact reflected cage topology and a valid raw fallback',async()=>{
 const {TorusGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {voxelQuadCage}=await import('../app/src/main/assets/js/voxel-quad-cage.mjs');
 const geometry=new TorusGeometry(2,.6,12,16),opts={cells:16,mirrorAxes:['x']};
 const raw=voxelQuadCage(geometry,opts),fit=voxelQuadCage(geometry,{...opts,surfaceFit:true});
 assert.equal(fit.surfaceFitted,true);assert.deepEqual(fit.faces,raw.faces);
 assert.notDeepEqual(fit.points,raw.points);
 for(const [x,y,z] of fit.points)assert.ok(fit.points.some(([u,v,w])=>Math.abs(u+x)<1e-12&&v===y&&w===z));
 const xyz={cells:16,mirrorAxes:['x','y','z']};
 const fallback=voxelQuadCage(geometry,{...xyz,surfaceFit:true});
 assert.equal(fallback.surfaceFitted,false);
 const {surfaceFitted,...geometryOnly}=fallback;
 assert.deepEqual(geometryOnly,voxelQuadCage(geometry,xyz));
});
