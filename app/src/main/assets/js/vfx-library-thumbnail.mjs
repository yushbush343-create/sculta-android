// Real G8.26 thumbnails. On-demand, at most one small renderer per panel;
// no changes to the live viewport or its clock.
import { createRuntime, effectBounds } from './vfx-runtime.mjs';
import { restoreSheet } from './vfx-assets.mjs';
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
export async function renderVfxThumbnail({ THREE, asset, records = [], signal }) {
  signal?.throwIfAborted();
  const sheets = {};
  for (const r of records) {
    const restored = await restoreSheet(r);
    signal?.throwIfAborted();
    if (!restored.ok) throw Error('Cannot render a missing sprite sheet.');
    sheets[restored.sheet.id] = restored.sheet;
  }
  const scene = new THREE.Scene(), renderer = new THREE.WebGLRenderer({ alpha: false, antialias: false, preserveDrawingBuffer: true });
  let runtime;
  try {
    renderer.setPixelRatio(1); renderer.setSize(96, 96, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setClearColor(0x11181b, 1);
    const { center, radius } = effectBounds(asset);
    const camera = new THREE.PerspectiveCamera(42, 1, .01, 1000);
    camera.position.set(3, 2, 4).normalize().multiplyScalar(radius / Math.sin(21 * Math.PI / 180) * 1.12).add(new THREE.Vector3(...center));
    camera.lookAt(...center); camera.updateMatrixWorld();
    runtime = createRuntime({ THREE, scene, camera, renderer, asset, quality: 'low', sheets });
    const time = Math.min(1.5, Math.max(.1, asset.duration * .45));
    const start = performance.now();
    while (runtime.player.time + .001 < time) {
      signal?.throwIfAborted();
      if (performance.now() - start > 7000) throw Error('Effect thumbnail exceeded its time budget.');
      const before = runtime.player.time;
      runtime.frame(Math.min(.1, time - before + 1 / 60));
      // Yield to worker volume answers and to other UI events.
      await pause();
    }
    renderer.render(scene, camera);
    if (renderer.getContext().isContextLost()) throw Error('Thumbnail context lost.');
    return renderer.domElement.toDataURL('image/png');
  } finally {
    runtime?.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }
}
