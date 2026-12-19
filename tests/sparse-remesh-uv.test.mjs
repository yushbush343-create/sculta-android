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
});
