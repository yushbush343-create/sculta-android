import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { cleanMotion } from '../app/src/main/assets/js/motion-cleanup.mjs';

const position = (xs, name = 'Hip.position') => new T.VectorKeyframeTrack(name,
  xs.map((_, i) => i / (xs.length - 1)), xs.flatMap((x, i) => [x, i, 0-i]));
const clip = (...tracks) => new T.AnimationClip('Walk', 1, tracks);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-6, a+' vs '+b);

test('linear translation, scale and antipodal rotations match analytic samples', () => {
  const q = new T.QuaternionKeyframeTrack('Hip.quaternion',[0,1],[0,0,0,1,0,-1,0,0]);
  const src = clip(position([0,4]),position([1,3],'Hip.scale'),q);
  const before = JSON.stringify(src);
  const result = cleanMotion(src,{fps:4});
  const [p,s,r] = result.tracks;
  for(let i=0;i<=4;i++){
    near(p.values[i*3],i);
    near(s.values[i*3],1+i/2);
    near(Math.abs(r.values[i*4+1]),Math.sin(i*Math.PI/8));
    near(r.values[i*4+3],Math.cos(i*Math.PI/8));
  }
  assert.equal(JSON.stringify(src),before);
  assert.notEqual(result,src);
  assert.notEqual(p.values,src.tracks[0].values);
});

test('isolated outlier correction reduces maximum error from 98 to zero without flattening ramps',()=>{
  const src=clip(position([0,1,100,3,4]));
  const [p]=cleanMotion(src,{fps:4,spike:5}).tracks;
  assert.deepEqual([...p.values], [...position([0,1,2,3,4]).values]);
  assert.equal(src.tracks[0].values[6],100);
});

test('smoothing halves a pulse and preserves endpoints',()=>{
  const [p]=cleanMotion(clip(position([0,2,0])),{fps:2,smooth:1}).tracks;
  assert.deepEqual([...p.values],[0,0,0,1,1,-1,0,2,-2]);
});

test('in-place keeps root height and initial offset, leaving children untouched',()=>{
  const src=clip(position([5,7]),position([1,3],'Toe.position'));
  const [root,toe]=cleanMotion(src,{fps:2,inPlace:true,root:'Hip'}).tracks;
  assert.deepEqual([...root.values],[5,0,0,5,.5,0,5,1,0]);
  assert.equal(toe.values[6],3);
});

test('reject incompatible tracks, bad options, missing roots and invalid keys',()=>{
  const src=clip(position([0,1]));
  for(const opts of [{fps:0},{fps:Infinity},{smooth:2},{spike:-1},{inPlace:true,root:'Toe'}])
    assert.throws(()=>cleanMotion(src,opts));
  assert.throws(()=>cleanMotion(clip(position([0,1],'Hip.weights'))));
  assert.throws(()=>cleanMotion(clip(position([0,1]).setInterpolation(T.InterpolateDiscrete))));
  src.tracks[0].times[1]=0;
  assert.throws(()=>cleanMotion(src));
});

test('opposite quaternion signs align and fractional endpoints occur only once',()=>{
  const q = new T.QuaternionKeyframeTrack('Hip.quaternion',[0,.1],[0,0,0,1,0,0,0,-1]);
  const [r] = cleanMotion(new T.AnimationClip('Turn',-1,[q]),{smooth:1}).tracks;
  assert.equal(r.times.length,4);
  assert.equal(r.times[3],q.times[1]);
  for(let i=3;i<r.values.length;i+=4) near(r.values[i],1);
  assert.equal(q.values[7],-1);
});

test('short clips distribute samples uniformly without truncating the final interval',()=>{
 const track=new T.VectorKeyframeTrack('Root.position',[0,.0625,.125],[0,0,0,1,0,0,1,1,0]);
 const out=cleanMotion(new T.AnimationClip('Hinge',.125,[track]));
 assert.deepEqual([...out.tracks[0].times],[0,.03125,.0625,.09375,.125]);
});
