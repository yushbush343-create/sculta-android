import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beginSculptStroke,
  applySculptSample,
  commitSculptStroke,
  cancelSculptStroke,
  applySculptHistoryEntry,
  resolveSculptBrushRadius,
  resolveSculptBrushStrength,
  shouldApplySculptDab,
  clampSculptCameraDistance
} from '../app/src/main/assets/js/sculpt-core.mjs';

const plane = new Float32Array([
  -1, 0, -1,
   0, 0, -1,
   1, 0, -1,
  -1, 0,  0,
   0, 0,  0,
   1, 0,  0,
  -1, 0,  1,
   0, 0,  1,
   1, 0,  1
]);

test('draw sample moves nearby vertices along the hit normal with smooth falloff', () => {
  const positions = new Float32Array(plane);
  const stroke = beginSculptStroke('mesh-a');
  const result = applySculptSample({
    positions, stroke, center: [0, 0, 0], normal: [0, 1, 0],
    radius: 1.1, strength: 0.4, pressure: 1
  });
  assert.ok(result.changedCount > 0);
  assert.ok(positions[13] > 0);
  assert.equal(positions[0], -1);
  assert.ok(positions[13] < 0.5);
});

test('stroke history stores only changed vertices and can undo and redo exactly', () => {
  const positions = new Float32Array(plane);
  const original = new Float32Array(positions);
  const stroke = beginSculptStroke('mesh-a');
  applySculptSample({ positions, stroke, center: [0, 0, 0], normal: [0, 1, 0], radius: 1.1, strength: 0.4 });
  const entry = commitSculptStroke(stroke, positions);
  assert.ok(entry);
  assert.ok(entry.vertexIndices.length < positions.length / 3);
  applySculptHistoryEntry(positions, entry, 'undo');
  assert.deepEqual([...positions], [...original]);
  applySculptHistoryEntry(positions, entry, 'redo');
  assert.notDeepEqual([...positions], [...original]);
});

test('cancel restores all vertices touched by an uncommitted stroke', () => {
  const positions = new Float32Array(plane);
  const original = new Float32Array(positions);
  const stroke = beginSculptStroke('mesh-a');
  applySculptSample({ positions, stroke, center: [0, 0, 0], normal: [0, 1, 0], radius: 1.1, strength: 0.4 });
  assert.equal(cancelSculptStroke(positions, stroke), true);
  assert.deepEqual([...positions], [...original]);
});

test('rejects invalid geometry, brush settings, and history operations', () => {
  const stroke = beginSculptStroke('mesh-a');
  assert.throws(() => applySculptSample({
    positions: [0, 0], stroke, center: [0, 0, 0], normal: [0, 1, 0],
    radius: 1, strength: 0.5
  }), /positions/);
  assert.throws(() => applySculptSample({
    positions: plane, stroke, center: [0, 0, 0], normal: [0, 1, 0],
    radius: 0, strength: 0.5
  }), /radius/);
  assert.throws(() => applySculptHistoryEntry(plane, null, 'undo'), /history entry/);
});


test('scales brush radius to mesh bounds so a small mesh is not deformed as one piece', () => {
  const positions = new Float32Array([
    0, 0, 0,
    0.01, 0, 0,
    -0.01, 0, 0
  ]);
  const stroke = beginSculptStroke('small-mesh');
  const radius = resolveSculptBrushRadius(0.35, 0.01);
  assert.ok(radius < 0.01);
  const result = applySculptSample({
    positions, stroke, center: [0, 0, 0], normal: [0, 1, 0],
    radius, strength: 0.35, pressure: 1
  });
  assert.equal(result.changedCount, 1);
  assert.ok(positions[1] > 0);
  assert.equal(positions[4], 0);
  assert.equal(positions[7], 0);
});


test('scales deformation strength to mesh size instead of fixed scene units', () => {
  const strength = resolveSculptBrushStrength(0.35, 0.01);
  assert.ok(strength < 0.001);
  assert.equal(strength, 0.00035);
});

test('does not apply repeated sculpt dabs when the pointer has not moved enough', () => {
  assert.equal(shouldApplySculptDab(null, [0, 0, 0], 0.01), true);
  assert.equal(shouldApplySculptDab([0, 0, 0], [0.001, 0, 0], 0.01), false);
  assert.equal(shouldApplySculptDab([0, 0, 0], [0.02, 0, 0], 0.01), true);
});

test('clamps pinch zoom to camera distance limits', () => {
  assert.equal(clampSculptCameraDistance(1, 0.01, 0.2, 10), 0.2);
  assert.equal(clampSculptCameraDistance(1, 100, 0.2, 10), 10);
  assert.equal(clampSculptCameraDistance(1, 2, 0.2, 10), 2);
});
