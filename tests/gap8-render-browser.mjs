// Real-shader checks, not part of `npm test`: node tests/gap8-render-browser.mjs [screenshot-folder]
// Needs three.js vendored, Playwright (PLAYWRIGHT=/path/to/playwright) and Chromium with WebGL2 (CHROMIUM=/path/to/chrome if not Playwright's own).
// Scenes use the viewport's own colour settings; pixels are read back from the canvas.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const assets = path.resolve(import.meta.dirname, '../app/src/main/assets'), shots = process.argv[2];
const host = `import * as THREE from './vendor/three/build/three.module.js';
import { normalizeEmitter, normalizeAsset, createPool } from './js/vfx-contract.mjs';
import { createVfxRenderer, createSceneDepth, createSceneColor } from './js/vfx-render.mjs';
import { createMaterialTextures, normalizeMaterial, evaluateMaterial, dissolveMask, generateTexture, VFX_MATERIAL_GLSL } from './js/vfx-materials.mjs';
import { createRuntime, effectBounds } from './js/vfx-runtime.mjs';
import { createBackend } from './js/vfx-gpu.mjs';
import { compileGraph } from './js/vfx-graph.mjs';
import { createSimulation } from './js/vfx-sim.mjs';
import { getPreset, VFX_PRESETS } from './js/vfx-presets.mjs';
const W = 256, canvas = document.querySelector('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
renderer.setSize(W, W, false);
let nextId = 1;
const H = window.H = { THREE, renderer, W, getPreset, compileGraph, createBackend, createSimulation, normalizeAsset, createVfxRenderer, VFX_PRESETS, createMaterialTextures, normalizeMaterial, evaluateMaterial, dissolveMask, generateTexture,
  // defs: [{ ...emitter, at: [[x, y, z, extras]] }]. Each particle is placed by hand, so nothing here depends on the simulation.
  stage({ emitters, materials = [], eye = [0, 0, 5], target = [0, 0, 0], background = 0x000000, near = .1, far = 100, ortho = false, solids = [], depth = true, screen = false }) {
    const scene = new THREE.Scene(); scene.background = new THREE.Color(background);
    const camera = ortho ? new THREE.OrthographicCamera(-2, 2, 2, -2, near, far) : new THREE.PerspectiveCamera(42, 1, near, far);
    const look = (e, t = target) => { camera.position.set(...e); camera.lookAt(...t); camera.updateMatrixWorld(); };
    look(eye);
    for (const s of solids) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...s.size), new THREE.MeshBasicMaterial({ color: s.color ?? 0x0000ff, transparent: s.transparent === true, opacity: s.opacity ?? 1 }));
      mesh.position.set(...s.at); if (s.rotation) mesh.rotation.set(...s.rotation); scene.add(mesh);
    }
    const looks = new Map(materials.map(m => [m.id, createMaterialTextures(THREE, normalizeMaterial(m), m.sheets)]));
    const fx = createVfxRenderer({ THREE, scene, materials: { glsl: VFX_MATERIAL_GLSL, get: id => looks.get(id) ?? null } });
    const sceneDepth = depth ? createSceneDepth({ THREE, renderer, width: W, height: W }) : null;
    fx.setSize(W, W); fx.setDepthTexture(sceneDepth?.texture ?? null);
    const screenPass = screen ? createSceneColor({ THREE, renderer, width: W, height: W }) : null;
    const sim = { time: 0, emitters: emitters.map(({ at = [], ...d }, i) => {
      const def = normalizeEmitter({ id: 'e' + i, max: Math.max(1, at.length), over: { alpha: [[0, 1], [1, 1]] }, ...d }), pool = createPool(def.max), e = { def, pool, put(x, y, z, o = {}) {
        const k = pool.spawn(); pool.position.set([x, y, z], k * 3); pool.velocity.set(o.velocity ?? [0, 0, 0], k * 3); pool.age[k] = o.age ?? 0; pool.life[k] = 1;
        pool.size[k] = o.size ?? 1; pool.rotation[k] = o.rotation ?? 0; pool.color.set(o.color ?? [1, 1, 1, 1], k * 4); pool.id[k] = o.id ?? nextId++; return k; } };
      at.forEach(p => e.put(...p)); return e; }) };
    return { scene, camera, look, fx, sim, draw(time = 0) { fx.sync(sim, camera, time); if (sceneDepth && fx.stats().needsDepth) sceneDepth.render(scene, camera, [fx.root]); if (screenPass && fx.stats().needsSceneColor) { screenPass.render(scene, camera, [fx.root]); fx.setSceneColor(screenPass.texture); } renderer.render(scene, camera); return H.read(); },
      dispose() { fx.dispose(); sceneDepth?.dispose(); screenPass?.dispose(); looks.forEach(l => l.dispose()); } };
  },
  // Rows run from the top.
  read(w = renderer.domElement.width, h = renderer.domElement.height) { const gl = renderer.getContext(), d = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d);
    return { px: (x, y) => [...d.subarray(((h - 1 - y) * w + x) * 4, ((h - 1 - y) * w + x) * 4 + 3)], w, h, d }; },
  // One preset as the app shows it, after t seconds.
  async preset(id, t, { w = 390, h = 500, quality = 'medium', view = [6, 5, 7], close = 1 } = {}) {
    renderer.setSize(w, h, false);
    const asset = normalizeAsset(getPreset(id)), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, w / h, .001, 10000), { center, radius } = effectBounds(asset);
    scene.background = new THREE.Color(0x11181b); const grid = new THREE.GridHelper(10, 20, 0x3a7461, 0x293b36); grid.position.y = -.001; scene.add(grid);
    camera.position.set(...view).normalize().multiplyScalar(radius / Math.sin(camera.fov * Math.PI / 360) / Math.min(1, camera.aspect) * .9 / close).add(new THREE.Vector3(...center)); camera.lookAt(...center);
    const run = createRuntime({ THREE, scene, camera, renderer, asset, quality });
    const target = Math.round(t * 60) / 60, start = performance.now();
    while (run.player.time + 1e-7 < target) {
      if (performance.now() - start > 60000) throw Error('Preset worker did not advance to ' + target);
      run.frame(1 / 60);
      if (asset.volumes.length) await new Promise(resolve => setTimeout(resolve, 4));
    }
    renderer.render(scene, camera); const url = canvas.toDataURL(), stats = run.stats(); run.dispose(); renderer.setSize(W, W, false); return { url, stats };
  },
  runtime: ({scene,camera,asset}) => createRuntime({THREE,scene,camera,renderer,asset:normalizeAsset(asset)}),
  play: ({ scene, camera, id }) => createRuntime({ THREE, scene, camera, renderer, asset: normalizeAsset(getPreset(id)) }),
  leaks: () => ({ ...renderer.info.memory })
};
window.ready = true;`;
const server = createServer(async (q, r) => {
  const name = q.url.slice(1);
  try {
    const body = name === '' ? '<!doctype html><meta charset="utf-8"><canvas></canvas><script type="module" src="/host.mjs"></script>' : name === 'host.mjs' ? host : await readFile(path.join(assets, path.normalize('/' + name)));
    r.writeHead(200, { 'content-type': { '.mjs': 'text/javascript', '.js': 'text/javascript' }[path.extname(name)] ?? 'text/html' }).end(body);
  } catch { r.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(ok => server.once('listening', ok));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage(), problems = [];
page.on('console', m => ['error', 'warning'].includes(m.type()) && !/favicon|404|ReadPixels/.test(m.text()) && problems.push(m.text().slice(0, 1500)));
page.on('pageerror', e => problems.push(String(e)));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.ready, null, { timeout: 20000 });
const save = (name, url) => shots && writeFile(path.join(shots, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));

if (process.env.PRESETS) for (const spec of process.env.PRESETS.split(',')) {
  const [id, t, close = 1] = spec.split(':'), { url, stats } = await page.evaluate(([i, s, close]) => H.preset(i, s, { close }), [id, +t, +close]);
  await save(`${process.env.TAG ?? ''}${id}-${t}`, url); console.log(id, t, stats.drawCalls, stats.instances);
}

const failed = [];
async function check(name, run, arg) {
  if (process.env.VFX_CHECK && !name.includes(process.env.VFX_CHECK)) return;
  problems.length = 0;
  try {
    const result = await page.evaluate(run, arg), { url, ...facts } = result;
    if (url) await save(name.split(':')[0].replace(/\W+/g, '-'), url);
    for (const [what, ok] of Object.entries(facts.ok ?? {})) assert.ok(ok, what);
    if (name.includes('native additive') || name.includes('native graph alpha')) {
      const probeWarnings = problems.filter(p => /READ-usage buffer was read back without waiting on a fence/.test(p));
      if (probeWarnings.length === 1) {
        console.log('     capability probe:', probeWarnings[0]);
        problems.splice(problems.indexOf(probeWarnings[0]), 1);
      }
    }
    assert.deepEqual(problems, [], 'console');
    console.log('ok   ' + name + (facts.note ? '  ' + JSON.stringify(facts.note) : ''));
  } catch (error) { failed.push(name); console.log('FAIL ' + name + '\n     ' + error.message.slice(0, 900)); }
}
if (!process.env.PRESETS) {
  await check('G8.16 occlusion: every mode is hidden exactly where a solid box is in the way, from 24 cameras', () => {
    const { THREE } = H, ok = {}, note = {};
    const spots = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0]], size = .24;
    for (const mode of ['billboard', 'mesh', 'trail', 'ribbon', 'beam']) {
      // One emitter per spot, so that ribbons do not join them.
      const s = H.stage({ solids: [{ size: [1, 1, 1], at: [0, 0, 0] }], emitters: spots.map(p => ({ render: { mode, mesh: 'sphere', trailLength: 4 }, transform: { position: [p[0], p[1] - .1, p[2]] },
        at: mode === 'trail' ? [[...p, { size, age: .1, velocity: [0, .8, 0] }]] : [[p[0], p[1] + .1, p[2], { size }], [p[0], p[1] - .1, p[2], { size }]] })) });
      let wrong = 0, hidden = 0, shown = 0;
      for (let a = 0; a < 8; a++) for (const y of [-1.5, .6, 3]) {
        const eye = [Math.sin(a * Math.PI / 4 + .1) * 5, y, Math.cos(a * Math.PI / 4 + .1) * 5]; s.look(eye); const shot = s.draw();
        for (const p of spots) {
          // Particle fragments sit on or beside the centre; skip the sight lines that only graze the box.
          const at = new THREE.Vector3(...p).add(new THREE.Vector3(0, mode === 'trail' ? -.02 : mode === 'billboard' || mode === 'mesh' ? .1 : 0, 0)), from = new THREE.Vector3(...eye), ray = at.clone().sub(from), length = ray.length(); ray.normalize();
          const hit = half => { const t = new THREE.Ray(from, ray).intersectBox(new THREE.Box3(new THREE.Vector3(-half, -half, -half), new THREE.Vector3(half, half, half)), new THREE.Vector3()); return !!t && t.distanceTo(from) < length; };
          if (hit(.42) !== hit(.6)) continue;
          const v = at.clone().project(s.camera), [r, g] = shot.px(Math.floor((v.x + 1) / 2 * H.W), Math.floor((1 - v.y) / 2 * H.W)), seen = r > 60 && g > 60;
          if (seen === hit(.5)) wrong++; hit(.5) ? hidden++ : shown++;
        }
      }
      ok[`${mode}: ${wrong} wrong of ${hidden} hidden and ${shown} shown`] = wrong === 0 && hidden > 5 && shown > 20; note[mode] = [hidden, shown];
      if (mode === 'billboard') { s.look([2, 2, 4]); s.draw(); }
      s.dispose();
    }
    return { ok, note };
  });
  await check('G8.16 soft particles: brightness follows the gap to the surface, in perspective, orthographic and the viewport depth range', () => {
    const ok = {}, note = {};
    for (const [name, camera] of Object.entries({ perspective: {}, ortho: { ortho: true }, viewport: { near: .001, far: 10000 }, distant: { near: .001, far: 10000, eye: [0, 0, 20] } })) {
      const level = (z, soft) => { const s = H.stage({ ...camera, background: 0, solids: [{ size: [8, 8, 1], at: [0, 0, -.5], color: 0 }], emitters: [{ render: { soft }, at: [[0, 0, z, { size: 2 }]] }] }); s.draw(); const v = s.draw().px(128, 128)[0]; s.dispose(); return v; };
      const full = level(1, 0), got = [-.1, .1, .25, .4, .6].map(z => level(z, .5) / full), want = [0, .2, .5, .8, 1];
      note[name] = got.map(v => +v.toFixed(2)); ok[`${name} ${got}`] = full > 100 && got.every((v, i) => Math.abs(v - want[i]) < (name === 'distant' ? .06 : .02));
    }
    return { ok, note };
  });
  await check('G8.16 intersection: a sprite cutting through a slanted wall has a hard line without softness and a ramp with it, from three angles', () => {
    const ok = {}, note = [];
    for (const x of [-3, 0, 3]) {
      const step = soft => { const s = H.stage({ eye: [x, 1, 5], solids: [{ size: [16, 16, .2], at: [0, 0, 0], rotation: [0, .2, 0], color: 0 }], emitters: [{ render: { soft }, at: [[0, 0, 0, { size: 3 }]] }] });
        s.draw(); const shot = s.draw(); let most = 0; for (let i = 1; i < 256; i++) most = Math.max(most, Math.abs(shot.px(i, 128)[0] - shot.px(i - 1, 128)[0])); s.dispose(); return most; };
      const hard = step(0), soft = step(.6); note.push([hard, soft]); ok[`${x}: ${hard} ${soft}`] = hard > 80 && soft < 25;
    }
    return { ok, note };
  });
  await check('G8.16 see-through objects neither fade nor hide particles in the depth pass', () => {
    const s = H.stage({ solids: [{ size: [8, 8, .1], at: [0, 0, -.1], transparent: true, opacity: 0 }], emitters: [{ render: { soft: 1 }, at: [[0, 0, .05, { size: 2 }]] }] }); s.draw(); const v = s.draw().px(128, 128)[0]; s.dispose();
    return { ok: { ['brightness ' + v]: v > 150 } };
  });

  await check('G8.16 alpha-tested opaque card leaves holes in soft-particle depth', () => {
    const {THREE}=H, s=H.stage({ solids:[{size:[5,5,.2],at:[0,0,-.2],color:0}], emitters:[{render:{soft:.5},at:[[0,0,0,{size:3}]]}] });
    const wall=s.scene.children[0], pixels=new Uint8Array([0,0,0,255, 255,255,255,255]), mask=new THREE.DataTexture(pixels,2,1);
    mask.magFilter=mask.minFilter=THREE.NearestFilter;mask.needsUpdate=true;
    wall.material.alphaMap=mask;wall.material.alphaTest=.5;wall.material.needsUpdate=true;
    const shot=s.draw(), a=shot.px(114,128)[0], b=shot.px(142,128)[0];
    s.dispose(); wall.geometry.dispose();wall.material.dispose();mask.dispose();
    return {ok:{['visible hole / faded solid '+a+'/'+b]:a>150&&b<a*.5},note:[a,b]};
  });
  await check('G8.16 the playing effect: a wall in front hides all of a preset, and with the wall behind the preset still shows', async () => {
    const { THREE } = H, ok = {}, count = async (id, wallAt) => { const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, 1, .001, 10000); scene.background = new THREE.Color(0); camera.position.set(0, 1, 9); camera.lookAt(0, 1, 0);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(60, 60, .1), new THREE.MeshBasicMaterial({ color: 0 })); wall.position.z = wallAt; scene.add(wall); const run = H.play({ scene, camera, id }); let soft = false;
      for (let i = 0; i < 40; i++) { run.frame(1 / 60); await new Promise(r => setTimeout(r, 30)); } soft = run.stats().needsDepth; H.renderer.render(scene, camera); const d = H.read(); run.dispose(); wall.geometry.dispose(); let n = 0; for (let i = 0; i < d.d.length; i += 4) if (d.d[i] + d.d[i + 1] + d.d[i + 2] > 12) n++; return [n, soft]; };
    for (const id of ['campfire', 'electric-arcs', 'projectile-trail', 'combat-combo']) { const front = await count(id, 7), behind = await count(id, -20); ok[`${id} ${front} ${behind}`] = front[0] === 0 && behind[0] > 50; }
    return { ok };
  });
  await check('G8.16 regression picture: pillars, soft smoke and a ribbon from four cameras', () => {
    const { THREE } = H, c = document.createElement('canvas'); c.width = 1024; c.height = 256; const ctx = c.getContext('2d'), ring = Array.from({ length: 40 }, (_, i) => [Math.cos(i / 40 * 6.4) * 1.3, .1 + i * .02, Math.sin(i / 40 * 6.4) * 1.3, { size: .12, color: [1, .5, .1, 1] }]);
    const s = H.stage({ background: 0x203040, solids: [[-1, 0], [1, 0], [0, 1], [0, -1]].map(([x, z]) => ({ size: [.4, 2, .4], at: [x, 0, z], color: 0x3a7461 })).concat({ size: [6, .1, 6], at: [0, -1, 0], color: 0x555555 }),
      materials: [{ id: 'm', texture: { type: 'smoke' } }], emitters: [{ render: { soft: .4, sort: true, material: 'm' }, at: Array.from({ length: 30 }, (_, i) => [Math.sin(i * 5) * 1.4, -.8 + (i % 5) * .15, Math.cos(i * 3) * 1.4, { size: 1, rotation: i, color: [.9, .9, 1, .5] }]) }, { render: { mode: 'ribbon', blend: 'additive', emissive: 6 }, at: ring }] }); s.draw();
    [[0, 1, 6], [4, 1.5, 4], [6, .2, 0], [1, 6, 1.5]].forEach((eye, i) => { s.look(eye); s.draw(); ctx.drawImage(H.renderer.domElement, i * 256, 0); }); s.dispose(); return { url: c.toDataURL() };
  });
  await check('G8.17 blending: alpha covers, additive adds, premultiplied does either, in measured amounts', () => {
    const ok = {}, note = {}, bg = 0x404040, flat = blend => ({ id: 'm', blend, texture: { type: 'white', size: 32 } });
    const px = (blend, alpha, background, tint = [1, .2, .2]) => { const s = H.stage({ background, materials: [flat(blend)], emitters: [{ render: { blend, material: 'm' }, at: [[0, 0, 0, { size: 2, color: [...tint, alpha] }]] }] }); const v = s.draw().px(128, 128); s.dispose(); return v; };
    const near = (a, b, e = 2) => a.every((v, i) => Math.abs(v - b[i]) <= e);
    for (const blend of ['alpha', 'premultiplied']) { const full = px(blend, 1, bg), half = px(blend, .5, bg), want = full.map(v => v * .5 + 64 * .5); note[blend] = [full, half]; ok[`${blend} ${full} ${half}`] = near(half, want); }
    const alone = px('additive', .5, 0), over = px('additive', .5, bg); note.additive = [alone, over]; ok[`additive ${alone} ${over}`] = near(over, alone.map(v => Math.min(255, v + 64)));
    return { ok, note };
  });
  await check('G8.17 premultiplied source with partial texture opacity receives tone curve in straight colour', () => {
    const px=blend=>{const s=H.stage({background:0x404040,materials:[{id:'m',blend,alpha:.25,tint:[.7,.2,.1],texture:{type:'white',size:32}}],emitters:[{render:{blend,material:'m'},at:[[0,0,0,{size:2}]]}]});
      const p=s.draw().px(128,128);s.dispose();return p;};
    const a=px('alpha'),b=px('premultiplied');
    return {ok:{['alpha / premult '+a+'/'+b]:a.every((v,i)=>Math.abs(v-b[i])<3)},note:[a,b]};
  });
  await check('G8.17 hot additive colour keeps its hue where it is thin instead of turning grey', () => {
    const s = H.stage({ emitters: [{ render: { blend: 'additive', emissive: 14 }, at: [[0, 0, 0, { size: 3, color: [.5, .8, 1, 1] }]] }] }), shot = s.draw(); let core = shot.px(128, 128), best = 0;
    for (let x = 128; x < 256; x++) { const [r, , b] = shot.px(x, 128); if (b > 60) best = Math.max(best, (b - r) / b); } s.dispose();
    return { ok: { ['core ' + core]: core.every(v => v > 235), ['rim saturation ' + best]: best > .35 }, note: { core, rim: +best.toFixed(2) } };
  });
  await check('G8.17 sorting: the nearer particle wins from both sides, in any spawn order, within and between emitters', () => {
    const ok = {}, red = { size: 1.5, color: [1, 0, 0, 1] }, green = { size: 1.5, color: [0, 1, 0, 1] };
    for (const flip of [0, 1]) for (const split of [0, 1]) {
      const two = [[0, 0, 1, red], [0, 0, -1, green]]; if (flip) two.reverse();
      const materials = [{ id: 'm', texture: { type: 'white', size: 32 } }], render = { material: 'm', sort: true };
      const s = H.stage({ materials, emitters: split ? two.map(p => ({ render, at: [p] })) : [{ render, at: two }] });
      const front = s.draw().px(128, 128); s.look([0, 0, -5]); const back = s.draw().px(128, 128); s.dispose();
      ok[`${flip}${split} ${front} ${back}`] = front[0] > front[1] + 60 && back[1] > back[0] + 60;
    }
    return { ok };
  });
  await check('G8.17 emissive raises brightness; lit spheres are bright on the light side and dark on the other', () => {
    const at = [[0, 0, 0, { size: 2, color: [.3, .3, .3, 1] }]], one = render => { const s = H.stage({ emitters: [{ render: { mode: 'mesh', mesh: 'sphere', ...render }, at }] }); s.fx.setLight({ direction: [1, 0, 0] }); const d = s.draw(), v = [90, 128, 166].map(x => d.px(x, 128)[0]); s.dispose(); return v; };
    const plain = one({}), hot = one({ emissive: 10 }), lit = one({ lit: true });
    return { ok: { [`plain ${plain} hot ${hot}`]: hot[1] > plain[1] + 40, [`lit ${lit}`]: lit[2] > lit[0] + 40, 'plain is even': Math.abs(plain[0] - plain[2]) < 3 }, note: { plain, hot, lit } };
  });

  await check('G8.19 strips face the camera: the same width from every side, narrowing along a trail', () => {
    const ok = {}, note = {}, wide = (shot, y) => { let n = 0; for (let x = 0; x < 256; x++) if (shot.px(x, y)[0] > 40) n++; return n; };
    const materials = [{ id: 'm', texture: { type: 'white', size: 32 } }];
    for (const mode of ['ribbon', 'beam', 'trail']) {
      const s = H.stage({ materials, emitters: [{ render: { mode, material: 'm', trailLength: 16 }, transform: { position: [0, -1.5, 0] }, at: mode === 'trail' ? [[0, 1.2, 0, { size: .6, age: .5, velocity: [0, 5, 0] }]] : [[0, 1.5, 0, { size: .4 }], [0, -1, 0, { size: .4 }]] }] });
      const widths = [], tapers = [];
      for (let a = 0; a < 8; a++) { s.look([Math.sin(a * Math.PI / 4) * 5, 0, Math.cos(a * Math.PI / 4) * 5]); const shot = s.draw(); widths.push(wide(shot, 128)); tapers.push([70, 100, 128, 160, 185].map(y => wide(shot, y))); }
      note[mode] = [widths, tapers[0]]; ok[`${mode} ${widths}`] = Math.max(...widths) - Math.min(...widths) <= 1 && widths[0] > 8;
      if (mode === 'trail') ok['tapers ' + tapers[0]] = tapers[0].every((v, i, l) => !i || v < l[i - 1]);
      s.dispose();
    }
    return { ok, note };
  });
  await check('G8.19 a round sprite draws an unbroken line along a strip', () => {
    const ok = {}, note = {};
    for (const type of ['glow', 'spark']) for (const mode of ['ribbon', 'trail']) {
      const s = H.stage({ materials: [{ id: 'm', texture: { type } }], emitters: [{ render: { mode, material: 'm', blend: 'additive', emissive: 6, trailLength: 32 }, at: mode === 'trail' ? [[1.7, 0, 0, { size: .3, age: .9, velocity: [3.5, 0, 0] }]] : [[-1.7, 0, 0, { size: .3 }], [1.7, 0, 0, { size: .3 }]] }] }), shot = s.draw(), line = [];
      for (let x = 80; x < 200; x += 10) line.push(Math.max(...[126, 127, 128, 129].map(y => shot.px(x, y)[0]))); s.dispose(); note[type + mode] = Math.min(...line); ok[`${type} ${mode} ${line}`] = Math.min(...line) > 150;
    }
    return { ok, note };
  });
  await check('G8.19 a trail fades out after its particle dies', () => {
    const s = H.stage({ emitters: [{ max: 4, render: { mode: 'trail', trailLength: 20 }, at: [[-1.5, 0, 0, { size: .3 }]] }] }), e = s.sim.emitters[0], sum = d => { let n = 0; for (let i = 0; i < d.d.length; i += 4) n += d.d[i]; return n; }, light = [];
    for (let k = 0; k < 60; k++) { s.sim.time = k / 60; e.pool.position[0] = -1.5 + k * .05; s.draw(); }
    light.push(sum(s.draw())); e.pool.kill(0);
    for (let k = 60; k < 110; k++) { s.sim.time = k / 60; light.push(sum(s.draw())); } s.dispose();
    return { ok: { ['fades ' + light.map(Math.round)]: light[1] > light[0] * .6 && light.every((v, i) => !i || v <= light[i - 1] * 1.03) && light.at(-1) === 0 }, note: light.filter((v, i) => i % 6 === 0) };
  });
  await check('G8.19 trail opacity falls along its length and expires despite fewer redraws', () => {
    const s=H.stage({materials:[{id:'m',texture:{type:'white',size:32}}],emitters:[{render:{mode:'trail',trailLength:16,material:'m'},at:[[1,0,0,{age:.5,size:.6,velocity:[4,0,0]}]]}]});
    const shot=s.draw(), head=shot.px(187,128)[0], tail=shot.px(85,128)[0];
    s.sim.emitters[0].pool.kill(0);s.draw();s.sim.time=.6;const after=s.draw().px(128,128)[0];s.dispose();
    return {ok:{['head / tail '+head+'/'+tail]:head>tail&&head>100,'expired':after===0},note:[head,tail,after]};
  });
  await check('G8.10 specks far below a pixel stay visible and steady while they drift', () => {
    const s = H.stage({ emitters: [{ at: [[0, 0, 0, { size: .004 }]] }] }), all = []; for (let k = 0; k < 24; k++) { s.sim.emitters[0].pool.position.set([k * .0013, k * .0017, 0]); const d = s.draw(); let n = 0; for (let i = 0; i < d.d.length; i += 4) n += d.d[i]; all.push(n); } s.dispose();
    return { ok: { ['light ' + all]: Math.min(...all) > Math.max(...all) * .6 }, note: [Math.min(...all), Math.max(...all)] };
  });

  await check('G8.10 all shapes draw, in one draw call per emitter, and nothing off-screen is submitted', () => {
    const ok = {}, note = {}, count = 1000, at = Array.from({ length: count }, (_, i) => [(i % 40 - 20) / 14, (Math.floor(i / 40) - 12) / 9, -(i % 7) / 7, { size: .08, rotation: i }]);
    for (const [mode, mesh] of [['billboard', 'quad'], ['mesh', 'quad'], ['mesh', 'cube'], ['mesh', 'tetra'], ['mesh', 'sphere']]) {
      const s = H.stage({ emitters: [{ max: count, render: { mode, mesh, sort: true }, at }, { at: [[500, 0, 0]] }] }), shot = s.draw(), calls = H.renderer.info.render.calls; let lit = 0;
      for (let i = 0; i < shot.d.length; i += 4) if (shot.d[i] > 30) lit++;
      const inside = s.fx.stats(); s.look([0, 0, 5], [0, 0, 50]); s.draw(); const away = [H.renderer.info.render.calls, s.fx.stats().culled]; s.dispose();
      note[mode + '-' + mesh] = lit; ok[`${mode} ${mesh} calls ${calls} lit ${lit} away ${away}`] = calls === 1 && inside.culled === 1 && lit > 3000 && away[0] === 0 && away[1] === 2;
    }
    return { ok, note };
  });
  await check('G8.10 particles at the edge of the view are never culled while the camera turns', () => {
    const { THREE } = H, s = H.stage({ emitters: [{ at: [[0, 0, 0, { size: .5 }]] }] }); let wrong = 0, seen = 0;
    for (let k = -40; k <= 40; k++) { s.look([0, 0, 5], [k * .1, k * .03, 0]); const d = s.draw(); let any = false; for (let i = 0; i < d.d.length; i += 4) if (d.d[i] > 8) { any = true; break; }
      s.fx.root.children[0].visible = true; H.renderer.render(s.scene, s.camera); const f = H.read(); let truth = false; for (let i = 0; i < f.d.length; i += 4) if (f.d[i] > 8) { truth = true; break; } if (any !== truth) wrong++; if (any) seen++; } s.dispose();
    return { ok: { [`${wrong} wrong, ${seen} of 81 seen`]: !wrong && seen > 20 && seen < 81 } };
  });
  await check('G8.10 GPU objects: none are made per frame and none are left after disposal', () => {
    const before = H.leaks(), s = H.stage({ emitters: ['billboard', 'mesh', 'trail', 'ribbon', 'beam'].map(mode => ({ render: { mode, soft: .2 }, at: [[0, 0, 0, { age: .3, velocity: [1, 0, 0] }], [1, 0, 0]] })) });
    s.draw(); s.draw(); const during = H.leaks(), buffers = s.fx.stats().bufferBytes; for (let k = 0; k < 60; k++) s.draw(k / 60); const later = H.leaks(), same = s.fx.stats().bufferBytes === buffers; s.dispose(); const after = H.leaks();
    return { ok: { [JSON.stringify([before, during, later, after])]: same && later.geometries === during.geometries && later.textures === during.textures && after.geometries === before.geometries && after.textures === before.textures }, note: { during, after } };
  });
  await check('G8.10 cost of sync() for 1k to 25k sorted particles (CPU part; the picture is drawn by a software GPU here)', () => {
    const note = {};
    for (const n of [1000, 5000, 10000, 25000]) { const s = H.stage({ depth: false, emitters: [{ max: n, render: { sort: true }, at: Array.from({ length: n }, (_, i) => [Math.sin(i * 12.9) * 1.5, Math.sin(i * 78.2) * 1.5, Math.sin(i * 37.7), { size: .02 }]) }] }), times = []; s.draw();
      for (let k = 0; k < 30; k++) { const t = performance.now(); s.fx.sync(s.sim, s.camera, k / 60); times.push(performance.now() - t); } times.sort((a, b) => a - b); note[n] = { median: +times[15].toFixed(1), p95: +times[28].toFixed(1) }; s.dispose(); }
    return { note };
  });

  // Materials: no tone mapping, black background, one sprite filling the picture; the CPU evaluateMaterial() is the reference.
  await page.evaluate(() => {
    const { THREE } = H, srgb = v => 255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055);
    H.show = (def, { age = 0, time = 0, sheets = {}, blend = 'alpha', id = 0, background = 0 } = {}) => { H.renderer.toneMapping = THREE.NoToneMapping; const m = { ...def, sheets };
      const s = H.stage({ ortho: true, background, materials: [m], emitters: [{ render: { material: def.id, blend }, at: [[0, 0, 0, { size: 4, age, id }]] }] }), d = s.draw(time); s.dispose(); H.renderer.toneMapping = THREE.ACESFilmicToneMapping; return d; };
    H.srgb = srgb; H.rand = id => id * .6180339887 % 1;
    // Cell i of a cols by rows sheet is a flat grey that names it.
    H.sheet = (cols, rows, paint, n = 16) => { const width = cols * n, height = rows * n, rgba = new Uint8ClampedArray(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(paint(Math.floor(y / n) * cols + Math.floor(x / n), x / width, y / height), (y * width + x) * 4); return { width, height, rgba, cols, rows, colorSpace: 'linear' }; };
  });
  await check('G8.18 flipbooks: the shader shows the same frame and frame mix as evaluateMaterial, by age, looped and random', () => {
    let worst = 0, n = 0; const level = i => (i + 1) * 20, sheets = { s: H.sheet(4, 3, i => [level(i), 0, 0, 255]) };
    for (const [mode, blend] of [['life', true], ['life', false], ['loop', true], ['random', false]]) { const def = { id: 'm', texture: { type: 'sheet', sheet: 's' }, flipbook: { cols: 4, rows: 3, frames: 11, mode, blend, fps: 7, cycles: 2, randomStart: true } };
      for (let k = 0; k < 13; k++) { const age = k / 13, time = k * .37, id = k * 3 + 1, e = H.evaluateMaterial(def, age, time, H.rand(id)), cell = r => Math.round((1 - r[1]) * 3 - 1) * 4 + Math.round(r[0] * 4);
        const want = H.srgb((level(cell(e.uvRect)) * (1 - e.frameMix) + level(cell(e.uvNext)) * e.frameMix) / 255), got = H.show(def, { age, time, id, sheets }).px(128, 128)[0]; worst = Math.max(worst, Math.abs(got - want)); n++; } }
    return { ok: { ['worst ' + worst]: worst < 2.5 }, note: { frames: n, worst: +worst.toFixed(1) } };
  });
  await check('G8.18 the picture is upright, unmirrored, and flipbook cells do not bleed into each other', () => {
    const corner = H.show({ id: 'm', texture: { type: 'sheet', sheet: 's' } }, { sheets: { s: H.sheet(1, 1, (i, u, v) => [u < .5 ? 255 : 0, v < .5 ? 255 : 0, 0, 255], 64) } }), tl = corner.px(40, 40), br = corner.px(215, 215);
    const cell = H.show({ id: 'm', texture: { type: 'sheet', sheet: 's' }, flipbook: { cols: 2, rows: 2, mode: 'life', blend: false } }, { sheets: { s: H.sheet(2, 2, i => i ? [0, 255, 0, 255] : [255, 0, 0, 255]) } }); let green = 0; for (let i = 0; i < cell.d.length; i += 4) green = Math.max(green, cell.d[i + 1]);
    return { ok: { [`corners ${tl} / ${br}`]: tl[0] > 200 && tl[1] > 200 && br[0] < 50 && br[1] < 50, ['bleed ' + green]: green < 3 } };
  });
  await check('G8.18 UV scroll, scale and offset move the picture by the evaluated amount', () => {
    let worst = 0; const sheets = { s: H.sheet(1, 1, (i, u) => [Math.round(127.5 + 127.5 * Math.cos(u * 2 * Math.PI)), 0, 0, 255], 256) };
    for (const [scale, offset, scroll, time] of [[[1, 1], [.25, 0], [0, 0], 0], [[1, 1], [0, 0], [.3, 0], 1.7], [[2, 1], [.1, 0], [-.45, 0], 2.2]]) { const def = { id: 'm', texture: { type: 'sheet', sheet: 's' }, uv: { scale, offset, scroll } }, e = H.evaluateMaterial(def, 0, time), d = H.show(def, { time, sheets });
      for (let x = 20; x < 240; x += 11) worst = Math.max(worst, Math.abs((d.px(x, 128)[0] / 255) ** 2.2 - (.5 + .5 * Math.cos(2 * Math.PI * ((x + .5) / 256 * scale[0] + e.uvScroll[0]))))); }
    return { ok: { ['worst ' + worst]: worst < .04 }, note: { worst: +worst.toFixed(3) } };
  });
  await check('G8.18 lifetime gradient, tint, alpha and glow match evaluateMaterial', () => {
    let worst = 0; const def = { id: 'm', tint: [.5, 1, .8], alpha: .9, texture: { type: 'white', size: 32 }, over: { color: [[0, 1, .2, 0], [.5, 0, .6, .3], [1, .1, .1, 1]], alpha: [[0, .3], [.5, 1], [1, .4]], emissive: [[0, 0], [1, .5]] } };
    for (let k = 0; k <= 10; k++) { const age = k / 10 * .999, e = H.evaluateMaterial(def, age), p = H.show(def, { age }).px(128, 128); e.tint.forEach((c, i) => { worst = Math.max(worst, Math.abs(p[i] - Math.min(255, H.srgb(c * (1 + e.emissive)) * e.alpha))); }); }
    const ramp = H.show({ id: 'm', texture: { type: 'sheet', sheet: 's' }, ramp: [[0, 0, 0, 1], [1, 1, 0, 0]] }, { sheets: { s: H.sheet(1, 1, (i, u) => { const g = Math.round(u * 255); return [g, g, g, 255]; }, 64) } }), a = ramp.px(10, 128), b = ramp.px(245, 128);
    return { ok: { ['worst ' + worst]: worst < 4, [`ramp ${a} ${b}`]: a[2] > 200 && a[0] < 80 && b[0] > 200 && b[2] < 80 }, note: { worst: +worst.toFixed(1) } };
  });
  await check('G8.18 dissolve only ever removes more, is whole at 0 and gone at 1, and glows at its edge', () => {
    const def = { id: 'm', texture: { type: 'white', size: 32 }, dissolve: { edge: .08, scale: 6, color: [0, 1, 0] }, over: { color: [[0, 1, 0, 0], [1, 1, 0, 0]], dissolve: [[0, 0], [1, 1]] } }, cover = [], rim = []; let grew = 0, last = null;
    for (let k = 0; k <= 10; k++) { const d = H.show(def, { age: k / 10 }); let n = 0, g = 0; for (let i = 0; i < d.d.length; i += 4) { if (d.d[i] > 40) n++; if (d.d[i + 1] > 40) g++; if (last && d.d[i] > last[i] + 2) grew++; } last = d.d; cover.push(+(n / 65536).toFixed(2)); rim.push(+(g / 65536).toFixed(2)); }
    return { ok: { ['cover ' + cover]: cover[0] === 1 && cover[10] === 0 && cover[5] > .1 && cover[5] < .9 && !grew, ['rim ' + rim]: rim[0] === 0 && rim[5] > .02 }, note: { cover, rim } };
  });
  await check('G8.18 distortion bends the picture by age and strength, moves with time, and is off at zero', () => {
    const def = (strength, over) => ({ id: 'm', texture: { type: 'cells', scale: 4 }, distortion: { strength, scale: 4, speed: 1 }, over }), diff = (a, b) => { let n = 0; for (let i = 0; i < a.d.length; i += 4) n += Math.abs(a.d[i] - b.d[i]); return n / 65536; };
    const still = H.show(def(0)), small = H.show(def(.1)), big = H.show(def(.5)), moved = H.show(def(.5), { time: .8 }), young = H.show(def(.5, { distortion: [[0, 0], [1, 1]] }), { age: 0 }), off = diff(still, H.show(def(0), { time: 3 })), v = [diff(still, small), diff(still, big), diff(big, moved), diff(still, young)];
    return { ok: { [`${v} ${off}`]: v[0] > 1 && v[1] > v[0] && v[2] > 1 && v[3] < .01 && off === 0 }, note: v.map(x => +x.toFixed(1)) };
  });
  await check('G8.18 screen distortion bends actual scene colors with zero-strength identity and no feedback', () => {
    const solids = Array.from({length: 16}, (_,i) => ({size:[.25,4,.1],at:[i*.25-1.875,0,-1],color:i%2 ? 0x10dd40:0xdd1020}));
    const stage = (strength, withFx = true, screen = true) => H.stage({ortho:true, screen, solids, materials:[{id:'m',texture:{type:'white',size:32},distortion:{mode:'screen',strength,scale:3,speed:1}}],
      emitters: withFx ? [{render:{material:'m'},at:[[0,0,0,{size:2.5,id:12}]]}] : []});
    const without = stage(0,false), baseline=without.draw().d; without.dispose();
    const a = stage(0), same=a.draw().d; a.dispose();
    const b = stage(.8), bent=b.draw(.2).d, stable=b.draw(.2).d, moved=b.draw(1.3).d; b.dispose();
    const count=(x,y,inside=true) => {let sum=0,n=0;for(let j=0;j<256;j++) for(let i=0;i<256;i++){if((i>=48&&i<208&&j>=48&&j<208)!==inside)continue;const k=(j*256+i)*4;sum+=Math.abs(x[k]-y[k])+Math.abs(x[k+1]-y[k+1]);n++;}return sum/n;};
    const v=[count(baseline,same),count(baseline,bent),count(bent,stable),count(bent,moved),count(baseline,bent,false)];
    return {ok:{identity:v[0]<3,'background moved':v[1]>20,'no feedback':v[2]<.01,'animates':v[3]>10,['outside unchanged '+v]:v[4]<3},note:v.map(x=>+x.toFixed(2))};
  });
  await check('G8.09 native graph alpha GPU readback parity',()=>{
    const asset=H.getPreset('campfire'), e=asset.emitters[0];e.collision.enabled=false;e.interaction.enabled=false;e.links=[];asset.emitters=[e];asset.volumes=[];asset.timeline={};
    const src=JSON.parse(JSON.stringify(asset)),gl=H.renderer.getContext(),opts={compile:H.compileGraph};
    const gpu=H.createBackend(src,{gl,createSimulation:H.createSimulation,preferred:'gpu',...opts}),cpu=H.createSimulation(src,opts);
    const worst=[];const sample=()=>{const a=gpu.emitters[0].pool,b=cpu.emitters[0].pool,ids=new Map(Array.from({length:a.count},(_,i)=>[a.id[i],a.color[i*4+3]]));let d=0;
      if(a.count!==b.count||b.count===0)throw Error('particle count mismatch');
      for(let i=0;i<b.count;i++)d=Math.max(d,Math.abs(ids.get(b.id[i])-b.color[i*4+3]));worst.push(d);};
    for(let i=0;i<40;i++){gpu.step(1/60);cpu.step(1/60);}sample();
    for(const sim of [gpu,cpu])sim.setParameter(asset.parameters[0].id,.27);
    for(let i=0;i<20;i++){gpu.step(1/60);cpu.step(1/60);}sample();
    for(const sim of [gpu,cpu])sim.seek(.5);sample();
    const reason=gpu.reason,err=gl.getError();gpu.dispose();cpu.dispose();
    return {ok:{'exact alpha':worst.every(x=>x<2e-5),'gpu':reason.includes('Transform feedback'),'GL':err===0},note:{worst,reason,err}};
  });
  await check('G8.09 native additive billboards draw directly from ping-pong GPU buffers', () => {
    const {THREE,renderer}=H,gl=renderer.getContext(),camera=new THREE.OrthographicCamera(-2,2,2,-2,.1,100);
    camera.position.set(0,0,5);camera.lookAt(0,0,0);
    const asset=H.normalizeAsset({emitters:[{id:'e',max:25000,shape:{type:'sphere',radius:1},spawn:{rate:0,bursts:[{time:0,count:25000}]},
      init:{size:[.009,.015],speed:[.1,.2],lifetime:[.3,.7],color:[1,.25,.1]},forces:[{type:'wind',vector:[0,.2,0]}],
      over:{size:[[0,1],[.4,2],[1,.25]],alpha:[[0,.2],[.3,.8],[1,0]],color:[[0,1,0,0],[.5,1,.4,.2],[1,.4,.7,.2]]},render:{blend:'additive',stretch:.2}}]});
    renderer.resetState();
    const cpu=H.createSimulation(asset,{}),gpu=H.createBackend(asset,{gl,createSimulation:H.createSimulation,preferred:'gpu'});
    const make=()=>{const scene=new THREE.Scene();scene.background=new THREE.Color(0);const fx=H.createVfxRenderer({THREE,scene});fx.setSize(256,256);return {scene,fx}};
    const a=make(),b=make(),render=(r,s)=>{r.fx.sync(s,camera);renderer.render(r.scene,camera);return H.read().d};
    const differences=[],frames=[],buffers=new Set(),cpuSync=[],gpuSync=[];let maxReadbacks=0;
    for(let i=0;i<44;i++){cpu.step(1/60);gpu.step(1/60); if([0,1,10,20,30,43].includes(i)){
      const startCpu=performance.now();a.fx.sync(cpu,camera);cpuSync.push(performance.now()-startCpu);
      const startGpu=performance.now();b.fx.sync(gpu,camera);gpuSync.push(performance.now()-startGpu);
      const x=render(a,cpu),y=render(b,gpu),d=x.reduce((n,v,k)=>n+Math.abs(v-y[k]),0)/x.length;
      differences.push(d);frames.push(b.fx.stats().nativeDrawCalls);
      if(gpu.emitters[0].gpu.live) buffers.add(b.fx.root.children[0].geometry.attributes.gPosAge.data.buffer);
      maxReadbacks=Math.max(maxReadbacks,gpu.stats().readbacks);
    }}
    const err=gl.getError(),live=gpu.stats().live; a.fx.dispose();b.fx.dispose();const retained=gl.isBuffer(gpu.emitters[0].gpu.buffer);gpu.dispose();cpu.dispose();
    return {ok:{'forced GPU':gpu.kind==='gpu','both native buffers':buffers.size===2,'actual live frames':frames.slice(0,-1).every(x=>x===1),'no readback':maxReadbacks===0,['pixel parity '+JSON.stringify({differences,frames,maxReadbacks,retained,err})]:Math.max(...differences)<2,'expired':live===0,'owner retained':retained,'GL ok':err===0},note:{differences,frames,maxReadbacks,retained,err,cpuSync,gpuSync}};
  });
  await check('G8.09 native additive falls back for transparent scene materials and resumes safely', () => {
    const {THREE,renderer}=H, gl=renderer.getContext(), camera=new THREE.OrthographicCamera(-2,2,2,-2,.1,100), scene=new THREE.Scene();
    camera.position.set(0,0,5);camera.lookAt(0,0,0);scene.background=new THREE.Color(0);
    const def=H.normalizeAsset({emitters:[{id:'e',max:200,spawn:{rate:0,bursts:[{time:0,count:200}]},init:{lifetime:[1,1],size:[.08,.08],speed:[0,0]},render:{blend:'additive'}}]});
    renderer.resetState();
    const sim=H.createBackend(def,{gl,createSimulation:H.createSimulation,preferred:'gpu'}), fx=H.createVfxRenderer({THREE,scene});
    const draw=()=>{sim.step(1/60);fx.sync(sim,camera);renderer.render(scene,camera);return [fx.stats().nativeDrawCalls,sim.stats().readbacks,gl.getError()]};
    fx.setSize(256,256);const a=draw();
    const glass=new THREE.Mesh(new THREE.BoxGeometry(.4,.4,.4),new THREE.MeshBasicMaterial({transparent:true,opacity:.4}));
    scene.add(glass);const b=draw();
    const retained=gl.isBuffer(sim.emitters[0].gpu.buffer);
    glass.visible=false;const c=draw();glass.visible=true;const d=draw();
    scene.remove(glass);glass.geometry.dispose();glass.material.dispose();const e=draw();
    fx.dispose();sim.dispose();
    return {ok:{'correct fallback':a[0]===1 && b[0]===0 && c[0]===1 && d[0]===0 && e[0]===1,
      'readback only when sorting needed':a[1]===0 && b[1]===1 && c[1]===1 && d[1]===2 && e[1]===2,
      'ownership after fallback':retained,'no errors':[a,b,c,d,e].every(x=>x[2]===0)},note:[a,b,c,d,e]};
  });
  await check('G8.09 native additive releases GPU geometries on context loss and renders CPU after restore', async () => {
    const {THREE}=H, renderer=new THREE.WebGLRenderer({preserveDrawingBuffer:true}),gl=renderer.getContext(),scene=new THREE.Scene();
    renderer.setSize(96,96);scene.background=new THREE.Color(0);
    const cam=new THREE.OrthographicCamera(-2,2,2,-2,.1,100);cam.position.set(0,0,5);cam.lookAt(0,0,0);
    const asset=H.normalizeAsset({emitters:[{id:'e',max:100,spawn:{rate:0,bursts:[{time:0,count:100}]},init:{size:[.1,.1],lifetime:[4,4],speed:[0,0]},render:{blend:'additive'}}]});
    const sim=H.createBackend(asset,{gl,createSimulation:H.createSimulation,preferred:'gpu'}),fx=H.createVfxRenderer({THREE,scene});fx.setSize(96,96);
    const frame=()=>{sim.step(1/60);fx.sync(sim,cam);renderer.render(scene,cam);return [sim.kind,fx.stats().nativeDrawCalls]};
    const before=frame(), ext=gl.getExtension('WEBGL_lose_context');
    const lost=new Promise(resolve=>gl.canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();resolve()},{once:true}));
    const restored=new Promise(resolve=>gl.canvas.addEventListener('webglcontextrestored',resolve,{once:true}));
    ext.loseContext();await lost;sim.step(1/60);fx.sync(sim,cam);const fallback=[sim.kind,fx.stats().nativeDrawCalls];
    await new Promise(r=>setTimeout(r,100));ext.restoreContext();await Promise.race([restored,new Promise((_,r)=>setTimeout(()=>r(Error('context not restored')),10000))]);
    const after=frame(),data=new Uint8Array(96*96*4);gl.readPixels(0,0,96,96,gl.RGBA,gl.UNSIGNED_BYTE,data);const lit=data.some((v,i)=>i%4!==3&&v>100),err=gl.getError();
    fx.dispose();sim.dispose();renderer.dispose();
    return {ok:{'native before loss':before[0]==='gpu'&&before[1]===1,'CPU during loss':fallback[0]==='cpu'&&fallback[1]===0,
      'CPU after restore':after[0]==='cpu'&&after[1]===0,'pixels drawn':lit,'GL ok':err===0},note:{before,fallback,after,lit,err}};
  });
  await check('G8.18 real runtime graph animates material tint/alpha across a scrubbed particle', () => {
    const scene=new H.THREE.Scene(), camera=new H.THREE.OrthographicCamera(-2,2,2,-2,.1,100);
    scene.background=new H.THREE.Color(0); camera.position.set(0,0,5);camera.lookAt(0,0,0);
    const nodes=[{id:'clock',type:'time',params:{}},{id:'alpha',type:'materialAlpha',params:{}},{id:'tint',type:'materialTint',params:{value:[1,.12,.05]}}].map(n=>({...n,x:0,y:0}));
    const graph={version:1,nodes,edges:[{from:['clock','time'],to:['alpha','value']}],subgraphs:{}};
    const asset={id:'graphpixels',materials:[{id:'m',texture:{type:'white',size:32}}],emitters:[{id:'e',graph,max:4,loop:false,duration:4,spawn:{rate:0,bursts:[{time:0,count:1}]},shape:{type:'point'},init:{speed:[0,0],size:[2,2],lifetime:[4,4]},over:{alpha:[[0,1],[1,1]]},render:{material:'m'}}]};
    const run=H.runtime({scene,camera,asset}); const read=()=>{H.renderer.render(scene,camera);return H.read().px(128,128)};
    for(let i=0;i<15;i++)run.frame(1/60); const early=read();
    for(let i=0;i<30;i++)run.frame(1/60); const late=read();
    run.player.seek(.25); run.frame(0);const seek=read();run.dispose();
    return {ok:{'actual time effect':late[0]>early[0]*2&&early[0]>20,'red material':late[0]>late[1]*1.5&&late[1]>late[2],'seek reproduces':Math.abs(seek[0]-early[0])<5},note:[early,late,seek]};
  });
  await check('G8.18 alpha, additive and premultiplied materials agree on a black background', () => {
    let worst = 0; const def = { id: 'm', texture: { type: 'white', size: 32 }, alpha: 1, tint: [.6, .3, .1] }, all = ['alpha', 'additive', 'premultiplied'].map(blend => H.show({ ...def, blend }, { blend }).px(128, 128)); for (const p of all) p.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - all[0][i])); });
    return { ok: { [JSON.stringify(all)]: worst <= 1 && all[0][0] > 150 } };
  });
}
await browser.close(); server.close();
console.log(failed.length ? `${failed.length} failed` : problems.length ? problems.join('\n') : 'all good, no shader or script problems');
process.exitCode = failed.length || problems.length ? 1 : 0;
