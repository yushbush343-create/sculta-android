// Desktop Node CPU timings only. They say nothing about the phone, the WebView or rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpus } from 'node:os';
import { createSimulation, FIXED_STEP } from '../app/src/main/assets/js/vfx-sim.mjs';

test('benchmark: desktop Node, not a device', t => {
  t.diagnostic(`desktop Node ${process.version}, ${cpus()[0]?.model}, not device`);
  for (const [label, forces] of [
    ['gravity+drag', [{ type: 'gravity' }, { type: 'drag', strength: .2 }]],
    ['gravity+drag+turbulence+vortex', [{ type: 'gravity' }, { type: 'drag', strength: .2 }, { type: 'turbulence', strength: 3 }, { type: 'vortex', strength: 3 }]]
  ]) for (const n of [1000, 5000, 10000, 25000]) {
    const s = createSimulation({ emitters: [{ id: 'a', max: n, shape: { type: 'sphere' }, forces, duration: 100,
      spawn: { rate: 0, bursts: [{ time: 0, count: n }] }, init: { lifetime: [100, 100] } }] });
    s.step(FIXED_STEP);
    const ms = [];
    for (let i = 0; i < 60; i++) { const a = performance.now(); s.step(FIXED_STEP); ms.push(performance.now() - a); }
    ms.sort((a, b) => a - b);
    assert.equal(s.stats().live, n);
    t.diagnostic(`${label} ${n}: median ${ms[30].toFixed(2)} ms, p95 ${ms[57].toFixed(2)} ms per step`);
    s.dispose();
  }
});
