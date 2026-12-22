import './human-base.mjs';
import { bindSkeleton, moveJoint, startRigSession } from '../app/src/main/assets/js/autorig.mjs';
import { sampleEditable } from '../app/src/main/assets/js/animation-editor.mjs';
import { sampleAnimationTrack } from '../app/src/main/assets/js/animation-core.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { animateCharacter, createCharacter, exportCharacterFbx, openCharacter, poseAt, rigCharacter, saveCharacter } from '../app/src/main/assets/js/character-workflow.mjs';
import { unpackProject } from '../app/src/main/assets/js/project-core.mjs';

const spec = { name: 'Mira', bodyType: 'athletic', face: { eyeSize: .4, noseWidth: -.3, lipFullness: .5 }, skinTone: 'tan' };
const made = () => animateCharacter(rigCharacter(createCharacter(spec)));
const width = (c) => { const p = c.meshes[0].positions; let lo = Infinity, hi = -Infinity; for (let i = 0; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); } return hi - lo; };

test('a character has a valid body and hair mesh in human proportions', () => {
  const c = createCharacter(spec);
  assert.deepEqual(c.meshes.map((m) => m.name), ['Body', 'Hair', 'Eyes', 'Teeth', 'Lashes']);
  for (const m of c.meshes) {
    assert.ok(m.positions.every(Number.isFinite));
    assert.ok(Math.max(...m.indices) < m.positions.length / 3);
    assert.equal(m.indices.length % 3, 0);
  }
  let top = -Infinity, bottom = Infinity;
  for (let i = 1; i < c.meshes[0].positions.length; i += 3) {
    top = Math.max(top, c.meshes[0].positions[i]); bottom = Math.min(bottom, c.meshes[0].positions[i]);
  }
  assert.ok(Math.abs(bottom) < 1e-6, 'heels rest on the floor');
  assert.ok(Math.abs(top - 1.75 * c.marks.crown[1] / c.marks.height) < .05, 'the figure stands as tall as asked');
});

test('body type, face settings and skin tone change the result', () => {
  assert.ok(width(createCharacter({ bodyType: 'slim' })) !== width(createCharacter({ bodyType: 'heavy' })));
  const plain = createCharacter({}), styled = createCharacter({ face: { eyeSize: 1, noseLength: 1 } });
  assert.ok(plain.meshes[0].positions.some((v, i) => v !== styled.meshes[0].positions[i]));
  assert.notDeepEqual(createCharacter({ skinTone: 'fair' }).meshes[0].material.color, createCharacter({ skinTone: 'deep' }).meshes[0].material.color);
});

test('face features keep the head symmetric', () => {
  const p = createCharacter(spec).meshes[0].positions;
  let sum = 0; for (let i = 0; i < p.length; i += 3) sum += p[i];
  assert.ok(Math.abs(sum / (p.length / 3)) < 1e-3, `mean x is ${sum / (p.length / 3)}`);
});

test('bad specs are refused with a clear reason', () => {
  assert.throws(() => createCharacter({ name: ' ' }), TypeError);
  assert.throws(() => createCharacter({ heightMeters: 5 }), RangeError);
  assert.throws(() => createCharacter({ bodyType: 'giant' }), /Unknown body type/);
  assert.throws(() => createCharacter({ face: { eyeSize: 9 } }), RangeError);
});

test('rigging finds a valid humanoid skeleton and normalized skin weights', () => {
  const c = rigCharacter(createCharacter(spec));
  assert.equal(c.rig.bones.length, 17);
  assert.equal(c.influences.length, c.meshes[0].positions.length / 3);
  for (const inf of c.influences) assert.ok(Math.abs(inf.weights.reduce((a, b) => a + b, 0) - 1) < 1e-5);
  const ids = c.rig.bones.map((b) => b.id);
  const dominant = (v) => ids[c.influences[v].boneIndices[c.influences[v].weights.indexOf(Math.max(...c.influences[v].weights))]];
  const p = c.meshes[0].positions;
  let hand = 0; for (let v = 0; v < p.length / 3; v++) if (p[v * 3] > p[hand * 3]) hand = v;
  assert.ok(['hand.L', 'elbow.L'].includes(dominant(hand)), `fingertip vertex is driven by ${dominant(hand)}`);
});

test('animating needs a rig, and the wave raises the arm', () => {
  assert.throws(() => animateCharacter(createCharacter(spec)), /Rig the character/);
  const c = made();
  const at = (t) => poseAt(c, t).find((p) => p.boneId === 'shoulder.L').transform.quaternion;
  assert.deepEqual(at(0).map((v) => Math.round(v * 1e6) / 1e6), [0, 0, 0, 1]);
  assert.ok(Math.abs(at(1)[2]) > .4, 'arm is raised at the midpoint');
  assert.throws(() => animateCharacter(rigCharacter(createCharacter(spec)), { duration: 0 }), RangeError);
});

test('saving and reopening restores the same character, weights and animation', () => {
  const c = made(), file = saveCharacter(c), back = openCharacter(file);
  assert.equal(new DataView(file.buffer).getUint32(0, true), 0x35504353, 'a real Sculta project package');
  assert.deepEqual([...back.meshes[0].positions], [...c.meshes[0].positions]);
  assert.deepEqual(back.influences, c.influences);
  assert.equal(JSON.stringify(back.clip.tracks.map((t) => t.track)), JSON.stringify(c.clip.tracks.map((t) => t.track))); // JSON drops the sign of -0
  assert.deepEqual(poseAt(back, 1), poseAt(c, 1));
  const { project } = unpackProject(file);
  assert.equal(project.name, 'Mira');
  assert.equal(project.rigs[0].bones.length, 17);
  assert.equal(project.rigs[0].tracks.length, 2);
});

test('saving requires a finished character and damaged or foreign files are rejected', () => {
  assert.throws(() => saveCharacter(createCharacter(spec)), /Rig and animate/);
  const file = saveCharacter(made());
  const flipped = Uint8Array.from(file); flipped[flipped.length - 20] ^= 0xff;
  assert.throws(() => openCharacter(flipped), /damaged/);
  assert.throws(() => openCharacter(file.subarray(0, 40)), Error);
});

test('exporting writes every mesh and material to FBX', () => {
  const c = made(), fbx = exportCharacterFbx(c);
  assert.match(fbx, /Geometry::Body/);
  assert.match(fbx, /Geometry::Hair/);
  assert.match(fbx, /Material::Skin/);
  assert.ok(fbx.includes(`Vertices: *${c.meshes[0].positions.length}`));
});

test('the whole pipeline: create, rig, animate, save, reopen, export', () => {
  const reopened = openCharacter(saveCharacter(made()));
  const fbx = exportCharacterFbx(reopened);
  assert.ok(fbx.includes(`Vertices: *${reopened.meshes[0].positions.length}`));
  assert.equal(poseAt(reopened, .5).length, 17);
});

test('character playback respects editable curves before and after reopening', () => {
  const c = made(), time = .125;
  const track = c.clip.tracks[0];
  const expected = sampleEditable(track, time);
  const linear = sampleAnimationTrack(track.track, time);
  assert.notDeepEqual(expected.quaternion, linear.quaternion);
  for (const character of [c, openCharacter(saveCharacter(c))]) {
    const pose = poseAt(character, time);
    assert.deepEqual(pose.find(p => p.boneId === track.track.objectId).transform, expected);
    const rest = character.rig.bones.find(b => !character.clip.tracks.some(t => t.track.objectId === b.id));
    assert.deepEqual(pose.find(p => p.boneId === rest.id).transform, rest.restTransform);
  }
});

test('reopening keeps a manually corrected bind pose and does not infer it again', () => {
  const c = createCharacter(spec);
  const session = { ...startRigSession(c.meshes[0].positions), joints: structuredClone(c.fitted.joints) };
  const hand = session.joints['hand.L'].slice();
  hand[0] -= .04;
  moveJoint(session, 'hand.L', hand, { mirror: true });
  const customized = animateCharacter({ ...c, ...bindSkeleton(session), joints: session.joints });
  const stored = openCharacter(saveCharacter(customized));
  assert.deepEqual(stored.joints, customized.joints);
  assert.equal(stored.rig.bones[stored.rig.boneIndexById.get('hand.L')].restTransform.position[0],
    customized.rig.bones[customized.rig.boneIndexById.get('hand.L')].restTransform.position[0]);
  assert.deepEqual(stored.influences, customized.influences);
});

test('saved geometry stays authoritative if a character is reopened after the generator changes', () => {
  const c = made();
  c.meshes[0].positions[1] += .012;
  c.meshes[1].positions[4] -= .003;
  const restored = openCharacter(saveCharacter(c));
  assert.deepEqual(restored.meshes[0].positions, c.meshes[0].positions);
  assert.deepEqual(restored.meshes[1].positions, c.meshes[1].positions);
});

test('all original-character body presets still bind at the slider limits', () => {
  for (const bodyType of ['average', 'slim', 'athletic', 'heavy', 'petite', 'child']) {
    for (const value of [75, 125]) {
      const proportions = { height: 100, legs: Math.min(value, 122), arms: Math.min(value, 113),
        neck: value, shoulders: value, hips: value, waist: value };
      const c = rigCharacter(createCharacter({ bodyType, proportions }));
      assert.equal(c.rig.bones.length, 17, `${bodyType} at ${value}%`);
    }
  }
});

test('hair guide edits change the generated cards and UVs survive the project round trip',()=>{
  const options={bodyType:'athletic',hair:{strands:20,length:.15}};
  const before=createCharacter(options);
  const after=createCharacter({...options,hair:{...options.hair,edits:[{guide:1,point:3,delta:[.025,-.04,0]}]}});
  assert.notDeepEqual(after.meshes[1].positions,before.meshes[1].positions);
  assert.deepEqual(after.groom.guides[1].points[0],before.groom.guides[1].points[0]);
  assert.equal(after.meshes[1].uvs.length,after.meshes[1].positions.length/3*2);
  const file=saveCharacter(animateCharacter(rigCharacter(after)));
  const loaded=openCharacter(file);
  assert.deepEqual(loaded.meshes[1].positions,after.meshes[1].positions);
  assert.deepEqual(loaded.meshes[1].uvs,after.meshes[1].uvs);
});

test('original skin swatches enter the renderer in linear light exactly once', async () => {
  const { SKIN_TONES, hexToLinearRgb } = await import('../app/src/main/assets/js/character-materials.mjs');
  for (const tone of ['porcelain', 'medium', 'deep']) {
    const body = createCharacter({ skinTone: tone }).meshes[0];
    const want = hexToLinearRgb(SKIN_TONES[tone]);
    let best = Infinity;
    for (let i = 0; i < body.colors.length; i += 3) best = Math.min(best, Math.hypot(...want.map((v, k) => v - body.colors[i + k] * body.material.color[k])));
    assert.ok(best < .004, `${tone} is off by ${best}`);
  }
});
