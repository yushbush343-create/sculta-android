// One playing effect: simulation, graph hooks, collisions, volumes and drawing. THREE is injected.
import { createSimulation } from './vfx-sim.mjs';
import { createColliders, interact } from './vfx-collide.mjs';
import { compileGraph } from './vfx-graph.mjs';
import { createVfxRenderer, createSceneDepth } from './vfx-render.mjs';
import { createMaterialTextures, VFX_MATERIAL_GLSL } from './vfx-materials.mjs';
import { createVolume, dispatchVolumeEvents } from './vfx-volume.mjs';
import { createVolumeRenderer } from './vfx-volume-render.mjs';
import { createTimelinePlayer } from './vfx-timeline.mjs';
import { applyProfile } from './vfx-quality.mjs';

export const simOptions = asset => ({ collide: createColliders(asset.colliders).collide, interact, compile: compileGraph });

export function createRuntime({ THREE, scene, camera, renderer, asset: source, quality = 'medium' }) {
  const { asset } = applyProfile(source, quality);
  const player = createTimelinePlayer(asset, { createSimulation, simOptions: simOptions(asset) });
  const sim = player.sim;
  const textures = new Map();
  const materials = { glsl: VFX_MATERIAL_GLSL, get(id) {
    if (!textures.has(id)) {
      const def = asset.materials.find(m => m.id === id);
      let made = null;
      // A material that cannot be built (for example a missing sprite sheet) draws as the renderer's soft dot.
      try { made = def ? createMaterialTextures(THREE, def) : null; } catch { made = null; }
      textures.set(id, made);
    }
    return textures.get(id);
  } };
  const draw = createVfxRenderer({ THREE, scene, materials });
  const volumes = asset.volumes.map(createVolume);
  const volumeDraw = volumes.length ? createVolumeRenderer({ THREE, scene }) : null;
  const size = new THREE.Vector2();
  let depth = null, width = 0, height = 0, time = 0;
  return {
    asset, sim,
    // dt in seconds; 0 redraws without advancing (paused, or the camera moved).
    frame(dt) {
      renderer.getDrawingBufferSize(size);
      if (size.x !== width || size.y !== height) {
        ({ x: width, y: height } = size);
        draw.setSize(width, height);
        volumeDraw?.setSize(width, height);
        depth?.setSize(width, height);
      }
      if (dt > 0) {
        const step = Math.min(dt, .1);
        player.step(step);
        time += step;
        sim.drainEvents(); // linked emitters already reacted; keep the queue empty
        for (const volume of volumes) volume.step(step);
        for (const volume of volumes) dispatchVolumeEvents(volume, sim);
      }
      camera.updateMatrixWorld();
      draw.sync(sim, camera, time);
      volumeDraw?.sync(volumes, camera);
      if (draw.stats().needsDepth) {
        depth ??= createSceneDepth({ THREE, renderer, width, height });
        draw.setDepthTexture(depth.texture);
        depth.render(scene, camera, [draw.root]);
      }
    },
    stats: () => ({ ...sim.stats(), ...draw.stats() }),
    dispose() {
      draw.dispose();
      volumeDraw?.dispose();
      depth?.dispose();
      for (const v of volumes) v.dispose();
      for (const t of textures.values()) t?.dispose();
      sim.dispose();
    }
  };
}
