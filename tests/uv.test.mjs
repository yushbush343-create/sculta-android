import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {unwrap,transform,edgeId} from '../app/src/main/assets/js/uv.mjs';
test('box unwrap packs six charts with padding',()=>{
 const {charts,uv}=unwrap(new BoxGeometry());
 assert.equal(charts.length,6);
 assert.ok(uv.every(v=>v>0&&v<1));
});
test('manual seam splits a planar chart',()=>{
 const g=new PlaneGeometry();
 assert.equal(unwrap(g).charts.length,1);
 const {charts,uv}=unwrap(g,[edgeId(g,0,1)]);
 assert.equal(charts.length,2);
 const rotated=transform(uv,charts[0],'rotate');
 assert.notDeepEqual(rotated,uv);
 assert.deepEqual(rotated.slice(6),uv.slice(6));
 assert.throws(()=>transform(uv,charts[0],'left',2));
});
