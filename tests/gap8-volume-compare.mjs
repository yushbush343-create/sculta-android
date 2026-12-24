// Smoke before (fluid-core.mjs, a flat grid on a card) and after (gap 8 volumes), drawn in a real browser from the app's own files.
// node tests/gap8-volume-compare.mjs <module exporting open() -> {page, errors, close} on index.html> <picture.png>
// Timings are for the machine it runs on, with whatever WebGL it has. They say nothing about a phone.
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { open } = await import(pathToFileURL(resolve(process.argv[2])).href);
const { page, errors, close } = await open();
const result = await page.evaluate(async () => {
  const THREE = await import('/vendor/three/build/three.module.js'), { TIERS, createSmoke } = await import('/js/fluid-core.mjs');
  const { createVolume } = await import('/js/vfx-volume.mjs'), { createVolumeRenderer } = await import('/js/vfx-volume-render.mjs');
  const W = 256, renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true }), gl = renderer.getContext();
  renderer.setSize(W, W); renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const sheet = document.createElement('canvas'), ctx = sheet.getContext('2d'), rows = [], median = a => a.sort((x, y) => x - y)[a.length >> 1];
  sheet.width = W * 7; sheet.height = W * 2;
  const pixels = () => { const p = new Uint8Array(W * W * 4); gl.readPixels(0, 0, W, W, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; };
  // Cover: share of the picture that is smoke. Shading: spread of brightness inside it. Outline: length of its edge against a disc of the same area.
  function measure(p) {
    const on = i => p[i * 4 + 1] > 70, light = []; let edge = 0;
    for (let y = 1; y < W - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (!on(i)) continue; light.push(p[i * 4 + 1]); edge += !on(i + 1) + !on(i - 1) + !on(i + W) + !on(i - W); }
    const mean = light.reduce((a, b) => a + b, 0) / (light.length || 1);
    return { cover: light.length / W / W, shading: Math.sqrt(light.reduce((a, b) => a + (b - mean) ** 2, 0) / (light.length || 1)) / 255, outline: edge / (light.length ? 4.5 * Math.sqrt(light.length) : 1) };
  }
  function shoot(name, column, scene, solve, extra) {
    const out = [0, Math.PI / 2].map((angle, row) => {
      const camera = new THREE.PerspectiveCamera(42, 1, .1, 50); camera.position.set(Math.sin(angle) * 5, 1.7, Math.cos(angle) * 5); camera.lookAt(0, 1.5, 0); camera.updateMatrixWorld();
      extra?.(camera); renderer.render(scene, camera); pixels();
      const times = []; for (let i = 0; i < 5; i++) { const t = performance.now(); renderer.render(scene, camera); pixels(); times.push(performance.now() - t); }
      const p = pixels(); ctx.drawImage(renderer.domElement, column * W, row * W); ctx.fillStyle = '#fff'; ctx.font = '14px sans-serif'; ctx.fillText(`${name} ${row ? 'side' : 'front'}`, column * W + 8, row * W + 18);
      return { ...measure(p), draw: median(times) };
    });
    rows.push({ name, solveMs: solve, drawMs: out[0].draw, cover: out[0].cover, sideCover: out[1].cover, shading: out[0].shading, outline: out[0].outline });
  }
  const scene = () => { const s = new THREE.Scene(); s.background = new THREE.Color(0x11181b); return s; };
  TIERS.filter(t => t.size).forEach((tier, column) => {
    const smoke = createSmoke({ ...tier, vorticity: 8 }), ms = [];
    for (let i = 0; i < 144; i++) { // the way effects-film.mjs feeds it, 3 seconds
      const t = performance.now();
      smoke.addBlob(.5 + .04 * Math.sin(i * .12), .15, .065, smoke.size * .035); smoke.addVelocity(.5, .15, Math.sin(i * .2) * .05, .4); smoke.step(1 / 48);
      ms.push((performance.now() - t) * 48 / 30); // per 1/30 s, like the volumes
    }
    const alpha = smoke.pixels(), N = smoke.size, rgba = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) rgba.set([184, 189, 199, alpha[(N - 1 - Math.floor(i / N)) * N + i % N]], i * 4);
    const map = new THREE.DataTexture(rgba, N, N); map.magFilter = map.minFilter = THREE.LinearFilter; map.needsUpdate = true;
    const card = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide })), s = scene();
    card.position.y = 1.5; s.add(card);
    shoot(`before ${tier.name}`, column, s, median(ms));
  });
  ['flat', 'low', 'medium', 'high'].forEach((quality, n) => {
    const volume = createVolume({ id: 's', kind: 'smoke', size: [2.4, 3, 2.4], quality, source: { radius: .3 } }), ms = [], s = scene(), r = createVolumeRenderer({ THREE, scene: s });
    r.setSize(W, W);
    for (let i = 0; i < 90; i++) { const t = performance.now(); volume.step(1 / 30); ms.push(performance.now() - t); }
    shoot(`after ${quality}`, n + 3, s, median(ms), camera => r.sync([volume], camera));
  });
  return { rows, picture: sheet.toDataURL('image/png'), gpu: gl.getParameter(gl.RENDERER) };
});
console.log('WebGL:', result.gpu);
console.table(result.rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? Number(v.toFixed(3)) : v]))));
await writeFile(process.argv[3], Buffer.from(result.picture.split(',')[1], 'base64'));
console.log(errors.filter(e => !e.includes('frame-ancestors')));
await close();
