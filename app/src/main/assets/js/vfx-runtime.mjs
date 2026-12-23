// One playing effect: simulation, graph hooks, collisions, volumes and drawing. THREE is injected.
import { createSimulation } from './vfx-sim.mjs';
import { createSurfaceReader } from './vfx-sim-surface.mjs';
import { createColliders, interact } from './vfx-collide.mjs';
import { compileGraph } from './vfx-graph.mjs';
import { createVfxRenderer, createSceneDepth } from './vfx-render.mjs';
import { createMaterialTextures, VFX_MATERIAL_GLSL } from './vfx-materials.mjs';
import { createVolume, dispatchVolumeEvents } from './vfx-volume.mjs';
import { createVolumeRenderer } from './vfx-volume-render.mjs';
import { createModelFollower, createScrubber, createSimulationCache, createTimelinePlayer } from './vfx-timeline.mjs';
import { applyProfile } from './vfx-quality.mjs';

export const simOptions = asset => ({ collide: createColliders(asset.colliders).collide, interact, compile: compileGraph });

// Feeds emitters that follow a scene mesh. Call before each step; a missing mesh leaves the authored triangles.
export function createSurfaceFollower(sim, scene) {
  const following = sim.emitters.filter(e => e.def.shape.follow && ['surface', 'mesh'].includes(e.def.shape.type)).map(emitter => ({ emitter, mesh: null, geometry: null, read: null }));
  return () => {
    for (const f of following) {
      let mesh = null;
      scene.traverse(o => { if (!mesh && o.isMesh && o.name === f.emitter.def.shape.follow) mesh = o; });
      if (mesh !== f.mesh || mesh?.geometry !== f.geometry) {
        f.mesh = mesh; f.geometry = mesh?.geometry; f.read = mesh && createSurfaceReader(mesh);
        if (!mesh) f.emitter.setSurface(null);
      }
      if (f.read) f.emitter.setSurface(f.read(), { world: true });
    }
  };
}

// Where an effect happens, in metres, so the camera can be pointed at it. Sculpted models are often a few
// centimetres across while effects are metres. A short dry run; stray sparks are left out by the percentiles.
export function effectBounds(source, scene) {
  const { asset } = applyProfile(source, 'low');
  const sim = createSimulation(asset, simOptions(asset)), seen = [[], [], []];
  if (scene) createSurfaceFollower(sim, scene)();
  for (let i = 1; i <= 90; i++) {
    sim.step(1 / 30);
    if (i % 15) continue;
    for (const { pool } of sim.emitters) for (let p = 0; p < pool.count; p++) for (let k = 0; k < 3; k++) seen[k].push(pool.position[p * 3 + k]);
  }
  sim.dispose();
  const low = [], high = [];
  for (let k = 0; k < 3; k++) {
    seen[k].sort((a, b) => a - b);
    const at = q => (seen[k].length ? seen[k][Math.floor(q * (seen[k].length - 1))] : 0);
    low[k] = at(.05); high[k] = at(.95);
    for (const v of asset.volumes) {
      const c = v.position?.[k] ?? 0, half = (v.size?.[k] ?? 0) / 2;
      low[k] = Math.min(low[k], c - half); high[k] = Math.max(high[k], c + half);
    }
  }
  const radius = Math.max(.1, Math.hypot(...high.map((v, k) => v - low[k])) / 2);
  // Weather and sparks are tiny specks seen from far enough to fit them all, so stand closer.
  return { center: low.map((v, k) => (v + high[k]) / 2), radius: asset.volumes.length ? radius : Math.min(radius, 3.5) };
}

// model: the viewport, for bursts tied to the model's animation.
export function createRuntime({ THREE, scene, camera, renderer, asset: source, quality = 'medium', model = null }) {
  const { asset } = applyProfile(source, quality);
<<<<<<< ours
  const player = createTimelinePlayer(asset, { createSimulation, simOptions: simOptions(asset) });
  const sim = player.sim, follow = createSurfaceFollower(sim, scene);
=======
  const volumes = asset.volumes.map(createVolume);
  const play = (extra = {}) => createTimelinePlayer(asset, { createSimulation, simOptions: simOptions(asset), ...extra });
  const timeline = play({ volumes, onVolumeTick: dispatchVolumeEvents, onSeekFrame: (s, t) => draw.sync(s, camera, t) }), sim = timeline.sim;
  const player = createScrubber(timeline, volumes.length ? null : () => createSimulationCache(play(), asset));
  const follower = model && createModelFollower(timeline, model);
>>>>>>> theirs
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
  const volumeDraw = volumes.length ? createVolumeRenderer({ THREE, scene }) : null;
  const size = new THREE.Vector2();
  let depth = null, width = 0, height = 0;
  return {
    asset, sim, player,
    // dt in seconds; 0 redraws without advancing. A paused player ignores it.
    frame(dt) {
      renderer.getDrawingBufferSize(size);
      if (size.x !== width || size.y !== height) {
        ({ x: width, y: height } = size);
        draw.setSize(width, height);
        volumeDraw?.setSize(width, height);
        depth?.setSize(width, height);
      }
<<<<<<< ours
      if (dt > 0) {
        const step = Math.min(dt, .1);
        follow();
        player.step(step);
        time += step;
        sim.drainEvents(); // linked emitters already reacted; keep the queue empty
        for (const volume of volumes) volume.step(step);
        for (const volume of volumes) dispatchVolumeEvents(volume, sim);
      }
=======
      follower?.update();
      player.step(Math.min(dt, .1));
      if (!player.playing) player.bake(4);
      sim.drainEvents(); // linked emitters already reacted; keep the queue empty
>>>>>>> theirs
      camera.updateMatrixWorld();
      draw.sync(player.view, camera, player.time);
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
      player.dispose();
    }
  };
}
