import { guardStep } from './quality-physics.mjs';
// Coordinator-owned bridge mounting Gap 7 Physics & Simulation panel and routing MCP tools.
// Keeps shared-file edits to app.mjs, index.html, and mcp-editor.mjs minimal.

import { breakModel } from './model-break.mjs';
import { dropRagdoll } from './ragdoll-sim.mjs';
import { createModelSim } from './model-sim.mjs';
import { createPhysicsScene, snapshotScene, restoreScene } from './physics-contract.mjs';
import {
  registerPhysicsPanel,
  PHYSICS_MCP_TOOLS,
  createWorldFromPhysicsScene,
  syncWorldToScene,
  runPhysicsBake
} from './physics-panel.mjs';

import { createModelPoser, modelPhysicsScene, modelSurface, visualTransform } from './physics-model.mjs';

const ALL_GAP7_TOOLS = new Map(PHYSICS_MCP_TOOLS.map((t) => [t.name, t]));
export const GAP7_MCP_TOOL_NAMES = Object.freeze([...ALL_GAP7_TOOLS.keys()]);

function createStarterScene() {
  return createPhysicsScene({
    seed: 1337,
    qualityProfile: 'balanced',
    bodies: [
      { id: 'ground', mode: 'static', shape: 'box', size: [10, 0.5, 10], position: [0, -0.25, 0], mass: 1 },
      { id: 'crate_1', mode: 'dynamic', shape: 'box', size: [0.5, 0.5, 0.5], position: [0, 1.5, 0], mass: 2 }
    ]
  });
}

function findViewportBodyObject(viewport, body) {
  if (!viewport || !body) return null;
  if (viewport.meshes instanceof Map && viewport.meshes.has(body.id)) {
    return viewport.meshes.get(body.id);
  }
  if (viewport.meshes && typeof viewport.meshes === 'object' && viewport.meshes[body.id]) {
    return viewport.meshes[body.id];
  }
  const root = viewport.modelRoot ?? viewport;
  if (typeof root.getObjectByName === 'function') {
    const byId = root.getObjectByName(body.id);
    if (byId) return byId;
    if (body.name && body.name !== body.id) {
      const byName = root.getObjectByName(body.name);
      if (byName) return byName;
    }
  }
  let match = null;
  if (typeof root.traverse === 'function') {
    root.traverse((obj) => {
      if (match || !obj) return;
      if (
        obj.name === body.id ||
        (body.name && obj.name === body.name) ||
        obj.userData?.scultaPhysicsId === body.id ||
        obj.userData?.scultaObjectId === body.id ||
        obj.uuid === body.id
      ) {
        match = obj;
      }
    });
  }
  return match;
}

function applyTransformToObject(obj, position, rotation) {
  if (!obj) return;
  if (Array.isArray(position) && position.length === 3) {
    if (typeof obj.position?.set === 'function') obj.position.set(position[0], position[1], position[2]);
    else if (typeof obj.position?.fromArray === 'function') obj.position.fromArray(position);
    else if (Array.isArray(obj.position)) {
      obj.position[0] = position[0];
      obj.position[1] = position[1];
      obj.position[2] = position[2];
    }
  }
  if (Array.isArray(rotation) && rotation.length === 4) {
    if (typeof obj.quaternion?.set === 'function') obj.quaternion.set(rotation[0], rotation[1], rotation[2], rotation[3]);
    else if (typeof obj.quaternion?.fromArray === 'function') obj.quaternion.fromArray(rotation);
    else if (Array.isArray(obj.quaternion)) {
      obj.quaternion[0] = rotation[0];
      obj.quaternion[1] = rotation[1];
      obj.quaternion[2] = rotation[2];
      obj.quaternion[3] = rotation[3];
    }
  }
  if (typeof obj.updateMatrixWorld === 'function') obj.updateMatrixWorld(true);
}

function syncViewportBodies(getViewport, scene, poser) {
  poser.show(scene?.bodies);
  const viewport = typeof getViewport === 'function' ? getViewport() : null;
  if (!viewport || !Array.isArray(scene?.bodies)) return;
  let touched = false;
  for (const body of scene.bodies) {
    if (!body || body.visuals || body.surfaceOf || !Array.isArray(body.position)) continue;
    if (typeof viewport.setBodyTransform === 'function') {
      viewport.setBodyTransform(body.id, {
        position: [...body.position],
        rotation: Array.isArray(body.rotation) ? [...body.rotation] : [0, 0, 0, 1]
      });
      touched = true;
      continue;
    }
    const obj = findViewportBodyObject(viewport, body);
    if (obj) {
      applyTransformToObject(obj, body.position, body.rotation);
      touched = true;
    }
  }
  if (touched) {
    viewport.modelRoot?.updateMatrixWorld?.(true);
    viewport.requestRender?.();
  }
}

let activeCtx = null;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Replay the edit from `before` to `after` on the authored start state, so Reset keeps it without keeping simulated motion. */
function carryEdit(start, before, after) {
  if (same(before, after)) return start;
  if (Array.isArray(after) && after.every((item) => item?.id)) {
    const find = (list, id) => (Array.isArray(list) ? list.find((item) => item?.id === id) : undefined);
    return after.map((item) => {
      const old = find(before, item.id), first = find(start, item.id);
      if (!old || !first) return item;
      const merged = { ...first };
      for (const key of new Set([...Object.keys(old), ...Object.keys(item)])) {
        if (same(old[key], item[key])) continue;
        if (key in item) merged[key] = item[key];
        else delete merged[key];
      }
      return merged;
    });
  }
  return after;
}

export function createGap7PhysicsHost(getViewport = () => null, onChanged = null, rootEl = null, options = {}) {
  const poser = createModelPoser(getViewport);
  const sim = createModelSim(getViewport, { onKept: () => onChanged?.() }); // autosave what was kept
  const surface = (body) => modelSurface(getViewport(), body);
  let scene = createStarterScene();
  let initialSnapshot = snapshotScene(scene);
  let world = createWorldFromPhysicsScene(scene, surface);
  const undoStack = [];
  const redoStack = [];
  const bakedClips = [];
  const stepListeners = new Set();

  let running = false;
  let stepCount = 0;
  let loopHandle = null;
  let loopKind = null;
  let lastFrameTime = null;
  let clipCounter = 0;

  function notifyListeners(payload) {
    for (const fn of stepListeners) {
      try { fn(payload); } catch { /* ignore listener errors */ }
    }
  }

  /** Bake body motion as motion of the model parts it carries. */
  function partTracks(tracks) {
    return tracks.flatMap((track) => {
      const body = scene.bodies.find((b) => b?.id === track.objectId);
      if (!body?.visuals) return [track];
      return body.visuals.map((visual) => ({ ...track, objectId: visual.uuid, keyframes: track.keyframes.map((key) => {
        const { position, quaternion, scale } = visualTransform(visual, { position: key.transform.position, rotation: key.transform.quaternion });
        return { ...key, transform: { position: position.toArray(), quaternion: quaternion.toArray(), scale: scale.toArray() } };
      }) }));
    });
  }

  function stopLoop() {
    if (loopHandle !== null) {
      if (loopKind === 'raf' && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(loopHandle);
      } else if (loopKind === 'interval') {
        clearInterval(loopHandle);
      }
      loopHandle = null;
      loopKind = null;
    }
    lastFrameTime = null;
    running = false;
  }

  function stepFixedCount(rawSteps = 1) {
    const parsed = Number(rawSteps ?? 1);
    const steps = Math.max(1, Math.min(240, Math.floor(Number.isFinite(parsed) ? parsed : 1)));
    if (stepCount === 0) {
      initialSnapshot = snapshotScene(scene);
    }
    guardStep(world, steps, {count:true});
    stepCount = world.stepCount;
    scene = syncWorldToScene(world, scene);
    syncViewportBodies(getViewport, scene, poser);
    const result = {
      stepCount,
      steps,
      dt: world.fixedDt,
      bodies: world.bodies(),
      scene: snapshotScene(scene),
      running
    };
    notifyListeners({ event: 'step', ...result });
    return result;
  }

  function loadScene(nextScene, opts = {}) {
    // Validate the complete solver state before stopping playback or clearing undo.
    const candidate = restoreScene(nextScene);
    const nextWorld = createWorldFromPhysicsScene(candidate, surface);
    stopLoop();
    if (opts?.recordUndo === true) {
      undoStack.push(snapshotScene(scene));
      if (undoStack.length > 64) undoStack.shift();
      redoStack.length = 0;
    } else if (opts?.clearHistory !== false) {
      undoStack.length = 0;
      redoStack.length = 0;
    }
    scene = candidate;
    initialSnapshot = snapshotScene(scene);
    world = nextWorld;
    stepCount = 0;
    syncViewportBodies(getViewport, scene, poser);
    if (!opts?.silent && typeof onChanged === 'function') onChanged();
    const out = snapshotScene(scene);
    notifyListeners({ event: 'reset', stepCount: 0, running: false, bodies: world.bodies(), scene: out });
    return out;
  }

  const host = {
    root: rootEl,
    get viewport() { return typeof getViewport === 'function' ? getViewport() : null; },
    getScene: () => snapshotScene(scene),
    get running() { return running; },
    loadScene,
    setScene: (nextScene, opts = {}) => {
      stopLoop();
      if (opts?.recordUndo !== false) {
        undoStack.push(snapshotScene(scene));
        if (undoStack.length > 64) undoStack.shift();
        redoStack.length = 0;
      }
      const before = scene;
      scene = restoreScene(nextScene);
      world = createWorldFromPhysicsScene(scene, surface);
      if (stepCount === 0 || opts?.updateInitial === true) {
        initialSnapshot = snapshotScene(scene);
        stepCount = 0;
      } else {
        initialSnapshot = snapshotScene(Object.fromEntries(
          Object.keys(scene).map((key) => [key, carryEdit(initialSnapshot[key], before[key], scene[key])])));
      }
      syncViewportBodies(getViewport, scene, poser);
      if (!opts?.silent && typeof onChanged === 'function') onChanged();
    },
    undo: () => {
      if (!undoStack.length) return { ok: false, message: 'Nothing to undo' };
      stopLoop();
      redoStack.push(snapshotScene(scene));
      scene = undoStack.pop();
      world = createWorldFromPhysicsScene(scene, surface);
      stepCount = 0;
      initialSnapshot = snapshotScene(scene);
      syncViewportBodies(getViewport, scene, poser);
      if (typeof onChanged === 'function') onChanged();
      return { ok: true, scene: snapshotScene(scene) };
    },
    redo: () => {
      if (!redoStack.length) return { ok: false, message: 'Nothing to redo' };
      stopLoop();
      undoStack.push(snapshotScene(scene));
      scene = redoStack.pop();
      world = createWorldFromPhysicsScene(scene, surface);
      stepCount = 0;
      initialSnapshot = snapshotScene(scene);
      syncViewportBodies(getViewport, scene, poser);
      if (typeof onChanged === 'function') onChanged();
      return { ok: true, scene: snapshotScene(scene) };
    },
    park: () => poser.park(),
    get hasModel() { return scene.bodies.some((b) => b?.visuals); },
    sim,
    /** Jelly, cloth or liquid on the visible model. */
    startSim: (kind, args) => {
      if (host.hasModel) host.endModel(false);
      stopLoop();
      return sim.start(kind, args);
    },
    playModel: () => getViewport().playAnimation(false),
    ragdoll: async (args = {}) => {
      stopLoop();
      sim.stop();
      if (host.hasModel) host.endModel(false);
      const result = await dropRagdoll(getViewport(), () => false, args);
      if (typeof onChanged === 'function') onChanged(); // or a restart would lose the fall
      return result;
    },
    breakModel: async (args = {}) => {
      sim.stop();
      if (host.hasModel) host.endModel(false);
      const result = await breakModel(getViewport(), args);
      if (typeof onChanged === 'function') onChanged();
      if (args.drop) { host.dropModel({ mode: 'parts', lift: args.lift, tilt: 0, burst: args.burst ?? 0.4 }); result.falling = true; }
      return result;
    },
    /** Replace the scene with bodies made from the visible model. */
    dropModel: (args) => {
      stopLoop();
      sim.stop();
      poser.putBack();
      let next;
      try { next = modelPhysicsScene(getViewport(), args); } catch (error) { poser.show(scene.bodies); throw error; }
      stepCount = 0;
      host.setScene(next, { updateInitial: true });
      return snapshotScene(scene);
    },
    /** End the drop: `keep` leaves parts where they landed (undoable), else they go home. */
    endModel: (keep) => {
      if (!host.hasModel) throw new Error('No model is in the physics scene.');
      stopLoop();
      const parts = keep ? poser.keep() : (poser.putBack(), 0);
      stepCount = 0;
      host.setScene(createStarterScene(), { updateInitial: true });
      return { kept: Boolean(keep), undoSteps: parts };
    },
    onStep: (fn) => {
      if (typeof fn !== 'function') return () => {};
      stepListeners.add(fn);
      return () => { stepListeners.delete(fn); };
    },
    play: () => {
      if (stepCount === 0) {
        initialSnapshot = snapshotScene(scene);
      }
      if (running && loopHandle !== null) {
        return { running: true, stepCount, bodies: world.bodies(), scene: snapshotScene(scene) };
      }
      running = true;
      lastFrameTime = null;
      if (typeof globalThis.requestAnimationFrame === 'function') {
        const tickRaf = (now) => {
          if (!running) return;
          const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
          const frameDt = lastFrameTime == null ? world.fixedDt : Math.min(0.1, Math.max(0, (ts - lastFrameTime) / 1000));
          lastFrameTime = ts;
          let r;
          try { r = guardStep(world, frameDt > 0 ? frameDt : world.fixedDt); }
          catch (error) { stopLoop(); notifyListeners({event:'unstable',stepCount,running:false,message:error.message}); return; }
          if (r.steps > 0) {
            stepCount = world.stepCount;
            scene = syncWorldToScene(world, scene);
            syncViewportBodies(getViewport, scene, poser);
            notifyListeners({
              event: 'step',
              stepCount,
              steps: r.steps,
              dt: world.fixedDt,
              bodies: world.bodies(),
              scene: snapshotScene(scene),
              running: true
            });
          }
          if (running) {
            loopKind = 'raf';
            loopHandle = globalThis.requestAnimationFrame(tickRaf);
          }
        };
        loopKind = 'raf';
        loopHandle = globalThis.requestAnimationFrame(tickRaf);
      } else {
        const intervalMs = Math.max(4, Math.round(world.fixedDt * 1000));
        loopKind = 'interval';
        loopHandle = setInterval(() => {
          if (!running) return;
          try { stepFixedCount(1); }
          catch (error) { stopLoop(); notifyListeners({event:'unstable',stepCount,running:false,message:error.message}); }
        }, intervalMs);
        if (typeof loopHandle?.unref === 'function') loopHandle.unref();
      }
      const out = { running: true, stepCount, bodies: world.bodies(), scene: snapshotScene(scene) };
      notifyListeners({ event: 'play', ...out });
      return out;
    },
    pause: () => {
      stopLoop();
      const out = { running: false, stepCount, bodies: world.bodies(), scene: snapshotScene(scene) };
      notifyListeners({ event: 'pause', ...out });
      return out;
    },
    step: (steps = 1) => stepFixedCount(steps),
    reset: () => {
      stopLoop();
      world = createWorldFromPhysicsScene(initialSnapshot, surface);
      stepCount = 0;
      scene = syncWorldToScene(world, restoreScene(initialSnapshot));
      syncViewportBodies(getViewport, scene, poser);
      const out = { running: false, stepCount: 0, bodies: world.bodies(), scene: snapshotScene(scene) };
      notifyListeners({ event: 'reset', ...out });
      return out;
    },
    addBakedClip: (tracks, contract) => {
      clipCounter += 1;
      const base = String(contract?.targetId ?? 'physics').replace(/[^a-zA-Z0-9_-]/g, '_');
      let id = `bake-${base}-${clipCounter}`;
      while (bakedClips.some((c) => c.id === id)) {
        clipCounter += 1;
        id = `bake-${base}-${clipCounter}`;
      }
      const entry = {
        id,
        name: `Baked ${contract?.targetId ?? 'Physics'} #${clipCounter}`,
        contract: structuredClone(contract),
        tracks: structuredClone(tracks)
      };
      bakedClips.push(entry);

      const externalBake = typeof options?.addBakedClip === 'function'
        ? options.addBakedClip
        : (typeof options?.onBake === 'function' ? options.onBake : null);
      if (externalBake) {
        externalBake(structuredClone(tracks), structuredClone(contract));
      } else {
        // Attach non-destructively to viewport animationTracks if available without overwriting authored tracks.
        const vp = typeof getViewport === 'function' ? getViewport() : null;
        if (vp?.animationTracks instanceof Map && Array.isArray(tracks)) {
          for (const track of tracks) {
            if (!track?.objectId) continue;
            if (!vp.animationTracks.has(track.objectId)) {
              vp.animationTracks.set(track.objectId, structuredClone(track));
            }
          }
        }
      }
      return structuredClone(entry);
    },
    get bakedClips() { return structuredClone(bakedClips); },
    getBakedClips: () => structuredClone(bakedClips),
    bake: (args = {}) => {
      const requestedId = typeof args.targetId === 'string' ? args.targetId.trim() : '';
      const hasInInitial = !requestedId || requestedId === '*' || requestedId === 'all' || requestedId === 'scene'
        ? initialSnapshot.bodies.length > 0
        : initialSnapshot.bodies.some((b) => b && b.id === requestedId);
      const baseScene = (stepCount > 0 && args.fromCurrentState !== true && hasInInitial)
        ? initialSnapshot
        : scene;
      const res = runPhysicsBake(baseScene, args, surface);
      if (res.ok) {
        if (host.hasModel) stopLoop();
        poser.putBack(); // keys belong on the resting model
        host.addBakedClip?.(partTracks(res.value.tracks), res.value.contract);
        notifyListeners({
          event: 'bake',
          targetId: res.value.contract.targetId,
          metrics: res.value.metrics,
          stepCount,
          running,
          scene: snapshotScene(scene)
        });
      }
      return res;
    }
  };
  return host;
}

export function bindGap7PhysicsPanel(getViewport, onChanged, options = {}) {
  const panel = document.getElementById('gap7-physics-panel');
  const root = document.getElementById('gap7-physics-root');
  if (!panel || !root) return null;
  const host = createGap7PhysicsHost(getViewport, onChanged, root, options);
  activeCtx = host;
  const handle = registerPhysicsPanel(host);
  return {
    host,
    dispose: () => {
      host.pause();
      handle?.dispose?.();
    }
  };
}

export function runGap7McpTool(name, args = {}) {
  const tool = ALL_GAP7_TOOLS.get(name);
  if (!tool) throw new Error(`Unknown Gap 7 tool: ${name}`);
  if (!activeCtx) activeCtx = createGap7PhysicsHost(() => null, null, null);
  return tool.handler(activeCtx, args);
}
