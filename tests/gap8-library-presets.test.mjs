import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset, LIMITS } from '../app/src/main/assets/js/vfx-contract.mjs';
import { VFX_PRESETS, getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';

const IDS = ['candle', 'campfire', 'dense-smoke', 'magic-aura', 'electric-arcs', 'sparks-embers', 'rain', 'snow', 'dust-impact',
  'debris-explosion', 'fireball', 'clouds', 'ground-fog', 'energy-beam', 'projectile-trail', 'portal', 'ghost', 'cold-mist',
  'dissolving-creature', 'combat-combo', 'bubbles', 'star-warp', 'fireworks', 'confetti', 'fireflies', 'falling-leaves', 'tornado', 'geyser',
  'torch', 'healing', 'poison-cloud', 'lightning-strike'];
const live = a => a.emitters.filter(e => e.enabled);

// Upper bound on particles alive at once, following links from the parents.
function demand(asset, e) {
  let rate = e.spawn.rate, burst = e.spawn.bursts.reduce((n, b) => n + b.count, 0);
  for (const p of asset.emitters) for (const l of p.links) if (l.emitter === e.id) {
    const parent = events(asset, p);
    rate += parent.rate * l.count; burst += parent.burst * l.count;
  }
  const life = e.init.lifetime[1];
  return e.loop ? rate * life + burst * Math.ceil(life / e.duration) : rate * Math.min(life, e.duration) + burst;
}
function events(asset, e) {
  let rate = e.spawn.rate, burst = e.spawn.bursts.reduce((n, b) => n + b.count, 0);
  if (e.loop) { rate += burst / e.duration; burst = 0; }
  for (const p of asset.emitters) for (const l of p.links) if (l.emitter === e.id) {
    const up = events(asset, p); rate += up.rate * l.count; burst += up.burst * l.count;
  }
  return { rate, burst };
}

test('the library holds the 20 benchmark effects and 12 more and each survives normalizing unchanged', () => {
  assert.deepEqual(VFX_PRESETS.map(p => p.id), IDS);
  for (const p of VFX_PRESETS) {
    assert.deepEqual(normalizeAsset(JSON.parse(JSON.stringify(p))), p, p.id);
    assert.ok(p.tags.length >= 2, p.id);
  }
});
test('presets are editable copies', () => {
  const a = getPreset('candle');
  a.emitters[0].spawn.rate = 9999;
  assert.notEqual(getPreset('candle').emitters[0].spawn.rate, 9999);
  assert.throws(() => getPreset('nope'), /nope/);
});
test('every material reference resolves, and every material is used', () => {
  for (const p of VFX_PRESETS) {
    const used = new Set(p.emitters.map(e => e.render.material));
    assert.deepEqual([...used].sort(), p.materials.map(m => m.id).sort(), p.id);
    for (const m of p.materials) assert.ok(['soft', 'flipbook', 'noise', 'spark'].includes(m.type), p.id);
    for (const v of p.volumes) {
      assert.ok(['smoke', 'fire', 'explosion', 'cloud', 'fog'].includes(v.type) && v.kind === v.type, p.id);
      assert.ok(v.position.length === 3 && v.size.every(n => n > 0) && ['low', 'medium', 'high'].includes(v.quality), p.id);
    }
  }
});
test('particle limits hold the emission without starving an emitter', () => {
  for (const p of VFX_PRESETS) {
    for (const e of live(p)) {
      const need = demand(p, e);
      assert.ok(need > 0, `${p.id}/${e.id} never emits`);
      assert.ok(need <= e.max, `${p.id}/${e.id} needs ${need} of ${e.max}`);
    }
    assert.ok(p.emitters.reduce((n, e) => n + e.max, 0) <= LIMITS.total / 5, p.id);
  }
});
test('collision links have a collider and a colliding parent', () => {
  for (const p of VFX_PRESETS) for (const e of p.emitters) {
    if (e.links.some(l => l.on === 'collide')) assert.ok(e.collision.enabled, `${p.id}/${e.id}`);
    if (e.collision.enabled) assert.ok(p.colliders.length, `${p.id}/${e.id}`);
  }
});
test('one-shot effects finish, looping effects keep running', () => {
  const oneShot = ['dust-impact', 'debris-explosion', 'fireball', 'dissolving-creature', 'combat-combo', 'confetti', 'healing', 'lightning-strike'];
  for (const p of VFX_PRESETS) {
    assert.equal(p.loop, !oneShot.includes(p.id), p.id);
    for (const e of p.emitters) {
      if (!p.loop) assert.ok(!e.loop && e.delay < p.duration, `${p.id}/${e.id}`);
    }
  }
});
test('no two effects share motion, timing, shape, colour or an emitter recipe', () => {
  const facets = {
    motion: e => [e.shape.direction, e.shape.angle, e.init.speed, e.forces],
    timing: e => [e.delay, e.duration, e.init.lifetime, e.spawn],
    shape: e => [e.shape.type, e.shape.radius, e.shape.extent, e.shape.points.length, e.init.size, e.over.size],
    colour: e => [e.init.color, e.init.alpha, e.over.color, e.over.alpha]
  };
  for (const [name, facet] of Object.entries(facets)) {
    const seen = new Map();
    for (const p of VFX_PRESETS) {
      const key = JSON.stringify(live(p).map(facet));
      assert.ok(!seen.has(key), `${p.id} repeats the ${name} of ${seen.get(key)}`);
      seen.set(key, p.id);
    }
  }
  const look = VFX_PRESETS.map(p => JSON.stringify([p.materials, p.volumes, p.emitters.map(e => e.render)]));
  assert.equal(new Set(look).size, IDS.length);
  const recipes = VFX_PRESETS.flatMap(p => p.emitters.map(e => JSON.stringify({ ...e, id: '', name: '', seed: 0 })));
  assert.equal(new Set(recipes).size, recipes.length);
  // Together they exercise the whole contract vocabulary.
  const all = VFX_PRESETS.flatMap(p => p.emitters);
  assert.equal(new Set(all.map(e => e.render.mode)).size, 5);
  assert.equal(new Set(VFX_PRESETS.flatMap(p => p.volumes.map(v => v.type))).size, 5);
  assert.equal(new Set(VFX_PRESETS.flatMap(p => p.materials.map(m => m.type))).size, 4);
  assert.deepEqual([...new Set(all.flatMap(e => e.links.map(l => l.on)))].sort(), ['birth', 'collide', 'death']);
});
