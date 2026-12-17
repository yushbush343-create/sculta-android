import test from 'node:test';
import assert from 'node:assert/strict';
import { bakeAnimationKeys, animationDuration, animationTimelineEnd, createAnimationTrack, sampleAnimationTrack, upsertKeyframe } from '../app/src/main/assets/js/animation-core.mjs';

const pose = (x, y = 0, z = 0) => ({
  position: [x, y, z], quaternion: [0, 0, 0, 1], scale: [1, 1, 1]
});

test('creates a normalized animation track sorted by keyframe time', () => {
  const track = createAnimationTrack('mesh-1', [
    { time: 2, transform: pose(2) },
    { time: 0, transform: pose(0) }
  ]);
  assert.deepEqual(track.keyframes.map((key) => key.time), [0, 2]);
});

test('upserts a keyframe at the same time instead of creating a duplicate', () => {
  const track = createAnimationTrack('mesh-1', [{ time: 0, transform: pose(0) }]);
  const updated = upsertKeyframe(track, { time: 0, transform: pose(4) });
  assert.equal(updated.keyframes.length, 1);
  assert.deepEqual(updated.keyframes[0].transform.position, [4, 0, 0]);
});

test('linearly interpolates position and scale between keyframes', () => {
  const track = createAnimationTrack('mesh-1', [
    { time: 0, transform: pose(0) },
    { time: 2, transform: { ...pose(10), scale: [3, 3, 3] } }
  ]);
  assert.deepEqual(sampleAnimationTrack(track, 1), {
    position: [5, 0, 0], quaternion: [0, 0, 0, 1], scale: [2, 2, 2]
  });
});

test('clamps sampling before the first and after the last keyframe', () => {
  const track = createAnimationTrack('mesh-1', [
    { time: 1, transform: pose(3) },
    { time: 3, transform: pose(9) }
  ]);
  assert.deepEqual(sampleAnimationTrack(track, 0).position, [3, 0, 0]);
  assert.deepEqual(sampleAnimationTrack(track, 4).position, [9, 0, 0]);
});

test('uses shortest-path quaternion interpolation and normalizes keyframes', () => {
  const track = createAnimationTrack('mesh-1', [
    { time: 0, transform: { ...pose(0), quaternion: [0, 0, 0, 2] } },
    { time: 1, transform: { ...pose(0), quaternion: [0, 0, 1, 0] } }
  ]);
  const mid = sampleAnimationTrack(track, 0.5);
  assert.ok(Math.abs(Math.hypot(...mid.quaternion) - 1) < 1e-8);
  assert.ok(mid.quaternion[2] > 0);
});

test('reports the longest track duration', () => {
  const tracks = [
    createAnimationTrack('a', [{ time: 1, transform: pose(0) }]),
    createAnimationTrack('b', [{ time: 4, transform: pose(0) }])
  ];
  assert.equal(animationDuration(tracks), 4);
});

test('rejects invalid target IDs, duplicate times, non-finite values, and zero quaternions', () => {
  assert.throws(() => createAnimationTrack('', []), /target/i);
  assert.throws(() => createAnimationTrack('a', [
    { time: 1, transform: pose(0) }, { time: 1, transform: pose(1) }
  ]), /duplicate/i);
  assert.throws(() => createAnimationTrack('a', [{ time: NaN, transform: pose(0) }]), /finite/i);
  assert.throws(() => createAnimationTrack('a', [{ time: 0, transform: { ...pose(0), quaternion: [0, 0, 0, 0] } }]), /zero/i);
});

test('keeps the playhead movable when only the first keyframe exists', () => {
  const tracks = [createAnimationTrack('mesh-1', [{ time: 0, transform: pose(0) }])];
  assert.equal(animationTimelineEnd(animationDuration(tracks)), 30);
});

test('keeps the 30-second minimum when an animation is shorter than the timeline', () => {
  assert.equal(animationTimelineEnd(12), 30);
});


test('keeps a 30-second minimum while allowing longer animations', () => {
  assert.equal(animationTimelineEnd(30), 30);
  assert.equal(animationTimelineEnd(42), 42);
});

test('native easing survives key replacement and produces the same baked curve',()=>{
  let track=createAnimationTrack('body',[
    {time:0,transform:{position:[0,0,0]},ease:[.75,0,.85,1]},
    {time:1,transform:{position:[10,0,0]}}
  ]);
  track=upsertKeyframe(track,{time:0,transform:{position:[0,0,0]}});
  assert.deepEqual(track.keyframes[0].ease,[.75,0,.85,1]);
  assert.ok(sampleAnimationTrack(track,.5).position[0]<3);
  const baked=bakeAnimationKeys(track);
  assert.equal(baked.length,31);
  assert.deepEqual(baked.find(k=>k.time===.5).transform,sampleAnimationTrack(track,.5));
  assert.throws(()=>createAnimationTrack('body',[{time:0,transform:{},ease:[NaN,0,1,1]}]),/Bézier/);
});

test('native export collapses indistinguishable Float32 times without changing project keys',()=>{
  for(const mode of ['step','linear','bezier']){
    const track=createAnimationTrack('body',[
      {time:0,transform:pose(0),...(mode==='bezier'?{ease:[.75,0,.85,1]}:{})},
      {time:.5,transform:pose(1)},
      {time:.5+1e-9,transform:pose(2)},
      {time:1,transform:pose(3)}
    ],mode==='step');
    const baked=bakeAnimationKeys(track),times=Float32Array.from(baked,k=>k.time);
    assert.ok(times.every((t,i)=>i===0||t>times[i-1]),mode);
    assert.equal(baked.filter(k=>Math.fround(k.time)===.5)[0].transform.position[0],2,mode);
    assert.equal(track.keyframes.length,4);
    assert.equal(track.keyframes[1].time,.5);
  }
});
