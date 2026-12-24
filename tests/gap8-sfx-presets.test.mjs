import test from 'node:test';
import assert from 'node:assert/strict';
import { VFX_PRESETS, getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';
import { cuesBetween } from '../app/src/main/assets/js/vfx-sfx.mjs';
import { SOUND_IDS, synthesizeSound } from '../app/src/main/assets/js/vfx-sfx-synth.mjs';

const sounds = new Set(['flame','crackle','wind','arc','sparks','rain','snow','impact','explosion','fireball','cloud','magic','whoosh','splash','ice','dissolve','shock','smoke','rumble','metal']);

test('all 20 presets have independent, bounded, sorted default sound cues', () => {
  assert.equal(VFX_PRESETS.length, 20);
  for (const p of VFX_PRESETS) {
    assert.ok(p.sfx?.length, p.id);
    assert.ok(p.sfx.length <= 32, p.id);
    const seen = new Set();
    let last = -1;
    for (const cue of p.sfx) {
      assert.ok(cue.id && !seen.has(cue.id), p.id);
      seen.add(cue.id);
      assert.ok(sounds.has(cue.sound), cue.sound);
      assert.ok(cue.time >= last && cue.time >= 0 && cue.time < p.duration, p.id);
      assert.ok(Number.isFinite(cue.gain) && cue.gain > 0 && cue.gain <= 1, p.id);
      assert.ok(Number.isFinite(cue.pitch) && cue.pitch >= .5 && cue.pitch <= 2, p.id);
      assert.equal(cue.enabled, true);
      last = cue.time;
    }
    const clone = getPreset(p.id);
    clone.sfx[0].gain = 0;
    assert.ok(p.sfx[0].gain > 0, p.id);
  }
});

test('cues follow authored burst gates and combat beats', () => {
  const cueTimes = (id, sound) => getPreset(id).sfx.filter(c => c.sound === sound).map(c => c.time);
  const arc = getPreset('electric-arcs');
  const gate = arc.timeline.tracks.find(t => t.emitter === 'arc');
  assert.deepEqual(cueTimes('electric-arcs', 'arc'), gate.keys.filter(k => k.value > 0).map(k => k.time));
  const grinder = getPreset('sparks-embers');
  assert.deepEqual(cueTimes('sparks-embers', 'sparks'), grinder.emitters.find(e=>e.id==='grind').spawn.bursts.map(b=>b.time));
  const combo = getPreset('combat-combo');
  const soundAt = sound => cueTimes('combat-combo',sound)[0];
  for (const [sound, emitter] of [['magic','windup'],['whoosh','slash'],['impact','hit']])
    assert.equal(soundAt(sound), combo.emitters.find(e=>e.id===emitter).delay);
  assert.equal(soundAt('flame'),combo.volumes.find(v=>v.id==='aftermath').delay);
});

test('quiet ambient presets do not overpower transient effects', () => {
  for (const id of ['candle','clouds','ground-fog','snow','dense-smoke','cold-mist'])
    assert.ok(Math.max(...getPreset(id).sfx.map(c=>c.gain)) <= .24,id);
  assert.ok(getPreset('debris-explosion').sfx.some(c=>c.sound==='explosion' && c.gain >= .5));
  assert.ok(getPreset('fireball').sfx.some(c=>c.sound==='fireball' && c.gain >= .5));
});


test('preset sound scores resolve to actual synthesized cues exactly once per cycle', () => {
  const used = new Set();
  for (const p of VFX_PRESETS) {
    const once = cuesBetween(p.sfx, 0, p.duration, p.duration, false);
    assert.deepEqual(once.map(x => x.cue.id), p.sfx.map(c => c.id), p.id);
    const twice = cuesBetween(p.sfx, 0, p.duration * 2, p.duration, true);
    assert.deepEqual(twice.map(x => x.cue.id), [...p.sfx, ...p.sfx].map(c => c.id), p.id);
    p.sfx.forEach(c=>used.add(c.sound));
  }
  assert.deepEqual([...used].sort(), [...SOUND_IDS].sort());
  for (const sound of used) {
    const wave = synthesizeSound(sound, { sampleRate: 8000, seed: 1 });
    assert.ok(wave instanceof Float32Array && wave.some(v => Math.abs(v) > .001), sound);
  }
});
