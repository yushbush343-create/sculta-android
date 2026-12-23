// Manual WebGL2 check, not part of `npm test`: ROOT=$PWD/app/src/main/assets BROWSER=/path/to/run.mjs node tests/gap8-gpu-browser.mjs [picture-folder]
// BROWSER exports open() -> { page, errors, close } on the app page, with Chromium. The timings are only as real as the GL renderer it prints.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { open } = await import(pathToFileURL(process.env.BROWSER ?? '/tmp/br/run.mjs')), shots = process.argv[2];
const { page, errors, close } = await open();
page.on('console', m => { if (m.text().startsWith('  ')) console.log(m.text()); });
const js = 'text/javascript', here = f => path.join(import.meta.dirname, f);
await page.route('**/js/gap8-gpu-cases.mjs', async r => r.fulfill({ contentType: js, body: await readFile(here('gap8-gpu-cases.mjs'), 'utf8') }));
// The preview runtime with its simulation replaced by the backend: the wiring that docs/gap8-notes/gpu.md asks for.
const runtime = await readFile(here('../app/src/main/assets/js/vfx-runtime.mjs'), 'utf8');
const wired = runtime.includes('simulationFactory') ? runtime.replace('simulationFactory({ gl, createSimulation })', 'simulationFactory({ gl, createSimulation, preferred: globalThis.backend })') : `import { simulationFactory } from './vfx-gpu.mjs';\n` + runtime.replace('createTimelinePlayer(asset, { createSimulation,', 'createTimelinePlayer(asset, { createSimulation: simulationFactory({ gl: renderer.getContext(), createSimulation, preferred: globalThis.backend }),');
assert.match(wired, /simulationFactory\(/);
await page.route('**/js/vfx-runtime-wired.mjs', r => r.fulfill({ contentType: js, body: wired }));

try {
  await page.evaluate(async () => {
    const [gpu, sim, cases] = await Promise.all(['vfx-gpu', 'vfx-sim', 'gap8-gpu-cases'].map(m => import(`./js/${m}.mjs`)));
    const context = () => document.createElement('canvas').getContext('webgl2');
    // Really loses the context and gives it back; between runs while it is lost.
    const loseAndRestore = async (gl, between) => {
      const ext = gl.getExtension('WEBGL_lose_context'), seen = [], until = async (name, again) => {
        for (let i = 0; !seen.includes(name); i++) {
          if (i > 60) throw new Error(`No ${name} event after 30 s.`);
          if (i % 4 === 0) again?.();
          await new Promise(ok => setTimeout(ok, 500));
        }
      };
      gl.canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); seen.push('lost'); });
      gl.canvas.addEventListener('webglcontextrestored', () => seen.push('restored'));
      ext.loseContext();
      between('same task');
      await until('lost');
      between('lost');
      await until('restored', () => ext.restoreContext()); // a busy GPU process can refuse the first request
    };
    // Largest difference per column between two simulations, matched by particle id.
    const compare = (a, b) => {
      const worst = {};
      let n = 0;
      a.emitters.forEach(({ pool: p }, k) => {
        const q = b.emitters[k].pool, at = new Map([...q.id.subarray(0, q.count)].map((id, i) => [id, i]));
        if (p.count !== q.count) throw new Error(`${p.count} particles against ${q.count}`);
        n += p.count;
        for (let i = 0; i < p.count; i++) {
          const j = at.get(p.id[i]);
          if (j === undefined) throw new Error(`particle ${p.id[i]} is missing`);
          for (const [key, w] of [['position', 3], ['previous', 3], ['velocity', 3], ['age', 1], ['life', 1], ['size', 1], ['rotation', 1], ['spin', 1], ['color', 4]]) {
            for (let c = 0; c < w; c++) worst[key] = Math.max(worst[key] ?? 0, Math.abs(p[key][i * w + c] - q[key][j * w + c]));
          }
        }
      });
      return { n, worst };
    };
    Object.assign(globalThis, { gpu, sim, cases, context, loseAndRestore, compare });
  });

  const caps = await page.evaluate(() => gpu.detectCapabilities(context()));
  console.log('capabilities', JSON.stringify(caps));
  assert.equal(caps.supported, true);

  const results = await page.evaluate(() => Object.entries(cases.cases).map(([name, one]) => {
    const gl = context(), fx = cases.effect(one), options = { gl, createSimulation: sim.createSimulation, preferred: 'gpu' };
    const a = gpu.createBackend(fx, options), b = sim.createSimulation(fx, {});
    one.act(a); one.act(b);
    const out = { name, kind: a.kind, tolerance: one.tolerance, ...compare(a, b), error: gl.getError() };
    a.dispose(); gl.getExtension('WEBGL_lose_context').loseContext();
    return out;
  }));
  for (const r of results) {
    const most = Math.max(...Object.values(r.worst));
    console.log(`match: ${r.name}: ${r.n} particles, largest difference ${most.toExponential(1)} (${Object.keys(r.worst).find(k => r.worst[k] === most)})`);
    assert.equal(r.kind, 'gpu'); assert.equal(r.error, 0); assert.ok(r.n > 5); assert.ok(most <= r.tolerance, r.name);
  }
  const shared = await page.evaluate(() => {
    const gl = context(), a = gpu.createBackend(cases.pair, { gl, createSimulation: sim.createSimulation, preferred: 'gpu', budget: 300 }), b = sim.createSimulation(cases.pair, { budget: 300 });
    for (let i = 0; i < 200; i++) { a.step(1 / 60); b.step(1 / 60); }
    return { ...compare(a, b), kind: a.kind, dropped: a.stats().dropped, error: gl.getError() };
  });
  console.log('match: three emitters on a full shared budget', JSON.stringify(shared));
  assert.ok(shared.kind === 'gpu' && shared.dropped > 0 && Math.max(...Object.values(shared.worst)) < 2e-4);

  const loss = await page.evaluate(async () => {
    const gl = context(), options = { gl, createSimulation: sim.createSimulation, preferred: 'gpu' };
    const fx = cases.effect(cases.cases['attract and vortex']), a = gpu.createBackend(fx, options), b = sim.createSimulation(fx, {}), out = [];
    for (const s of [a, b]) s.setTransform([1, 2, 0], [0, .5, 0]);
    for (let i = 0; i < 60; i++) { a.step(1 / 60); b.step(1 / 60); }
    out.push(['before', a.kind, compare(a, b)]);
    await loseAndRestore(gl, when => {
      if (when === 'same task') { out.push([when, a.kind, compare(a, b)]); return; } // the event has not arrived yet
      out.push(['made while lost', gpu.createBackend(fx, options).reason]);
      for (let i = 0; i < 30; i++) { a.step(1 / 60); b.step(1 / 60); }
      out.push(['30 ticks later', a.kind, a.reason, a.time, compare(a, b)]);
    });
    a.step(1 / 60); b.step(1 / 60);
    out.push(['restored', a.kind, compare(a, b)]);
    a.dispose();
    const again = gpu.createBackend(fx, options), fresh = sim.createSimulation(fx, {});
    again.step(.1); fresh.step(.1);
    out.push(['new backend', again.kind, compare(again, fresh), gl.getError()]);
    return out;
  });
  for (const l of loss) console.log('context loss:', JSON.stringify(l));
  assert.deepEqual(loss.map(l => l[1]), ['gpu', 'cpu', 'The GL context is lost.', 'cpu', 'cpu', 'gpu']);
  for (const l of loss) { const c = l.find(x => x?.worst); if (c) assert.ok(c.n > 5 && Math.max(...Object.values(c.worst)) < 2e-3, l[0]); }

  // The real preview: scene, renderer and camera of its own, same pixels from either backend.
  const drawn = await page.evaluate(async () => {
    const [THREE, { createRuntime }, { getPreset }, { normalizeAsset }] = await Promise.all(['../vendor/three/build/three.module.js', './vfx-runtime-wired.mjs', './vfx-presets.mjs', './vfx-contract.mjs'].map(m => import(new URL(m, new URL('./js/', location)).href)));
    const render = async (asset, backend, lose) => {
      globalThis.backend = backend;
      const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true }), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, 1, .05, 100);
      renderer.setSize(360, 360); scene.background = new THREE.Color(0x223344);
      scene.add(new THREE.Mesh(new THREE.BoxGeometry(.3, .3, .3), new THREE.MeshBasicMaterial({ color: 0x996633 })));
      camera.position.set(0, 1.4, 5); camera.lookAt(0, .9, 0);
      const run = createRuntime({ THREE, scene, camera, renderer, asset, quality: 'high' }), gl = renderer.getContext(), kinds = [];
      const start = performance.now(), loop = n => { for (let i = 0; i < n; i++) { run.frame(1 / 60); renderer.render(scene, camera); } kinds.push(run.stats().kind); console.log(`  drawing ${asset.id} ${kinds}: ${Math.round(performance.now() - start)} ms`); };
      loop(90);
      if (lose) { await loseAndRestore(gl, when => { if (when === 'lost') loop(10); }); loop(10); }
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 360;
      const flat = canvas.getContext('2d'); flat.drawImage(renderer.domElement, 0, 0);
      const out = { kinds, live: run.stats().live, error: gl.getError(), pixels: flat.getImageData(0, 0, 360, 360).data, url: canvas.toDataURL() };
      run.dispose(); renderer.dispose(); renderer.forceContextLoss();
      return out;
    };
    const big = { id: 'big', emitters: [{ id: 'a', max: 5000, shape: { type: 'sphere', radius: .5 }, spawn: { rate: 3000 }, forces: [{ type: 'turbulence', strength: 4 }, { type: 'vortex', strength: 3 }],
      init: { lifetime: [1, 2], speed: [.5, 1], size: [.01, .03], color: [1, .5, .2] }, render: { blend: 'additive' } }] };
    const beam = { id: 'beam', emitters: [{ id: 'a', max: 60, transform: { position: [-1, .5, 0] }, shape: { angle: .1, direction: [1, .4, 0] }, spawn: { rate: 40 }, init: { lifetime: [1, 1], speed: [2, 2], size: [.1, .1] }, render: { mode: 'beam' } }] };
    const out = [];
    // Graph-authored presets must use the CPU, even with GPU preference. Keep graph-free
    // copies as the original GPU visual parity fixtures rather than dropping that check.
    const native = id => { const a = getPreset(id); for (const e of a.emitters) e.graph = null; return a; };
    for (const [name, asset] of [['campfire graph fallback', getPreset('campfire')], ['magic-aura graph fallback', getPreset('magic-aura')], ['campfire', native('campfire')], ['magic-aura', native('magic-aura')], ['beam', beam], ['big', big], ['big, context lost', big, true]]) {
      const lose = name.includes('lost'), a = await render(normalizeAsset(asset), 'gpu', lose), b = await render(normalizeAsset(asset), 'cpu', lose);
      let off = 0, lit = 0;
      for (let i = 0; i < a.pixels.length; i += 4) {
        if ([0, 1, 2].some(k => Math.abs(a.pixels[i + k] - b.pixels[i + k]) > 8)) off++;
        if (Math.abs(b.pixels[i] - 0x22) + Math.abs(b.pixels[i + 1] - 0x33) > 12) lit++;
      }
      out.push({ name, kinds: a.kinds, cpu: b.kinds, live: a.live, error: a.error, lit, off, url: a.url, reference: b.url });
    }
    return out;
  });
  for (const { url, reference, ...d } of drawn) {
    console.log('preview:', JSON.stringify(d));
    if (shots) for (const [kind, u] of [['gpu', url], ['cpu', reference]]) await (await import('node:fs/promises')).writeFile(path.join(shots, `${d.name.replace(/\W+/g, '-')}-${kind}.png`), Buffer.from(u.split(',')[1], 'base64'));
    assert.deepEqual(d.kinds, d.name.includes('lost') ? ['gpu', 'cpu', 'cpu'] : d.name.includes('fallback') ? ['cpu'] : ['gpu']);
    assert.equal(d.error, 0); assert.ok(d.lit > 200, 'something is drawn');
    assert.ok(d.off <= d.lit * .02, `${d.name}: ${d.off} of ${d.lit} pixels differ`);
  }

  const bench = await page.evaluate(() => {
    const gl = context(), rows = [], median = ms => ms.sort((a, b) => a - b)[ms.length >> 1];
    const run = (s, after) => { const ms = []; for (let i = 0; i < 40; i++) { const t = performance.now(); s.step(1 / 60); after(s); if (i > 9) ms.push(performance.now() - t); } s.dispose(); return +median(ms).toFixed(2); };
    const byte = new Uint8Array(4);
    for (const [label, types] of [['gravity, drag', ['gravity', 'drag']], ['gravity, drag, turbulence, vortex', ['gravity', 'drag', 'turbulence', 'vortex']]]) for (const n of [500, 2000, 4096, 10000, 25000]) {
      const fx = { emitters: [{ id: 'a', max: n, shape: { type: 'sphere' }, duration: 60, spawn: { rate: 0, bursts: [{ time: 0, count: n }] }, init: { lifetime: [60, 60] }, forces: types.map(type => ({ type })) }] };
      const g = () => gpu.createBackend(fx, { gl, createSimulation: sim.createSimulation, preferred: 'gpu' });
      rows.push({ label, n, cpu: run(sim.createSimulation(fx, {}), () => {}), gpuRead: run(g(), s => s.emitters[0].pool.count),
        gpuStep: run(g(), s => { gl.bindBuffer(gl.COPY_READ_BUFFER, s.emitters[0].gpu.buffer); gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, byte); gl.bindBuffer(gl.COPY_READ_BUFFER, null); }) });
    }
    return rows;
  });
  console.log(`benchmark on ${caps.renderer} (software GL: ${caps.software}); ms per tick: CPU | GPU with pool read | GPU step alone, waited for`);
  for (const r of bench) console.log(`${r.label}, ${r.n}: ${r.cpu} | ${r.gpuRead} | ${r.gpuStep}`);
  const auto = await page.evaluate(async () => {
    const gl = context(), { normalizeAsset } = await import('./js/vfx-contract.mjs'), asset = normalizeAsset({ emitters: [{ id: 'a', max: 10000, forces: [{ type: 'turbulence' }] }] });
    const options = { gl, createSimulation: sim.createSimulation };
    return { trial: gpu.timeBackends(asset, options), reason: gpu.createBackend(asset, options).reason, error: gl.getError() };
  });
  console.log('auto:', JSON.stringify(auto));
  assert.ok(auto.trial.cpu >= 0 && auto.trial.gpu > 0 && auto.error === 0);
  if (caps.software) assert.match(auto.reason, /software/);
  const lines = errors.filter(e => /pageerror|INVALID|GL_|shader/i.test(e));
  console.log('console:', lines.length ? lines : 'no GL or page errors');
  // three.js deletes objects of the lost context after a restore, with either backend.
  assert.deepEqual(lines.filter(e => !/does not belong to this context/.test(e)), []);
  console.log('PASS');
} finally { await close(); }
