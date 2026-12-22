import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { anatomyGuide, headCount, proportionControls } from '../app/src/main/assets/js/anatomy.mjs';
import { humanMarks } from '../app/src/main/assets/js/human.mjs';
import { createCharacter } from '../app/src/main/assets/js/character-workflow.mjs';

test('rejects unknown types and out-of-range controls', () => {
  assert.throws(() => proportionControls('giant'), /Unknown body type/);
  assert.throws(() => proportionControls('average', { legs: 10 }), RangeError);
});

test('the front guide measures the body that will be created', () => {
  const spec = { bodyType: 'athletic', heightMeters: 1.8, proportions: { height: 100, legs: 115, shoulders: 120 } };
  const guide = anatomyGuide(humanMarks(spec)), model = createCharacter(spec), row = id => guide.rows.find(r => r.id === id);
  assert.ok(Math.abs(guide.height - 1.8) < 1e-9 && row('ground').y === 0 && Math.abs(row('crown').y - 1.8) < 1e-9);
  assert.equal(row('knee').y, model.marks['knee.L'][1]);
  assert.equal(row('shoulder').width, model.marks['shoulder.L'][0] * 2);
  assert.equal(guide.heads, headCount(model.marks));
  assert.ok(guide.rows.every((value, i) => i === 0 || guide.rows[i - 1].y > value.y), JSON.stringify(guide.rows));
});
