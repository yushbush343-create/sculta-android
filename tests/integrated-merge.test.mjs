import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as N from '../app/src/main/assets/js/nla-core.mjs';

test('MainActivity keeps one of each lifecycle override and distinct request codes',()=>{
  const java=readFileSync(new URL('../app/src/main/java/dev/sculta/mobile/MainActivity.java',import.meta.url),'utf8');
  const hooks=[...java.matchAll(/void (on\w+)\(/g)].map(m=>m[1]).filter(name=>/^on(Create|Resume|Pause|Destroy|ActivityResult)$/.test(name));
  assert.deepEqual(hooks,[...new Set(hooks)]);
  const codes=[...java.matchAll(/int REQUEST_\w+ = (\d+)/g)].map(m=>m[1]);
  assert.ok(codes.length>9);
  assert.equal(new Set(codes).size,codes.length);
});

test('baking a rotation past the quaternion sign flip keeps neighbouring keys in one hemisphere',()=>{
  const at=d=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),T.MathUtils.degToRad(d)).toArray();
  const jump=new T.QuaternionKeyframeTrack('leg.quaternion',[0,1],[...at(0),...at(200)],T.InterpolateDiscrete);
  const doc=N.addStrip(N.addTrack(N.emptyNla()),'t1',{clip:{index:0,name:'turn'},out:1});
  const {values}=N.compileNla(T,doc,[new T.AnimationClip('turn',1,[jump])]).bake('out').tracks[0];
  for(let i=4;i<values.length;i+=4)
    assert.ok(values[i]*values[i-4]+values[i+1]*values[i-3]+values[i+2]*values[i-2]+values[i+3]*values[i-1]>=0);
});
