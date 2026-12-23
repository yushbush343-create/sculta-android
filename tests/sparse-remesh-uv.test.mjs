import test from 'node:test';
import assert from 'node:assert/strict';
import * as charts from '../app/src/main/assets/js/sparse-remesh-uv.mjs';

function twoFaces(seam=false){
 // Shared geometric edge at x=1 with independently indexed corner data.
 const positions=Float32Array.from([0,0,0,1,0,0,1,1,0,1,1,0,1,0,0,2,1,0]);
 const indices=Uint32Array.from([0,1,2,3,4,5]);
 const uv=Float32Array.from(seam?[0,0,1,0,1,1, 3,1,3,0,4,1]:[0,0,1,0,1,1, 1,1,1,0,2,1]);
 return {positions,indices,uv};
}
test('UV charts join exactly matching edge corners across duplicated positions',()=>{
 const result=charts.classifyRemeshUvCharts(twoFaces(false));
 assert.equal(result.chartCount,1);
 assert.deepEqual(result.triangleChart,Uint16Array.from([0,0]));
});
test('UV charts keep a real seam separate and bound chart count',()=>{
 const result=charts.classifyRemeshUvCharts(twoFaces(true));
 assert.equal(result.chartCount,2);
 assert.deepEqual(result.triangleChart,Uint16Array.from([0,1]));
 assert.throws(()=>charts.classifyRemeshUvCharts(twoFaces(true),{maxCharts:1}),/UV chart budget/i);
});
test('UV chart classification rejects invalid UV layout, including collapsed faces',()=>{
 const input=twoFaces(false);
 const invalid=input.uv.slice();invalid[3]=Infinity;
 assert.throws(()=>charts.classifyRemeshUvCharts({...input,uv:invalid}),/UV/i);
 assert.throws(()=>charts.classifyRemeshUvCharts({...input,uv:new Float32Array(input.uv.length)}),/collapsed UV/i);
});

test('a mirrored UV face stays separate even when its shared endpoint coordinates match',()=>{
 const input=twoFaces(false);
 input.uv[10]=.5;
 const result=charts.classifyRemeshUvCharts(input);
 assert.equal(result.chartCount,2);
 assert.deepEqual(result.triangleChart,Uint16Array.from([0,1]));
});

test('a seam on the other UV set splits charts without flattening the active texture UVs',()=>{
 const active=twoFaces(false),alternate=twoFaces(true).uv;
 assert.equal(charts.classifyRemeshUvCharts({...active,uvAlt:alternate}).chartCount,2);
 assert.throws(()=>charts.classifyRemeshUvCharts({...active,uvAlt:alternate.slice(2)}),/UV/i);
});

test('a wrapped UV seam within one connected island is flagged separately',async()=>{
 const {CylinderGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const mesh=new CylinderGeometry(1,1,2,8,1,true),p=mesh.attributes.position;
 for(const start of [0,9])p.setXYZ(start+8,p.getX(start),p.getY(start),p.getZ(start));
 const result=charts.classifyRemeshUvCharts({positions:p.array,indices:Uint32Array.from(mesh.index.array),uv:mesh.attributes.uv.array});
 assert.equal(result.chartCount,1);
 assert.equal(result.internalSeams,1);
 assert.deepEqual(result.seamPairs,Uint32Array.of(0,15));
});

test('new quad cages reproject both UV sets without splitting the diagonal of a panel',async()=>{
 const {BoxGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {transferQuadCageUvs}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const cube=new BoxGeometry(2,2,2);
 const uv=cube.attributes.uv.array;
 const uvAlt=Float32Array.from(uv,(v,i)=>i%2?v:(Math.floor(i/8)+.08+.84*v)/6);
 const source={positions:cube.attributes.position.array,indices:Uint32Array.from(cube.index.array),uv,uvAlt};
 const target={
  positions:Float32Array.of(-1,-1,1,1,-1,1,1,1,1,-1,1,1,1,-1,-1,1,1,-1),
  indices:Uint32Array.of(0,1,2,0,2,3,1,4,5,1,5,2)
 };
 const before=target.indices.slice(),out=transferQuadCageUvs(source,target,.05);
 assert.equal(out.positions.length,24,'The two faces get separate render vertices at the shared seam.');
 assert.equal(out.uv.length,16);assert.equal(out.uvAlt.length,16);
 for(let i=0;i<out.indices.length;i+=6){
  assert.equal(out.indices[i],out.indices[i+3]);assert.equal(out.indices[i+2],out.indices[i+4]);
 }
 const chart=q=>new Set(Array.from(out.indices.slice(q,q+6),v=>Math.floor(out.uvAlt[2*v]*6)));
 assert.deepEqual(chart(0),new Set([4]));assert.deepEqual(chart(6),new Set([0]));
 assert.deepEqual(target.indices,before);
 const far={...target,positions:target.positions.map((v,i)=>i%3===1?v+8:v)};
 assert.throws(()=>transferQuadCageUvs(source,far,.05),/too far/i);
});

test('quad texture projection refuses a panel flattened against a UV island border',async()=>{
 const {PlaneGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {transferQuadCageUvs}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const g=new PlaneGeometry(2,2);
 const part={positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array),uv:g.attributes.uv.array};
 const panel={positions:Float32Array.of(1.005,-.4,0,1.05,-.4,0,1.05,.4,0,1.005,.4,0),
  indices:Uint32Array.of(0,1,2,0,2,3)};
 assert.throws(()=>transferQuadCageUvs(part,panel,.08),/collapsed UV/i);
});

test('quad projection samples all RGBA channels from the source surface along with UVs',async()=>{
 const {PlaneGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {transferQuadCageUvs}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const g=new PlaneGeometry(2,2),positions=g.attributes.position.array;
 const color=(x,y)=>[(x+1)*.5,(y+1)*.5,.35,.25+(x+1)*.2];
 const colors=Float32Array.from([0,1,2,3].flatMap(i=>color(positions[3*i],positions[3*i+1])));
 const source={positions,indices:Uint32Array.from(g.index.array),uv:g.attributes.uv.array,colors};
 const target={positions:Float32Array.of(-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0),indices:Uint32Array.of(0,1,2,0,2,3)};
 const out=transferQuadCageUvs(source,target,.05);
 assert.equal(out.colors.length,16);
 for(let i=0;i<4;i++){
  const expected=color(out.positions[3*i],out.positions[3*i+1]);
  assert.ok(expected.every((v,k)=>Math.abs(out.colors[4*i+k]-v)<1e-6));
 }
 assert.throws(()=>transferQuadCageUvs({...source,colors:new Float32Array(3)},target,.05),/color/i);
});

test('continuous UVs still keep faces in distinct material charts',()=>{
 const input=twoFaces(false);
 const result=charts.classifyRemeshUvCharts({...input,materialIds:Uint8Array.of(3,1)});
 assert.equal(result.chartCount,2);
 assert.equal(result.internalSeams,0);
 assert.deepEqual(result.triangleChart,Uint16Array.of(0,1));
 assert.deepEqual(result.chartMaterials,Uint8Array.of(3,1));
});

test('textured quad cages project sculpt masks from the same source chart as UVs',async()=>{
 const {PlaneGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {transferQuadCageUvs}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const geometry=new PlaneGeometry(2,2),positions=geometry.attributes.position.array;
 const source={positions,indices:Uint32Array.from(geometry.index.array),uv:geometry.attributes.uv.array,
  mask:Float32Array.from({length:4},(_,i)=>(positions[3*i]+1)/2)};
 const target={positions:Float32Array.of(-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0),indices:Uint32Array.of(0,1,2,0,2,3)};
 const original=source.mask.slice();
 const out=transferQuadCageUvs(source,target,.05);
 assert.ok(out.mask instanceof Float32Array);
 assert.equal(out.mask.length,out.positions.length/3);
 assert.ok(out.mask.every((v,i)=>Math.abs(v-(out.positions[3*i]+1)/2)<1e-6));
 assert.equal(out.indices[0],out.indices[3]);
 assert.deepEqual(source.mask,original);
 assert.throws(()=>transferQuadCageUvs({...source,mask:Float32Array.of(1,2,0,0)},target,.05),/invalid sculpt mask/i);
});

test('quad face-set projection labels both halves of an intact panel as one sculpt region',async()=>{
 const {BoxGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {transferQuadCageUvs}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const g=new BoxGeometry(2,2,2),faceIds=Uint8Array.from({length:12},(_,i)=>i+1);
 const source={positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array),uv:g.attributes.uv.array,faceIds};
 const target={positions:Float32Array.of(-1,-1,1,1,-1,1,1,1,1,-1,1,1,1,-1,-1,1,1,-1),
  indices:Uint32Array.of(0,1,2,0,2,3,1,4,5,1,5,2)};
 const out=transferQuadCageUvs(source,target,.05);
 assert.ok(out.faceIds instanceof Uint8Array);
 assert.equal(out.faceIds.length,4);
 assert.equal(out.faceIds[0],out.faceIds[1]);
 assert.equal(out.faceIds[2],out.faceIds[3]);
 assert.ok([9,10].includes(out.faceIds[0]));
 assert.ok([1,2].includes(out.faceIds[2]));
 assert.throws(()=>transferQuadCageUvs({...source,faceIds:faceIds.slice(1)},target,.05),/invalid face sets/i);
});

test('a radial UV pole is distinguished from the two values across an ordinary wrapped seam',async()=>{
 const {SphereGeometry,CylinderGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 for(const [mesh,expected] of [[new SphereGeometry(1,12,6),true],[new CylinderGeometry(1,1,2,12,1,true),false]]){
  const {position,uv}=mesh.attributes;
  const p=Float32Array.from(position.array,v=>Math.abs(v)<1e-7?0:v);
  const result=charts.classifyRemeshUvCharts({positions:p,indices:Uint32Array.from(mesh.index.array),uv:uv.array});
  assert.equal(Boolean(result.poleVertices?.length),expected);
 }
});
