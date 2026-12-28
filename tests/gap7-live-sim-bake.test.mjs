import test from 'node:test';
import assert from 'node:assert/strict';

import { createPhysicsScene, validateBakeContract } from '../app/src/main/assets/js/physics-contract.mjs';
import { PHYSICS_MCP_TOOLS, registerPhysicsPanel } from '../app/src/main/assets/js/physics-panel.mjs';
import {
  bindGap7PhysicsPanel,
  runGap7McpTool,
  createGap7PhysicsHost
} from '../app/src/main/assets/js/gap7-physics-host.mjs';

function toolByName(name) {
  const tool = PHYSICS_MCP_TOOLS.find((t) => t.name === name);
  assert.ok(tool, `Missing MCP tool ${name}`);
  return tool;
}

function makeStarterScene() {
  return createPhysicsScene({
    seed: 1337,
    qualityProfile: 'balanced',
    bodies: [
      { id: 'ground', mode: 'static', shape: 'box', size: [10, 0.5, 10], position: [0, -0.25, 0], mass: 1 },
      { id: 'crate_1', mode: 'dynamic', shape: 'box', size: [0.5, 0.5, 0.5], position: [0, 1.5, 0], mass: 2 }
    ]
  });
}

function createMockDom() {
  const byId = new Map();
  function makeEl(tag) {
    const listeners = new Map();
    const attrs = new Map();
    const children = [];
    let _id = '';
    const el = {
      tagName: tag.toUpperCase(),
      style: {},
      children,
      value: '',
      textContent: '',
      parentNode: null,
      get firstChild() { return children[0] ?? null; },
      get id() { return _id; },
      set id(val) {
        if (_id && byId.get(_id) === el) byId.delete(_id);
        _id = String(val);
        if (_id) byId.set(_id, el);
      },
      ownerDocument: null,
      appendChild(child) {
        child.parentElement = this;
        child.parentNode = el;
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) {
          children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      click(ev = {}) {
        for (const fn of listeners.get('click') ?? []) fn(ev);
      },
      walk(fn) {
        fn(el);
        for (const c of children) c.walk(fn);
      }
    };
    return el;
  }
  const doc = {
    createElement(tag) {
      const el = makeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    }
  };
  const root = doc.createElement('div');
  root.id = 'gap7-physics-root';
  return { doc, root };
}

function makeMockViewport() {
  const crateMesh = {
    name: 'crate_1',
    position: {
      x: 0, y: 1.5, z: 0,
      set(x, y, z) { this.x = x; this.y = y; this.z = z; },
      toArray() { return [this.x, this.y, this.z]; }
    },
    quaternion: {
      x: 0, y: 0, z: 0, w: 1,
      set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; },
      toArray() { return [this.x, this.y, this.z, this.w]; }
    },
    updated: 0,
    updateMatrixWorld() { this.updated += 1; }
  };
  const groundMesh = {
    name: 'ground',
    position: {
      x: 0, y: -0.25, z: 0,
      set(x, y, z) { this.x = x; this.y = y; this.z = z; },
      toArray() { return [this.x, this.y, this.z]; }
    },
    quaternion: {
      x: 0, y: 0, z: 0, w: 1,
      set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; },
      toArray() { return [this.x, this.y, this.z, this.w]; }
    },
    updated: 0,
    updateMatrixWorld() { this.updated += 1; }
  };
  const meshes = [groundMesh, crateMesh];
  const animationTracks = new Map([
    ['authored_clip', { objectId: 'authored_clip', keyframes: [{ time: 0, transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }] }]
  ]);
  return {
    crateMesh,
    groundMesh,
    animationTracks,
    modelRoot: {
      getObjectByName(name) { return meshes.find((m) => m.name === name) ?? null; },
      traverse(fn) { for (const m of meshes) fn(m); },
      updateMatrixWorld() {}
    }
  };
}

// ---------- Bug 1: Live Play / Step / Reset ----------

test('Bug 1: host.step(120) drops crate_1 onto ground (~0.25m), syncs viewport, and reset restores 1.5m', () => {
  const vp = makeMockViewport();
  const host = createGap7PhysicsHost(() => vp, null, null);

  const before = host.getScene().bodies.find((b) => b.id === 'crate_1');
  assert.equal(before.position[1], 1.5);

  const stepRes = host.step(120);
  assert.equal(stepRes.stepCount, 120);
  assert.equal(stepRes.steps, 120);
  assert.ok(Number.isFinite(stepRes.dt) && stepRes.dt > 0);
  assert.ok(Array.isArray(stepRes.bodies) && stepRes.bodies.length === 2);
  assert.equal(stepRes.scene.schema, 'sculta.physics-scene');

  const after = host.getScene().bodies.find((b) => b.id === 'crate_1');
  const dy = after.position[1] - before.position[1];
  assert.ok(Number.isFinite(after.position[1]), 'crate_1 y must be finite');
  assert.ok(Math.abs(dy) > 1.0, `Expected |dy| > 1.0m after 120 steps, got dy=${dy}`);
  assert.ok(Math.abs(after.position[1] - 0.25) < 0.05, `Expected crate_1 y near 0.25m, got ${after.position[1]}`);

  const ground = host.getScene().bodies.find((b) => b.id === 'ground');
  assert.deepEqual(ground.position, [0, -0.25, 0]);

  // Viewport mesh synced
  assert.ok(Math.abs(vp.crateMesh.position.y - after.position[1]) < 1e-6);
  assert.ok(vp.crateMesh.updated > 0);

  // Reset restores exact pre-play snapshot
  const resetRes = host.reset();
  assert.equal(resetRes.running, false);
  assert.equal(resetRes.stepCount, 0);
  const restored = host.getScene().bodies.find((b) => b.id === 'crate_1');
  assert.equal(restored.position[1], 1.5);
  assert.deepEqual(restored.linearVelocity, [0, 0, 0]);
  assert.deepEqual(restored.angularVelocity, [0, 0, 0]);
  assert.equal(vp.crateMesh.position.y, 1.5);
});

test('Bug 1: sculta_phys_step via runGap7McpTool and headless ctx moves crate_1 onto ground', () => {
  // 1) Headless ctx WITHOUT ctx.step
  let headlessScene = makeStarterScene();
  const headlessCtx = {
    getScene: () => headlessScene,
    setScene: (next) => { headlessScene = next; }
  };
  const stepTool = toolByName('sculta_phys_step');
  const headlessRes = stepTool.handler(headlessCtx, { steps: 120 });
  assert.equal(headlessRes.ok, true);
  assert.equal(headlessRes.value.steps, 120);
  const movedHeadless = headlessScene.bodies.find((b) => b.id === 'crate_1');
  assert.ok(Math.abs(movedHeadless.position[1] - 0.25) < 0.05, `Headless crate_1 y=${movedHeadless.position[1]}`);
  assert.ok(Math.abs(movedHeadless.position[1] - 1.5) > 1.0);

  // 2) Stateful runGap7McpTool path
  const resetFirst = runGap7McpTool('sculta_phys_reset', {});
  assert.equal(resetFirst.ok, true);
  const mcpStep = runGap7McpTool('sculta_phys_step', { steps: 120 });
  assert.equal(mcpStep.ok, true);
  const movedMcp = mcpStep.value.scene.bodies.find((b) => b.id === 'crate_1');
  assert.ok(Math.abs(movedMcp.position[1] - 0.25) < 0.05, `MCP crate_1 y=${movedMcp.position[1]}`);
  const mcpReset = runGap7McpTool('sculta_phys_reset', {});
  assert.equal(mcpReset.ok, true);
  assert.equal(mcpReset.value.scene.bodies.find((b) => b.id === 'crate_1').position[1], 1.5);
});

test('Bug 1: play() drives real stepping loop and pause() cancels cleanly', async () => {
  const host = createGap7PhysicsHost(() => null, null, null);
  const p = host.play();
  assert.equal(p.running, true);

  await new Promise((r) => setTimeout(r, 90));
  const paused = host.pause();
  assert.equal(paused.running, false);
  assert.ok(paused.stepCount >= 1, `Expected play() loop to advance steps, got ${paused.stepCount}`);
  const yAfterPlay = host.getScene().bodies.find((b) => b.id === 'crate_1').position[1];
  assert.ok(yAfterPlay < 1.5, `Expected crate_1 to fall during play(), got y=${yAfterPlay}`);

  const countAtPause = paused.stepCount;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(host.pause().stepCount, countAtPause, 'No steps should run after pause()');
});

test('Bug 1: loadScene and setScene rebuild rigid world while preserving exact undo/redo snapshots', () => {
  const host = createGap7PhysicsHost(() => null, null, null);
  const custom = createPhysicsScene({
    seed: 99,
    bodies: [
      { id: 'ground', mode: 'static', shape: 'box', size: [10, 0.5, 10], position: [0, -0.25, 0], mass: 0 },
      { id: 'dropper', mode: 'dynamic', shape: 'sphere', radius: 0.5, position: [0, 3.0, 0], mass: 3 }
    ]
  });
  host.loadScene(custom);
  assert.equal(host.getScene().bodies.find((b) => b.id === 'dropper').position[1], 3.0);

  // Edit via setScene (should record undo)
  const edited = host.getScene();
  edited.bodies[1].position = [0, 4.0, 0];
  host.setScene(edited);
  assert.equal(host.getScene().bodies.find((b) => b.id === 'dropper').position[1], 4.0);

  host.step(120);
  const landed = host.getScene().bodies.find((b) => b.id === 'dropper').position[1];
  assert.ok(landed < 1.0, `Expected sphere to fall onto ground, got y=${landed}`);

  // Reset returns to authored pre-play snapshot (4.0m)
  host.reset();
  assert.equal(host.getScene().bodies.find((b) => b.id === 'dropper').position[1], 4.0);

  // Undo restores 3.0m; Redo restores 4.0m
  const u = host.undo();
  assert.equal(u.ok, true);
  assert.equal(host.getScene().bodies.find((b) => b.id === 'dropper').position[1], 3.0);
  const r = host.redo();
  assert.equal(r.ok, true);
  assert.equal(host.getScene().bodies.find((b) => b.id === 'dropper').position[1], 4.0);
});

// ---------- Bug 3: Real Physics Bake ----------

test('Bug 3: sculta_phys_bake produces real non-empty tracks matching simulation without mutating live world', () => {
  const vp = makeMockViewport();
  const addedClips = [];
  const host = createGap7PhysicsHost(() => vp, null, null);
  const origAdd = host.addBakedClip.bind(host);
  host.addBakedClip = (tracks, contract) => {
    const clip = origAdd(tracks, contract);
    addedClips.push(clip);
    return clip;
  };

  // Run bake via MCP tool against host
  const bakeTool = toolByName('sculta_phys_bake');
  const res = bakeTool.handler(host, { targetId: 'crate_1', targetKind: 'object', fps: 30, durationSec: 2 });
  assert.equal(res.ok, true, JSON.stringify(res.issues));

  const { contract, tracks, metrics } = res.value;
  assert.equal(validateBakeContract(contract).ok, true);
  assert.ok(Array.isArray(tracks) && tracks.length === 1);
  const track = tracks[0];
  assert.equal(track.objectId, 'crate_1');
  assert.ok(track.keyframes.length >= 2, `Expected >= 2 keyframes, got ${track.keyframes.length}`);

  // Uniform 1/fps timestamps & quaternion continuity
  assert.equal(track.keyframes[0].time, 0);
  assert.ok(Math.abs(track.keyframes.at(-1).time - 2) < 1e-6);
  for (let i = 0; i < track.keyframes.length; i++) {
    const t = track.keyframes[i].time;
    assert.ok(Math.abs(t * 30 - Math.round(t * 30)) < 1e-6, `Non-uniform timestamp ${t}`);
    if (i > 0) {
      assert.ok(t > track.keyframes[i - 1].time, 'Timestamps must strictly increase');
      const qa = track.keyframes[i - 1].transform.quaternion;
      const qb = track.keyframes[i].transform.quaternion;
      const dot = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
      assert.ok(dot >= 0, `Quaternion hemisphere flip at keyframe ${i}: dot=${dot}`);
    }
  }

  // Displacement matches simulation
  const startY = track.keyframes[0].transform.position[1];
  const endY = track.keyframes.at(-1).transform.position[1];
  assert.equal(startY, 1.5);
  assert.ok(Math.abs(endY - 0.25) < 0.05, `Expected baked endY near 0.25m, got ${endY}`);
  assert.ok(metrics.displacement > 1.0, `Expected displacement > 1.0m, got ${metrics.displacement}`);
  assert.ok(metrics.maxPosError <= 1e-3 + 1e-9, `Expected maxPosError <= 1e-3, got ${metrics.maxPosError}`);

  // Live world state left intact!
  const liveCrate = host.getScene().bodies.find((b) => b.id === 'crate_1');
  assert.equal(liveCrate.position[1], 1.5);
  assert.equal(host.pause().stepCount, 0);

  // Non-destructive clip storage: authored clip preserved, two bakes append two unique clips
  assert.equal(addedClips.length, 1);
  assert.ok(vp.animationTracks.has('authored_clip'));
  const res2 = bakeTool.handler(host, { targetId: 'crate_1', targetKind: 'object', fps: 30, durationSec: 2 });
  assert.equal(res2.ok, true);
  assert.deepEqual(res2.value.tracks, res.value.tracks, 'Bake must be deterministic');
  assert.equal(addedClips.length, 2);
  assert.notEqual(addedClips[0].id, addedClips[1].id);
  assert.ok(vp.animationTracks.has('authored_clip'));
});

test('Bug 3: headless sculta_phys_bake works without host.bake and calls ctx.addBakedClip', () => {
  const scene = makeStarterScene();
  const captured = [];
  const ctx = {
    getScene: () => scene,
    setScene: () => {},
    addBakedClip: (tracks, contract) => { captured.push({ tracks, contract }); }
  };
  const res = toolByName('sculta_phys_bake').handler(ctx, { targetId: 'crate_1', fps: 30, durationSec: 2 });
  assert.equal(res.ok, true);
  assert.equal(res.value.tracks.length, 1);
  assert.ok(res.value.tracks[0].keyframes.length >= 2);
  assert.ok(res.value.metrics.displacement > 1.0);
  assert.equal(captured.length, 1);
  // Original scene untouched
  assert.equal(scene.bodies.find((b) => b.id === 'crate_1').position[1], 1.5);
});

// ---------- Panel UI: live status updates, Bake button, >=44px touch targets ----------

test('Panel UI: unique #gap7-physics-editor, >=44px touch targets, live step status, and Bake button', () => {
  const { doc, root } = createMockDom();
  const host = createGap7PhysicsHost(() => null, null, root);
  const handle = registerPhysicsPanel(host);

  const editor = doc.getElementById('gap7-physics-editor');
  assert.ok(editor, 'Missing #gap7-physics-editor');

  // Verify every button/select/input has >=44px touch target
  const interactive = [];
  editor.walk((el) => {
    if (['BUTTON', 'SELECT', 'INPUT'].includes(el.tagName)) interactive.push(el);
  });
  assert.ok(interactive.length >= 10);
  for (const el of interactive) {
    assert.ok(parseFloat(el.style.minHeight) >= 44, `Control ${el.id} minHeight < 44px: ${el.style.minHeight}`);
  }

  // Step button updates status with live Y coordinate
  const statusEl = doc.getElementById('gap7-physics-status');
  const stepBtn = doc.getElementById('gap7-physics-step-btn');
  stepBtn.click();
  assert.match(statusEl.textContent, /crate_1 y=/);

  // Host 120-step updates status with landed Y near 0.25m
  host.step(119);
  assert.match(statusEl.textContent, /crate_1 y=0\.2[456]/);

  // Bake button runs real bake and reports keyframe count + displacement
  const bakeBtn = doc.getElementById('gap7-physics-bake-btn');
  assert.ok(bakeBtn, 'Missing #gap7-physics-bake-btn');
  bakeBtn.click();
  assert.match(statusEl.textContent, /Baked/i);
  assert.match(statusEl.textContent, /keyframe/i);
  assert.match(statusEl.textContent, /1\.2\d+m/);

  // Reset button restores crate_1 to 1.500m
  const resetBtn = doc.getElementById('gap7-physics-reset-btn');
  resetBtn.click();
  assert.match(statusEl.textContent, /Reset/);
  assert.match(statusEl.textContent, /crate_1 y=1\.500m/);

  handle.dispose();
});

test('Edge cases: step clamping, rAF loop cancel on pause, bake targetId=all, and invalid bake rejection', () => {
  // 1) Step bounds clamping (1..240)
  const host = createGap7PhysicsHost(() => null, null, null);
  assert.equal(host.step(0).steps, 1);
  assert.equal(host.step(999).steps, 240);
  host.reset();

  // 2) requestAnimationFrame loop + cancelAnimationFrame on pause
  const origRaf = globalThis.requestAnimationFrame;
  const origCaf = globalThis.cancelAnimationFrame;
  const queued = new Map();
  let nextId = 1;
  let cancelledId = null;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queued.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    cancelledId = id;
    queued.delete(id);
  };
  try {
    host.play();
    assert.equal(queued.size, 1);
    const [firstId, firstCb] = queued.entries().next().value;
    queued.delete(firstId);
    firstCb(100);
    const [secondId, secondCb] = queued.entries().next().value;
    queued.delete(secondId);
    secondCb(134); // ~34ms => 2 fixed steps
    assert.ok(host.pause().stepCount >= 2);
    assert.ok(cancelledId !== null);
    assert.equal(queued.size, 0);
  } finally {
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCaf;
  }

  // 3) Bake targetId="all" and invalid bake rejection
  host.reset();
  const bakeAll = host.bake({ targetId: 'all', fps: 30, durationSec: 2 });
  assert.equal(bakeAll.ok, true);
  assert.equal(bakeAll.value.tracks.length, 1);
  assert.equal(bakeAll.value.tracks[0].objectId, 'crate_1');
  assert.ok(bakeAll.value.metrics.displacement > 1.0);

  assert.equal(host.bake({ targetId: 'missing_body', fps: 30, durationSec: 2 }).ok, false);
  assert.equal(host.bake({ targetId: 'crate_1', fps: 0, durationSec: 2 }).ok, false);
  assert.equal(host.bake({ targetId: 'crate_1', targetKind: 'skeleton', topologyChanging: true }).ok, false);
});


test('editor host keeps valid speculative contact and rejects invalid scene without losing prior world', () => {
  const host = createGap7PhysicsHost();
  const scene = makeStarterScene();
  scene.bodies[1].linearVelocity = [0, -600, 0];
  host.loadScene(scene);
  const before = host.getScene();
  assert.ok(host.step(1).bodies[1].position[1] > 0);
  host.loadScene(before);
  const unsafe = makeStarterScene();
  unsafe.bodies[1].linearVelocity = [2e7, 0, 0];
  const saved = host.getScene();
  assert.throws(() => host.loadScene(unsafe), /velocities/);
  assert.deepEqual(host.getScene(), saved);
  assert.equal(host.pause().stepCount, 0);
});
