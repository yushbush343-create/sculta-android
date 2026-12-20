import test from 'node:test';
import assert from 'node:assert/strict';
import { BODY_TYPES, anatomyLandmarks, checkAnatomy, headCount, jointsFromMarks, proportionControls } from '../app/src/main/assets/js/anatomy.mjs';
import { animateCharacter, buildBody, createCharacter, openCharacter, rigCharacter, saveCharacter } from '../app/src/main/assets/js/character-workflow.mjs';

const RANGES = { shoulders: [75, 125], waist: [75, 125], hips: [75, 125], legs: [75, 122], arms: [75, 113], neck: [75, 125], head: [85, 135], hands: [75, 125], feet: [75, 125] };

function meshExtents(positions) {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a++) {
    lo[a] = Math.min(lo[a], positions[i + a]); hi[a] = Math.max(hi[a], positions[i + a]);
  }
  return { lo, hi };
}

function achievedTip(positions, shoulderY, H) {
  let best = 0;
  for (let i = 0; i < positions.length; i += 3)
    if (Math.abs(positions[i + 1] - shoulderY) < 0.03 * H) best = Math.max(best, Math.abs(positions[i]));
  return best;
}

function achievedFoot(positions, H) {
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3)
    if (positions[i + 1] < 0.03 * H) { minZ = Math.min(minZ, positions[i + 2]); maxZ = Math.max(maxZ, positions[i + 2]); }
  return maxZ - minZ;
}

function achievedTorsoHalfWidth(positions, y, H) {
  let halfWidth = 0;
  for (let i = 0; i < positions.length; i += 3)
    if (Math.abs(positions[i + 1] - y) < 1e-6 && Math.abs(positions[i + 2]) < 1e-6 && Math.abs(positions[i]) < .3 * H)
      halfWidth = Math.max(halfWidth, Math.abs(positions[i]));
  return halfWidth;
}

function achievedHeadHeight(body) {
  const { firstVertex, vertexCount } = body.head;
  let low = Infinity, high = -Infinity;
  for (let v = firstVertex; v < firstVertex + vertexCount; v++) {
    const y = body.positions[v * 3 + 1];
    low = Math.min(low, y); high = Math.max(high, y);
  }
  return high - low;
}

function assertBodyWidths(marks, positions, label) {
  const targets = [
    ['crotch.L', 1.15 * marks['hip.L'][0]],
    ['waist.L', 1.10 * marks['waist.L'][0]],
    ['chest.L', 1.20 * marks['chest.L'][0]],
    ['shoulder.L', .85 * marks['shoulder.L'][0]],
  ];
  for (const [mark, requested] of targets) {
    const achieved = achievedTorsoHalfWidth(positions, marks[mark][1], marks.height);
    assert.ok(Math.abs(achieved - requested) < .002, `${label} ${mark} half-width: req ${requested}, got ${achieved}`);
  }
}

test('stature, head ratio, hand tip and foot length match requested landmarks on every preset', () => {
  for (const type of Object.keys(BODY_TYPES)) {
    const marks = anatomyLandmarks(proportionControls(type), 1.75);
    const c = createCharacter({ bodyType: type, heightMeters: 1.75, hair: { strands: 2 } });
    const body = buildBody(marks), { lo, hi } = meshExtents(c.meshes[0].positions);
    assert.ok(Math.abs((hi[1] - lo[1]) - marks.height) < 0.002, `${type} stature`);
    assert.ok(Math.abs(hi[1] - marks.crown[1]) < 0.002, `${type} crown`);
    const headHeight = achievedHeadHeight(body), expectedHeadHeight = marks.crown[1] - marks.chin[1];
    assert.ok(Math.abs(headHeight - expectedHeadHeight) < 0.002, `${type} head height`);
    assert.ok(Math.abs(marks.height / headHeight - headCount(marks)) < .02, `${type} head ratio`);
    assertBodyWidths(marks, body.positions, type);
    const reqTip = marks['shoulder.L'][0] + (marks['shoulder.L'][1] - marks['wrist.L'][1]) + (marks['wrist.L'][1] - marks['fingertip.L'][1]);
    assert.ok(Math.abs(achievedTip(c.meshes[0].positions, marks['shoulder.L'][1], marks.height) - reqTip) < 0.003, `${type} hand tip`);
    assert.ok(Math.abs(achievedFoot(c.meshes[0].positions, marks.height) - marks['toe.L'][2]) < 0.003, `${type} foot`);
    assert.deepEqual(checkAnatomy(marks), [], type);
    assert.deepEqual(c.anatomyIssues, [], type);
  }
});

test('requested versus achieved holds at control extremes', () => {
  for (const [key, [lo, hi]] of Object.entries(RANGES)) {
    for (const v of [lo, hi]) {
      const marks = anatomyLandmarks(proportionControls('average', { [key]: v }), 1.75);
      assert.deepEqual(checkAnatomy(marks), [], `${key}=${v}`);
      const c = createCharacter({ bodyType: 'average', heightMeters: 1.75, proportions: { [key]: v }, hair: { strands: 2 } });
      const body = buildBody(marks), { lo: mlo, hi: mhi } = meshExtents(c.meshes[0].positions);
      assert.ok(Math.abs((mhi[1] - mlo[1]) - marks.height) < 0.002, `${key}=${v} stature`);
      const headHeight = achievedHeadHeight(body);
      assert.ok(Math.abs(headHeight - (marks.crown[1] - marks.chin[1])) < 0.002, `${key}=${v} head height`);
      assertBodyWidths(marks, body.positions, `${key}=${v}`);
      const reqTip = marks['shoulder.L'][0] + (marks['shoulder.L'][1] - marks['wrist.L'][1]) + (marks['wrist.L'][1] - marks['fingertip.L'][1]);
      assert.ok(Math.abs(achievedTip(c.meshes[0].positions, marks['shoulder.L'][1], marks.height) - reqTip) < 0.003, `${key}=${v} tip`);
      assert.ok(Math.abs(achievedFoot(c.meshes[0].positions, marks.height) - marks['toe.L'][2]) < 0.003, `${key}=${v} foot`);
    }
  }
});

test('hands and feet controls move the mesh independently of arms and legs', () => {
  const base = createCharacter({ bodyType: 'average', heightMeters: 1.75, hair: { strands: 2 } });
  const smallHands = createCharacter({ bodyType: 'average', heightMeters: 1.75, proportions: { hands: 75 }, hair: { strands: 2 } });
  const largeHands = createCharacter({ bodyType: 'average', heightMeters: 1.75, proportions: { hands: 125 }, hair: { strands: 2 } });
  const baseTip = achievedTip(base.meshes[0].positions, base.marks['shoulder.L'][1], base.marks.height);
  const smallTip = achievedTip(smallHands.meshes[0].positions, smallHands.marks['shoulder.L'][1], smallHands.marks.height);
  const largeTip = achievedTip(largeHands.meshes[0].positions, largeHands.marks['shoulder.L'][1], largeHands.marks.height);
  assert.ok(smallTip < baseTip && baseTip < largeTip, 'hand tip grows with hands%');
  assert.ok(Math.abs(smallTip - (baseTip - 0.25 * 0.10 * 1.75)) < 0.003, 'hands=75 shortens by a quarter hand');
  const smallFeet = createCharacter({ bodyType: 'average', heightMeters: 1.75, proportions: { feet: 75 }, hair: { strands: 2 } });
  const largeFeet = createCharacter({ bodyType: 'average', heightMeters: 1.75, proportions: { feet: 125 }, hair: { strands: 2 } });
  const baseFoot = achievedFoot(base.meshes[0].positions, base.marks.height);
  assert.ok(achievedFoot(smallFeet.meshes[0].positions, smallFeet.marks.height) < baseFoot, 'feet=75 shortens');
  assert.ok(achievedFoot(largeFeet.meshes[0].positions, largeFeet.marks.height) > baseFoot, 'feet=125 lengthens');
  const baseRig = rigCharacter(base), smallHandRig = rigCharacter(smallHands), largeHandRig = rigCharacter(largeHands);
  for (const name of ['hand.L', 'elbow.L']) {
    assert.ok(Math.abs(smallHandRig.joints[name][0] - baseRig.joints[name][0]) < .001, `${name} stays at the wrist/arm landmark when hands=75`);
    assert.ok(Math.abs(largeHandRig.joints[name][0] - baseRig.joints[name][0]) < .001, `${name} stays at the wrist/arm landmark when hands=125`);
  }
  const baseFootRig = rigCharacter(base), smallFootRig = rigCharacter(smallFeet), largeFootRig = rigCharacter(largeFeet);
  for (const name of ['foot.L', 'foot.R']) {
    assert.deepEqual(smallFootRig.joints[name], baseFootRig.joints[name], `${name} ankle is independent of foot length`);
    assert.deepEqual(largeFootRig.joints[name], baseFootRig.joints[name], `${name} ankle is independent of foot length`);
  }
  // Arm and leg controls do not change hand/foot length beyond their own effect.
  const longArms = createCharacter({ bodyType: 'average', heightMeters: 1.75, proportions: { arms: 113 }, hair: { strands: 2 } });
  assert.ok(Math.abs(achievedFoot(longArms.meshes[0].positions, longArms.marks.height) - baseFoot) < 0.003, 'arms do not change feet');
});

test('rig joints track leg and neck controls through the anatomy landmarks', () => {
  const short = rigCharacter(createCharacter({ bodyType: 'average', heightMeters: 1.75, proportions: { legs: 75 }, hair: { strands: 2 } }));
  const tall = rigCharacter(createCharacter({ bodyType: 'average', heightMeters: 1.75, proportions: { legs: 122 }, hair: { strands: 2 } }));
  assert.ok(tall.joints['hip.L'][1] > short.joints['hip.L'][1] + 0.05, 'hip joint rises with legs%');
  assert.ok(tall.joints['knee.L'][1] > short.joints['knee.L'][1], 'knee joint rises with legs%');
  for (const c of [short, tall]) {
    assert.ok(Math.abs(c.joints['hip.L'][1] - c.marks['crotch.L'][1]) < 1e-6, 'hip joint matches crotch landmark');
    assert.ok(Math.abs(c.joints['knee.L'][1] - c.marks['knee.L'][1]) < 1e-6, 'knee joint matches knee landmark');
    assert.ok(Math.abs(c.joints['shoulder.L'][0] - c.marks['shoulder.L'][0]) < 1e-6, 'shoulder joint matches shoulder width landmark');
    assert.ok(Math.abs((c.joints['hand.L'][0] - c.joints['shoulder.L'][0]) - (c.marks['shoulder.L'][1] - c.marks['wrist.L'][1])) < .003, 'arm span matches requested length');
  }
  const shortNeck = jointsFromMarks(anatomyLandmarks(proportionControls('average', { neck: 75 }), 1.75));
  const longNeck = jointsFromMarks(anatomyLandmarks(proportionControls('average', { neck: 125 }), 1.75));
  assert.ok(longNeck.neck[1] > shortNeck.neck[1], 'neck joint rises with neck%');
  assert.ok(longNeck.head[1] > shortNeck.head[1], 'head joint follows neck%');
  const smallHead = rigCharacter(createCharacter({ bodyType: 'average', proportions: { head: 85 }, facialDetails: false, hair: { strands: 2 } }));
  const largeHead = rigCharacter(createCharacter({ bodyType: 'average', proportions: { head: 135 }, facialDetails: false, hair: { strands: 2 } }));
  assert.ok(largeHead.joints.head[1] < smallHead.joints.head[1], 'head joint lowers as head ratio increases');
  assert.ok(Math.abs(largeHead.joints.head[1] - (largeHead.marks.chin[1] + .12 * (largeHead.marks.crown[1] - largeHead.marks.chin[1]))) < 1e-6);
  // Explicit joints still win over landmark joints.
  const custom = rigCharacter(createCharacter({ bodyType: 'average', hair: { strands: 2 } }), { joints: jointsFromMarks(anatomyLandmarks(proportionControls('average'), 1.75)) });
  assert.equal(custom.rig.bones.length, 17);
});

test('head count follows the head control without changing stature', () => {
  const small = anatomyLandmarks(proportionControls('average', { head: 85 }), 1.8);
  const large = anatomyLandmarks(proportionControls('average', { head: 135 }), 1.8);
  assert.equal(small.height, 1.8); assert.equal(large.height, 1.8);
  assert.ok(headCount(large) < headCount(small));
  assert.deepEqual(checkAnatomy(small), []); assert.deepEqual(checkAnatomy(large), []);
});

test('legacy recipes default the newly added hand and foot controls to neutral', () => {
  const legacy = createCharacter({ bodyType: 'child', proportions: { arms: 82, legs: 82 }, hair: { strands: 1 } });
  const controls = proportionControls(legacy.spec.bodyType, legacy.spec.proportions);
  assert.equal(controls.hands, 100);
  assert.equal(controls.feet, 100);
  assert.deepEqual(legacy.anatomyIssues, []);
  const legacyMarks = anatomyLandmarks(proportionControls('average'), 1.75);
  delete legacyMarks['fingertip.L']; delete legacyMarks['fingertip.R'];
  delete legacyMarks['toe.L']; delete legacyMarks['toe.R'];
  assert.deepEqual(checkAnatomy(legacyMarks), [], 'pre-Phase-4 marks still pass anatomy validation');
});

test('stature endpoints scale the generated mesh and landmark-driven rig', () => {
  for (const heightMeters of [.51, 2.59]) {
    const c = rigCharacter(createCharacter({ heightMeters, facialDetails: false, hair: { strands: 1 } }));
    const { lo, hi } = meshExtents(c.meshes[0].positions);
    assert.ok(Math.abs((hi[1] - lo[1]) - heightMeters) < .002, `${heightMeters} m mesh stature`);
    assert.ok(Math.abs(c.joints['hip.L'][1] - c.marks['crotch.L'][1]) < 1e-6, `${heightMeters} m hip landmark`);
    assert.ok(Math.abs(c.joints['knee.L'][1] - c.marks['knee.L'][1]) < 1e-6, `${heightMeters} m knee landmark`);
  }
});

test('hand and foot settings survive editor history and saved-project round trips', async () => {
  const options = { bodyType: 'average', heightMeters: 1.75, proportions: { height: 100, hands: 75, feet: 125 }, hair: { strands: 2 } };
  const character = animateCharacter(rigCharacter(createCharacter(options)));
  const { recipe, recipeHistory } = await import('../app/src/main/assets/js/character-recipe.mjs');
  const initial = recipe(character.spec, 'wave'), history = recipeHistory(initial);
  history.push(recipe({ ...initial.spec, proportions: { ...initial.spec.proportions, hands: 125, feet: 75 } }, 'wave'));
  const undone = history.undo();
  assert.equal(undone.spec.proportions.hands, 75);
  assert.equal(undone.spec.proportions.feet, 125);
  const redone = history.redo();
  assert.equal(redone.spec.proportions.hands, 125);
  assert.equal(redone.spec.proportions.feet, 75);
  const originalPositions = [...character.meshes[0].positions];
  const reopened = openCharacter(saveCharacter(character));
  assert.equal(reopened.spec.proportions.hands, 75);
  assert.equal(reopened.spec.proportions.feet, 125);
  assert.deepEqual([...reopened.meshes[0].positions], originalPositions);
  assert.deepEqual(reopened.joints, character.joints);
});
