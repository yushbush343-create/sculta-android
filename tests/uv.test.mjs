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

import {pack,overlaps,validatePaint} from '../app/src/main/assets/js/uv.mjs';
test('UV interior intersection excludes shared edges and detects stacked or crossing faces',()=>{
 const a=[0,0,1,0,0,1];
 assert.equal(overlaps([...a,1,1,1,0,0,1]),0);
 assert.equal(overlaps([...a,...a]),1);
 assert.equal(overlaps([...a,0,.7,.7,0,1,1]),1);
 assert.equal(overlaps([...a,.1,.1,.2,.1,.1,.2]),1);
});
test('packing preserves relative texel density and leaves a gutter',()=>{
 const uv=pack([0,0,2,0,0,1,0,0,1,0,0,1],[[0],[1]]);
 assert.ok(Math.abs((uv[2]-uv[0])/(uv[8]-uv[6])-2)<1e-5);
 assert.equal(overlaps(uv),0);
 assert.ok(uv.every(v=>v>0&&v<1));
});
test('legacy paint and bounded PBR channels',()=>{
 const base={size:512,layers:[{}],seams:[]};
 validatePaint(base);
 assert.throws(()=>validatePaint({...base,channels:{bad:[{}]}}));
 assert.throws(()=>validatePaint({...base,channels:{aoMap:[]}}));
});
