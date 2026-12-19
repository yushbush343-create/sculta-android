import test from 'node:test';
import assert from 'node:assert/strict';
import { BODY_TYPES, anatomyLandmarks, checkAnatomy, headCount, proportionControls, retargetBody } from '../app/src/main/assets/js/anatomy.mjs';

test('every body type produces mirrored landmarks that pass the anatomy check', () => {
  for (const type of Object.keys(BODY_TYPES)) {
    const marks = anatomyLandmarks(proportionControls(type));
    assert.deepEqual(checkAnatomy(marks), [], type);
  }
});

test('the average adult is eight heads tall', () => {
  assert.ok(Math.abs(headCount(anatomyLandmarks(proportionControls('average'))) - 8) < .2);
});

test('body types change distribution, not only size', () => {
  const avg = anatomyLandmarks(proportionControls('average'));
  const heavy = anatomyLandmarks(proportionControls('heavy'));
  const athletic = anatomyLandmarks(proportionControls('athletic'));
  assert.ok(heavy['waist.L'][0] / heavy.height > avg['waist.L'][0] / avg.height);
  assert.ok(athletic['shoulder.L'][0] / athletic['waist.L'][0] > avg['shoulder.L'][0] / avg['waist.L'][0]);
});

test('longer legs raise the crotch and keep the figure valid', () => {
  const normal = anatomyLandmarks(proportionControls('average'));
  const long = anatomyLandmarks(proportionControls('average', { legs: 120 }));
  assert.ok(long['crotch.L'][1] / long.height > normal['crotch.L'][1] / normal.height);
  assert.deepEqual(checkAnatomy(long), []);
});

test('rejects unknown types and out-of-range controls', () => {
  assert.throws(() => proportionControls('giant'), /Unknown body type/);
  assert.throws(() => proportionControls('average', { legs: 10 }), RangeError);
});

test('the check reports a broken pose rather than throwing', () => {
  const marks = anatomyLandmarks(proportionControls('average'));
  marks['knee.L'] = [marks['knee.L'][0], marks['hip.L'][1] + .1, 0];
  assert.ok(checkAnatomy(marks).length > 0);
});

test('retargeting moves landmark heights onto the target and preserves symmetry', () => {
  const from = anatomyLandmarks(proportionControls('average'));
  const to = anatomyLandmarks(proportionControls('average', { legs: 115, shoulders: 118 }));
  const pts = [];
  for (const n of ['ankle', 'knee', 'hip', 'waist', 'chest', 'shoulder']) pts.push(...from[n + '.L'], ...from[n + '.R']);
  const moved = retargetBody(Float32Array.from(pts), from, to);
  const names = ['ankle', 'knee', 'hip', 'waist', 'chest', 'shoulder'];
  names.forEach((n, i) => {
    assert.ok(Math.abs(moved[i * 6 + 1] - to[n + '.L'][1]) < 1e-4, n);
    assert.ok(Math.abs(moved[i * 6] + moved[i * 6 + 3]) < 1e-5, n + ' symmetry');
  });
  assert.ok(Math.abs(moved[5 * 6] - to['shoulder.L'][0]) < 1e-4);
});

test('retargeting to the same landmarks is the identity', () => {
  const marks = anatomyLandmarks(proportionControls('athletic'));
  const src = Float32Array.from([...marks['knee.L'], ...marks['chest.R'], 0, marks.crown[1], 0]);
  const out = retargetBody(src, marks, marks);
  src.forEach((v, i) => assert.ok(Math.abs(v - out[i]) < 1e-5));
});

test('neck control lengthens the neck without changing total height', () => {
  const normal = anatomyLandmarks(proportionControls('average'));
  const long = anatomyLandmarks(proportionControls('average', { neck: 125 }));
  assert.equal(long.crown[1], normal.crown[1]);
  assert.equal(long['shoulder.L'][1], normal['shoulder.L'][1]);
  assert.ok(long.chin[1] > normal.chin[1]);
  assert.deepEqual(checkAnatomy(long), []);
});

test('front guide uses the same height and proportions as the character generator',async()=>{
  const {anatomyGuide}=await import('../app/src/main/assets/js/anatomy.mjs');
  const {createCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
  const options={bodyType:'athletic',heightMeters:1.8,proportions:{height:100,legs:120,shoulders:120},hair:{strands:2}};
  const guide=anatomyGuide(options.bodyType,options.heightMeters,options.proportions), model=createCharacter(options);
  const row=(id)=>guide.rows.find(r=>r.id===id);
  assert.equal(guide.height,1.8);
  assert.equal(row('ground').y,0);assert.equal(row('crown').y,1.8);
  assert.equal(row('knee').y,model.marks['knee.L'][1]);
  assert.equal(row('shoulder').width,model.marks['shoulder.L'][0]*2);
  assert.equal(guide.heads,headCount(model.marks));
  assert.deepEqual(guide.issues,model.anatomyIssues);
  assert.ok(guide.rows.every((value,i)=>i===0||guide.rows[i-1].y>value.y));
  assert.throws(()=>anatomyGuide('athletic',2.6,{}),/height/i);
  assert.throws(()=>anatomyGuide('average','1.75',{}),/height/i);
});

test('head proportion changes the head without shrinking the body or collapsing neck clearance',()=>{
 const small=anatomyLandmarks(proportionControls('average',{head:85}),1.8);
 const large=anatomyLandmarks(proportionControls('average',{head:135}),1.8);
 assert.equal(small.height,1.8);assert.equal(large.height,1.8);
 assert.deepEqual(small['shoulder.L'],large['shoulder.L']);
 assert.ok(headCount(large)<headCount(small));
 assert.ok(large.chin[1]-large['shoulder.L'][1]>=1.8*.027);
 assert.deepEqual(checkAnatomy(small),[]);
 assert.deepEqual(checkAnatomy(large),[]);
 const child=anatomyLandmarks(proportionControls('child'));
 assert.ok(headCount(child)<6.5,'Child preset should have a larger head relative to height');
 assert.deepEqual(checkAnatomy(child),[]);
});
