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
  clampSculptCameraDistance,
  applySculptBrushSample,
  applySculptMaskSample,
  invertSculptMask,
  clearSculptMask,
  commitSculptMaskStroke,
  applySculptMaskHistory,
  SCULPT_BRUSH_PRESETS,
  resolveSculptBrushPreset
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


test('core sculpt brushes produce distinct predictable deformation', () => {
  const source = new Float32Array(plane);
  const run = (brush) => {
    const positions = new Float32Array(source);
    const stroke = beginSculptStroke('brush-mesh');
    applySculptBrushSample({
      positions, stroke, center: [0, 0, 0], normal: brush === 'flatten' ? [1, 0, 0] : [0, 1, 0],
      radius: 1.1, strength: 0.4, pressure: 1, brush, grabDelta: [0.1, 0, 0],
      vertexNormals: new Float32Array(Array.from({ length: 9 }, (_, i) => [0, 1, 0]).flat()),
      neighbors: Array.from({ length: 9 }, (_, i) => [Math.max(0, i - 1), Math.min(8, i + 1)])
    });
    return positions;
  };
  for (const brush of ['draw', 'clay', 'smooth', 'inflate', 'grab', 'flatten', 'crease', 'pinch']) {
    const result = run(brush);
    assert.ok([...result].every(Number.isFinite), brush + ' must keep finite coordinates');
    assert.notDeepEqual([...result], [...source], brush + ' must change geometry');
  }
});

test('X symmetry mirrors a sculpt dab across the local origin plane', () => {
  const positions = new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 2, 0, 0]);
  const stroke = beginSculptStroke('symmetric-mesh');
  applySculptBrushSample({
    positions, stroke, center: [0.5, 0, 0], normal: [0, 1, 0],
    radius: 0.4, strength: 0.2, brush: 'draw', symmetry: ['x']
  });
  assert.ok(Math.abs(positions[1] - positions[4]) < 1e-7);
  assert.equal(positions[7], 0);
});

test('sculpt masks protect vertices and partial masks scale deformation', () => {
  const positions = new Float32Array([0, 0, 0, 0.25, 0, 0, 0.5, 0, 0]);
  const mask = new Float32Array([1, 0.5, 0]);
  const stroke = beginSculptStroke('masked-mesh');
  applySculptBrushSample({
    positions, stroke, center: [0, 0, 0], normal: [0, 1, 0],
    radius: 1, strength: 0.4, brush: 'draw', vertexMask: mask
  });
  assert.equal(positions[1], 0);
  assert.ok(positions[4] > 0 && positions[4] < positions[7]);
});

test('invalid brush, symmetry, and mask inputs are rejected', () => {
  const positions = new Float32Array(plane);
  const stroke = beginSculptStroke('validation-mesh');
  assert.throws(() => applySculptBrushSample({
    positions, stroke, center: [0, 0, 0], normal: [0, 1, 0],
    radius: 1, strength: 0.5, brush: 'explode'
  }), /brush/i);
  assert.throws(() => applySculptBrushSample({
    positions, stroke, center: [0, 0, 0], normal: [0, 1, 0],
    radius: 1, strength: 0.5, brush: 'draw', symmetry: ['q']
  }), /symmetry/i);
  assert.throws(() => applySculptBrushSample({
    positions, stroke, center: [0, 0, 0], normal: [0, 1, 0],
    radius: 1, strength: 0.5, brush: 'draw', vertexMask: new Float32Array(2)
  }), /mask/i);
});


test('mask paint and erase are localized, clamped, and undoable', () => {
  const positions = new Float32Array([0, 0, 0, 0.5, 0, 0, 2, 0, 0]);
  const mask = new Float32Array(3);
  const stroke = beginSculptStroke('mask-mesh');
  const painted = applySculptMaskSample({ mask, positions, stroke, center: [0, 0, 0], radius: 1, strength: 1, falloff: 'linear' });
  assert.equal(painted.changedCount, 2);
  assert.equal(mask[0], 1);
  assert.ok(mask[1] > 0 && mask[1] < 1);
  assert.equal(mask[2], 0);
  const entry = commitSculptMaskStroke(stroke, mask);
  applySculptMaskHistory(mask, entry, 'undo');
  assert.deepEqual([...mask], [0, 0, 0]);
  applySculptMaskHistory(mask, entry, 'redo');
  assert.ok(mask[0] > 0);
  const erase = beginSculptStroke('mask-mesh');
  applySculptMaskSample({ mask, positions, stroke: erase, center: [0, 0, 0], radius: 1, strength: 1, falloff: 'linear', mode: 'erase' });
  assert.equal(mask[0], 0);
});

test('mask invert and clear operate on normalized weights', () => {
  const mask = new Float32Array([0, 0.25, 1]);
  invertSculptMask(mask);
  assert.deepEqual([...mask], [1, 0.75, 0]);
  clearSculptMask(mask);
  assert.deepEqual([...mask], [0, 0, 0]);
});

test('mask painting rejects malformed mask and mode', () => {
  const positions = new Float32Array(9);
  const stroke = beginSculptStroke('bad-mask');
  assert.throws(() => applySculptMaskSample({ mask: new Float32Array(2), positions, stroke, center: [0, 0, 0], radius: 1 }), /mask/i);
  assert.throws(() => applySculptMaskSample({ mask: new Float32Array(3), positions, stroke, center: [0, 0, 0], radius: 1, mode: 'blur' }), /mode/i);
});


test('sculpt brush presets provide valid, independent quick-start settings', () => {
  assert.deepEqual(Object.keys(SCULPT_BRUSH_PRESETS), ['anatomy', 'clay', 'smooth', 'crease', 'pinch', 'inflate']);
  for (const [name, preset] of Object.entries(SCULPT_BRUSH_PRESETS)) {
    const settings = resolveSculptBrushPreset(name);
    assert.equal(settings.brush, preset.brush);
    assert.ok(settings.radius > 0);
    assert.ok(settings.strength >= 0 && settings.strength <= 1);
    assert.ok(['smooth', 'linear'].includes(settings.falloff));
  }
  const first = resolveSculptBrushPreset('anatomy');
  first.radius = 99;
  assert.equal(resolveSculptBrushPreset('anatomy').radius, 0.48);
  assert.throws(() => resolveSculptBrushPreset('unknown'), /preset/i);
});


test('mask stroke strength is independent of mesh size in viewport', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../app/src/main/assets/js/viewport.mjs', import.meta.url), 'utf8');
  const assignment = source.match(/this\.sculptStroke\.brushStrength = ([^;]+);/)[1];
  const resolve = new Function('resolveSculptBrushStrength', 'geometryRadius', 'return function () { return ' + assignment + '; }');
  for (const radius of [0.01, 1, 100]) {
    const strength = resolve(resolveSculptBrushStrength, radius).call({sculptStroke:{maskMode:'paint'}, sculptSettings:{strength:1}});
    const mask = new Float32Array(plane.length / 3);
    applySculptMaskSample({mask, positions:plane, stroke:beginSculptStroke('mesh'), center:[0,0,0], radius:1.1, strength});
    assert.equal(mask[4], 1);
  }
});

test('a sparse mask dab falls back to the raycast triangle without painting adjacent faces', () => {
  const positions = new Float32Array([-1,-1,0, 1,-1,0, 0,1,0, 0,0,-2]);
  const mask = new Float32Array(4);
  const sample = {mask, positions, center:[0,0,0], radius:0.05, strength:0.5, face:{a:0,b:1,c:2}};
  applySculptMaskSample({...sample, stroke:beginSculptStroke('sparse')});
  assert.deepEqual([...mask], [0.5,0.5,0.5,0]);
  applySculptMaskSample({...sample, center:[0,1,0], stroke:beginSculptStroke('sparse')});
  assert.deepEqual([...mask], [0.5,0.5,0.75,0]);
});

test('mask brush mirrors paint and erase without applying a center sample twice',()=>{
 const p=Float32Array.of(-1,0,0,0,0,0,1,0,0),mask=new Float32Array(3);
 const base={mask,positions:p,radius:.2,symmetry:['x'],symmetryOrigin:[0,0,0],strength:.5};
 applySculptMaskSample({...base,center:[1,0,0],stroke:beginSculptStroke('mask')});
 assert.deepEqual([...mask],[.5,0,.5]);
 applySculptMaskSample({...base,center:[0,0,0],stroke:beginSculptStroke('mask')});
 assert.deepEqual([...mask],[.5,.5,.5]);
 applySculptMaskSample({...base,center:[-1,0,0],mode:'erase',stroke:beginSculptStroke('mask')});
 assert.deepEqual([...mask],[.25,.5,.25]);
});

test('tiny mirrored mask dabs fall back to exact reflected face corners and respect hidden sets',()=>{
 const positions=Float32Array.of(1,0,0,2,0,0,1,1,0,-1,0,0,-2,0,0,-1,1,0);
 const mask=new Float32Array(6);
 const locked=Uint8Array.of(0,0,0,1,0,0);
 applySculptMaskSample({mask,positions,locked,center:[1.25,.25,0],radius:.05,face:{a:0,b:1,c:2},
  symmetry:['x'],symmetryOrigin:[0,0,0],stroke:beginSculptStroke('mask')});
 assert.deepEqual([...mask],[1,1,1,0,1,1]);
});

test('an indexed mask dab reuses its original query for a hit-face fallback check',()=>{
 const positions=Float32Array.of(0,0,0,1,0,0,0,1,0),mask=new Float32Array(3);
 const calls=[], spatialIndex={positions,query(center){calls.push(center);return [0];}};
 const result=applySculptMaskSample({positions,mask,center:[.02,.02,0],radius:.08,face:{a:0,b:1,c:2},
   stroke:beginSculptStroke('dense-mask'),spatialIndex});
 assert.equal(result.changedCount,1);
 assert.equal(calls.length,1);
});
