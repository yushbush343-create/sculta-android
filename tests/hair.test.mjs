import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGroom, createGuide, createStrandGroup, editGuide, generateCards, growStrands, guideLength } from '../app/src/main/assets/js/hair.mjs';

const roots = Array.from({ length: 8 }, (_, i) => [Math.cos(i * .78) * .1, 1.7, Math.sin(i * .78) * .1]);
const guides = () => roots.map((r) => createGuide(r, [r[0], .2, r[2]], .4, { segments: 6 }));
const group = () => createStrandGroup('fringe', guides());

test('a guide starts at its root, has the requested length and sags under gravity', () => {
  const g = createGuide([0, 1.7, 0], [1, 0, 0], .5, { segments: 8, gravity: 1 });
  assert.deepEqual(g.points[0], [0, 1.7, 0]);
  assert.ok(Math.abs(guideLength(g) - .5) < 1e-9);
  assert.ok(g.points.at(-1)[1] < g.points[0][1]);
});

test('guide creation rejects bad input', () => {
  assert.throws(() => createGuide([0, 0], [1, 0, 0], 1), TypeError);
  assert.throws(() => createGuide([0, 0, 0], [1, 0, 0], 0), RangeError);
  assert.throws(() => createGuide([0, 0, 0], [1, 0, 0], 1, { segments: 1 }), RangeError);
  assert.doesNotThrow(() => createGuide([0, 0, 0], [0, 1, 0], 1));
});

test('editing a guide keeps the root and every segment length', () => {
  const g = createGuide([0, 1.7, 0], [1, 0, 0], .6, { segments: 6, gravity: 0 });
  const edited = editGuide(g, 3, [0, -.2, .1]);
  assert.deepEqual(edited.points[0], g.points[0]);
  assert.ok(Math.abs(guideLength(edited) - guideLength(g)) < 1e-9);
  assert.notDeepEqual(edited.points[3], g.points[3]);
  assert.throws(() => editGuide(g, 0, [0, 0, 0]), RangeError);
  assert.throws(() => editGuide(g, 99, [0, 0, 0]), RangeError);
});

test('editing can stretch when length is not kept', () => {
  const g = createGuide([0, 1.7, 0], [1, 0, 0], .6, { segments: 6, gravity: 0 });
  assert.ok(guideLength(editGuide(g, 6, [1, 0, 0], { keepLength: false })) > guideLength(g));
});

test('groups validate their guides and settings', () => {
  assert.throws(() => createStrandGroup('', guides()), TypeError);
  assert.throws(() => createStrandGroup('x', []), RangeError);
  assert.throws(() => createStrandGroup('x', [createGuide([0, 0, 0], [1, 0, 0], 1, { segments: 4 }), createGuide([0, 0, 0], [1, 0, 0], 1, { segments: 5 })]), /same point count/);
  assert.throws(() => createStrandGroup('x', guides(), { taper: 2 }), RangeError);
});

test('strand growth is deterministic for a seed and different for another', () => {
  const a = growStrands(group(), 50, 7), b = growStrands(group(), 50, 7), c = growStrands(group(), 50, 8);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(a.length, 50);
  assert.ok(a.every((s) => s.points.length === 7 && s.points.flat().every(Number.isFinite)));
  assert.throws(() => growStrands(group(), 0), RangeError);
});

test('cards stay within the triangle budget and produce valid indices', () => {
  const strands = growStrands(group(), 300, 3);
  for (const budget of [4000, 800, 120, 12]) {
    const cards = generateCards(group(), strands, { budget });
    assert.ok(cards.triangles <= budget, `budget ${budget}, got ${cards.triangles}`);
    assert.ok(Math.max(...cards.indices) < cards.positions.length / 3);
    assert.equal(cards.uvs.length / 2, cards.positions.length / 3);
    assert.ok(cards.positions.every(Number.isFinite));
  }
});

test('a larger budget keeps more detail and cards taper toward the tip', () => {
  const strands = growStrands(group(), 300, 3), g = group();
  const small = generateCards(g, strands, { budget: 200 }), large = generateCards(g, strands, { budget: 3000 });
  assert.ok(large.cards > small.cards);
  const p = large.positions, rows = large.segments + 1;
  const width = (r) => Math.hypot(p[r * 6] - p[r * 6 + 3], p[r * 6 + 1] - p[r * 6 + 4], p[r * 6 + 2] - p[r * 6 + 5]);
  assert.ok(width(rows - 1) < width(0));
});

test('cards need strands and a sensible budget', () => {
  assert.throws(() => generateCards(group(), []), RangeError);
  assert.throws(() => generateCards(group(), growStrands(group(), 3), { budget: 1 }), RangeError);
});

test('the groom check flags roots off the scalp and broken points', () => {
  const g = group();
  assert.deepEqual(checkGroom([g], (p) => p[1] - 1.7), []);
  const bad = createStrandGroup('bad', [{ points: [[0, 2, 0], [NaN, 0, 0]] }]);
  assert.match(checkGroom([bad])[0], /invalid/);
  assert.ok(checkGroom([g], () => .5).some((m) => /off the scalp/.test(m)));
});

test('axis-aligned strands keep card width when their direction matches the scalp normal', () => {
  const guide = createGuide([0,0,0], [1,0,0], .3, {gravity:0});
  const groom = createStrandGroup('side', [guide]);
  const cards = generateCards(groom, [guide], {scalpNormal:[1,0,0],cardWidth:.04});
  assert.ok(Math.abs(Math.hypot(...cards.positions.slice(0,3).map((v,i)=>v-cards.positions[i+3]))-.04)<1e-6);
});

test('dragging a guide point exactly to the previous point preserves segment lengths',()=>{
  const guide=createGuide([0,0,0],[1,0,0],.4,{segments:4,gravity:0});
  const edited=editGuide(guide,1,[-.1,0,0],{falloff:0});
  assert.ok(Math.abs(guideLength(edited)-.4)<1e-9);
});

test('short original-character hair stays near the scalp, with meaningful style silhouettes', async () => {
  const {createCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
  const before=createCharacter({hair:{length:.07,strands:100,style:'sweep'}});
  const alternative=createCharacter({hair:{length:.07,strands:100,style:'back'}});
  assert.ok(before.groom.guides.some(g=>g.points[0][1]<before.marks.crown[1]-.015));
  assert.ok(before.groom.guides.every(g=>g.points.at(-1)[1]<before.marks.crown[1]+.06));
  assert.notDeepEqual(before.meshes[1].positions,alternative.meshes[1].positions);
  assert.ok(before.meshes[1].indices.length/3<=4000);
});
