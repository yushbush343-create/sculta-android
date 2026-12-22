import test from 'node:test';
import assert from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute,Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {brushStamp,visibleProjection} from '../app/src/main/assets/js/texture-brush.mjs';

test('only pens provide scaled input, zero or missing pressure stays usable, eraser buttons override paint',()=>{
  const settings={radius:20,flow:80,pressure:true,erase:false};
  assert.deepEqual(brushStamp(settings,{pointerType:'touch',pressure:.1}),{radius:20,opacity:.8,erase:false});
  for(const pressure of [0,undefined,NaN,.25,1]){
    const b=brushStamp(settings,{pointerType:'pen',pressure,buttons:32});
    assert(b.erase);
    assert.equal(b.radius,pressure===.25?8.75:20);
    assert.equal(b.opacity,pressure===.25?.2:.8);
  }
});
test('depth check excludes hidden front-facing surfaces as well as backfaces',()=>{
  const g=new BufferGeometry();
  const vertices=[];
  for(const z of [0,-.012])vertices.push(-1,-1,z,1,-1,z,0,1,z);
  g.setAttribute('position',new Float32BufferAttribute(vertices,3));
  g.setIndex([0,1,2,3,4,5]);
  const seen=visibleProjection(g,new Vector3(0,0,4));
  assert(seen(new Vector3(0,0,0),new Vector3(0,0,1)));
  assert(!seen(new Vector3(0,0,-.012),new Vector3(0,0,1)));
  assert(!seen(new Vector3(),new Vector3(0,0,-1)));
});
