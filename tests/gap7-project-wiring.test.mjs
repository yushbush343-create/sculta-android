import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createProject,
  updateProject,
  parseProject,
  serializeProject,
  packProject,
  unpackProject
} from '../app/src/main/assets/js/project-core.mjs';
import { createPhysicsScene } from '../app/src/main/assets/js/physics-contract.mjs';
import { createRigidWorld } from '../app/src/main/assets/js/physics-world.mjs';
import { bakeRigidBodyTrack } from '../app/src/main/assets/js/physics-bake.mjs';
import { createAnimationTrack } from '../app/src/main/assets/js/animation-core.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_MJS_PATH = path.resolve(__dirname, '../app/src/main/assets/js/app.mjs');

function readAppSource() {
  return fs.readFileSync(APP_MJS_PATH, 'utf8');
}

function extractFunctionSource(source, fnName) {
  const sig = `function ${fnName}(`;
  const start = source.indexOf(sig);
  assert.notEqual(start, -1, `Expected app.mjs to define ${fnName}()`);
  const bodyStart = source.indexOf('{', start);
  assert.notEqual(bodyStart, -1, `Expected body for ${fnName}()`);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = bodyStart; i < source.length; i++) {
    const ch = source[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inSingle) {
      if (ch === '\\') escaped = true;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '\\') escaped = true;
      else if (ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated function ${fnName} in app.mjs`);
}

function makeRichPhysicsScene() {
  const base = createPhysicsScene({
    seed: 4242,
    fixedDt: 1 / 60,
    maxSubsteps: 6,
    gravity: [0, -12.5, 0.25],
    qualityProfile: 'high',
    bodies: [
      { id: 'ground', name: 'Ground', mode: 'static', shape: 'box', size: [12, 0.5, 12], position: [0, -0.25, 0], rotation: [0, 0, 0, 1], mass: 1 },
      { id: 'crate_1', name: 'Crate 1', mode: 'dynamic', shape: 'box', size: [0.5, 0.5, 0.5], position: [0, 2.4, 0], rotation: [0, 0, 0, 1], mass: 3.5, friction: 0.65, restitution: 0.3 },
      { id: 'ball_1', name: 'Ball 1', mode: 'dynamic', shape: 'sphere', radius: 0.35, position: [1.2, 3.0, -0.4], rotation: [0, 0, 0, 1], mass: 1.25 }
    ],
    colliders: [
      { id: 'col_ground', bodyId: 'ground', shape: 'box', size: [12, 0.5, 12], isSensor: false, ccd: false },
      { id: 'col_crate', bodyId: 'crate_1', shape: 'box', size: [0.5, 0.5, 0.5], isSensor: false, ccd: true },
      { id: 'col_zone', bodyId: 'ball_1', shape: 'sphere', radius: 0.5, isSensor: true, ccd: false }
    ],
    constraints: [
      { id: 'hinge_1', kind: 'hinge', bodyA: 'ground', bodyB: 'crate_1', breakForce: 250, limits: [-0.8, 0.8] },
      { id: 'spring_1', kind: 'spring', bodyA: 'crate_1', bodyB: 'ball_1', breakForce: 120, limits: [0.5, 2.5] }
    ]
  });

  // Advance rigid world so crate_1 & ball_1 genuinely move before saving.
  const world = createRigidWorld(base);
  for (let i = 0; i < 45; i++) world.step(base.fixedDt);
  const movedCrate = world.getBody('crate_1');
  const movedBall = world.getBody('ball_1');
  assert.ok(movedCrate.position[1] < 2.4 - 0.5, 'Expected crate_1 to fall before snapshot');
  return createPhysicsScene({
    ...base,
    bodies: base.bodies.map((b) => {
      if (b.id === 'crate_1') return { ...b, position: [...movedCrate.position], rotation: [...movedCrate.rotation] };
      if (b.id === 'ball_1') return { ...b, position: [...movedBall.position], rotation: [...movedBall.rotation] };
      return b;
    })
  });
}

function makeFakeGlbBytes(extraBytes = 128) {
  const buf = new Uint8Array(12 + extraBytes);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, buf.length, true);
  for (let i = 12; i < buf.length; i++) buf[i] = (i * 17) & 0xff;
  return buf;
}

test('app.mjs captures bindGap7PhysicsPanel, writes physicsScene into createProject, and restores/resets on openProject', () => {
  const src = readAppSource();

  // 1. Captures bindGap7PhysicsPanel return handle and exposes it for verification.
  assert.match(
    src,
    /\bconst\s+gap7Physics\s*=\s*bindGap7PhysicsPanel\s*\(\s*\(\)\s*=>\s*viewport\s*,\s*scheduleCheckpoint/,
    'app.mjs must capture const gap7Physics = bindGap7PhysicsPanel(() => viewport, scheduleCheckpoint, ...)'
  );
  assert.match(
    src,
    /window\.__gap7Physics\s*=\s*gap7Physics/,
    'app.mjs should expose window.__gap7Physics = gap7Physics'
  );

  // 2. Every createProject({...}) builder in app.mjs persists physicsScene from gap7Physics.host.getScene().
  const createMatches = [...src.matchAll(/\bcreateProject\s*\(\s*\{[\s\S]*?\}\s*\)/g)];
  assert.ok(createMatches.length >= 1, 'Expected at least one createProject({...}) call in app.mjs');
  for (const m of createMatches) {
    // Gap 12 builds a standalone library asset from a benchmark; the open scene's physics must not leak into it.
    if (m[0].includes('Editable benchmark assembly')) continue;
    assert.match(
      m[0],
      /gap7Physics\?\.host\?\.getScene\?\.\(\)/,
      'Every createProject({...}) call in app.mjs must include physicsScene from gap7Physics?.host?.getScene?.()'
    );
    assert.match(
      m[0],
      /physicsScene\s*:\s*gap7Physics\.host\.getScene\(\)/,
      'createProject({...}) must write physicsScene: gap7Physics.host.getScene()'
    );
  }

  // 3. openProject restores project.physicsScene via loadScene (with setScene fallback) and resets when absent.
  const openSrc = extractFunctionSource(src, 'openProject');
  assert.match(openSrc, /project\.physicsScene/, 'openProject must inspect project.physicsScene');
  assert.match(openSrc, /gap7Physics\?\.host\?\.loadScene/, 'openProject must call gap7Physics.host.loadScene when available');
  assert.match(openSrc, /gap7Physics\?\.host\?\.setScene\?\.\(/, 'openProject must fall back to gap7Physics.host.setScene');
  assert.match(openSrc, /gap7Physics\?\.host\?\.reset\?\.\(\)/, 'openProject must reset gap7Physics.host cleanly when physicsScene is absent');

  // 4. All project open/import/recovery paths route through openProject.
  assert.match(src, /unpackProject\(data\)[\s\S]{0,120}openProject\(project\s*,\s*bytes\)/, 'MCP restore must call openProject');
  assert.match(src, /unpackProject\(base64ToBytes\(encoded\)\)[\s\S]{0,120}openProject\(project\s*,\s*bytes\)/, 'Native .scultaproject import must call openProject');
  assert.match(src, /openProject\(decoded\.project\s*,\s*decoded\.bytes\)/, 'Checkpoint recovery must call openProject');
});

test('project-core v5 JSON (serializeProject -> parseProject) preserves full physicsScene with moved bodies, colliders, constraints, gravity, seed, and qualityProfile', () => {
  const physicsScene = makeRichPhysicsScene();
  const project = createProject(
    {
      name: 'Physics Roundtrip JSON',
      script: 'box(1, 1, 1)',
      sceneSnapshot: { format: 'glb', data: 'Z2xURgIAAABAAAAA' },
      physicsScene
    },
    { id: 'phys-json-1', now: '2026-12-23T00:00:00.000Z' }
  );

  assert.equal(project.version, 5);
  assert.deepEqual(project.physicsScene, physicsScene);

  const json = serializeProject(project);
  const restored = parseProject(json);

  assert.equal(restored.version, 5);
  assert.deepEqual(restored.physicsScene, physicsScene);
  assert.equal(restored.physicsScene.seed, 4242);
  assert.equal(restored.physicsScene.qualityProfile, 'high');
  assert.deepEqual(restored.physicsScene.gravity, [0, -12.5, 0.25]);
  assert.equal(restored.physicsScene.bodies.length, 3);
  assert.equal(restored.physicsScene.colliders.length, 3);
  assert.equal(restored.physicsScene.constraints.length, 2);
  const crate = restored.physicsScene.bodies.find((b) => b.id === 'crate_1');
  assert.ok(crate.position[1] < 1.9, `Expected moved crate_1 Y < 1.9, got ${crate.position[1]}`);

  // updateProject preserves physicsScene when unchanged and clears cleanly on null.
  const renamed = updateProject(restored, { name: 'Renamed Physics' }, { now: '2026-12-23T01:00:00.000Z' });
  assert.deepEqual(renamed.physicsScene, physicsScene);
  const cleared = updateProject(restored, { physicsScene: null }, { now: '2026-12-23T02:00:00.000Z' });
  assert.equal('physicsScene' in cleared, false);
});

test('packed .scultaproject (packProject -> unpackProject) preserves full physicsScene alongside raw GLB bytes', () => {
  const physicsScene = makeRichPhysicsScene();
  const glb = makeFakeGlbBytes(256);
  const project = createProject(
    {
      name: 'Physics Packed Project',
      script: 'box(2, 2, 2)',
      physicsScene
    },
    { id: 'phys-pack-1', now: '2026-12-23T00:00:00.000Z' }
  );

  const packed = packProject(project, glb);
  const { project: unpacked, bytes } = unpackProject(packed);

  assert.equal(unpacked.version, 5);
  assert.equal(unpacked.sceneSnapshot, null);
  assert.deepEqual(bytes, glb);
  assert.deepEqual(unpacked.physicsScene, physicsScene);
  assert.equal(unpacked.physicsScene.seed, 4242);
  assert.equal(unpacked.physicsScene.qualityProfile, 'high');
  assert.deepEqual(unpacked.physicsScene.gravity, [0, -12.5, 0.25]);
  assert.equal(unpacked.physicsScene.colliders.length, 3);
  assert.equal(unpacked.physicsScene.constraints.length, 2);
});

test('legacy v4 and pre-Gap7 v5 projects load cleanly with no physicsScene and zero errors', () => {
  const legacyV4 = {
    format: 'sculta-project',
    version: 4,
    id: 'legacy-v4-phys',
    name: 'Pre-Physics V4',
    script: 'box(1, 1, 1)',
    sceneSnapshot: null,
    animationTracks: [],
    animationTime: 0,
    rigs: [{
      meshObjectId: 'mesh-1',
      bones: [{ id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }],
      tracks: []
    }],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z'
  };

  const migratedV4 = parseProject(JSON.stringify(legacyV4));
  assert.equal(migratedV4.version, 5);
  assert.equal('physicsScene' in migratedV4, false);
  assert.equal(migratedV4.rigs.length, 1);

  // Even if a malformed legacy v4 file somehow carried a physicsScene key, v4 migration ignores it safely.
  const v4WithExtra = parseProject({ ...legacyV4, physicsScene: { invalid: true } });
  assert.equal('physicsScene' in v4WithExtra, false);

  // Pre-Gap7 v5 project (no physicsScene field) also loads cleanly.
  const preGap7V5 = createProject(
    { name: 'Pre-Gap7 V5', script: 'box(1, 1, 1)' },
    { id: 'v5-no-phys', now: '2026-12-20T00:00:00.000Z' }
  );
  const parsedV5 = parseProject(serializeProject(preGap7V5));
  assert.equal('physicsScene' in parsedV5, false);

  // Exercise openProject's actual physics restore block against loadScene, setScene fallback, and legacy reset.
  const src = readAppSource();
  const openSrc = extractFunctionSource(src, 'openProject');
  const ifStart = openSrc.indexOf('if (project.physicsScene)');
  assert.notEqual(ifStart, -1, 'Expected if (project.physicsScene) block inside openProject');
  function findBlockEnd(text, fromIndex) {
    const openBrace = text.indexOf('{', fromIndex);
    assert.notEqual(openBrace, -1);
    let depth = 0;
    for (let i = openBrace; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') {
        depth--;
        if (depth === 0) return i + 1;
      }
    }
    throw new Error('Unterminated block');
  }
  const ifEnd = findBlockEnd(openSrc, ifStart);
  const elseIdx = openSrc.indexOf('else', ifEnd);
  assert.notEqual(elseIdx, -1, 'Expected else branch for legacy projects without physicsScene');
  const elseEnd = findBlockEnd(openSrc, elseIdx);
  const restoreBlock = openSrc.slice(ifStart, elseEnd);
  const runRestore = new Function('project', 'gap7Physics', restoreBlock);

  const calls = [];
  const hostWithLoad = {
    loadScene: (s) => calls.push(['loadScene', s.seed]),
    setScene: (s) => calls.push(['setScene', s.seed]),
    reset: () => calls.push(['reset'])
  };
  const rich = makeRichPhysicsScene();
  runRestore({ physicsScene: rich }, { host: hostWithLoad });
  runRestore(migratedV4, { host: hostWithLoad });
  assert.deepEqual(calls, [['loadScene', 4242], ['reset']]);

  const fallbackCalls = [];
  const hostFallback = {
    setScene: (s) => fallbackCalls.push(['setScene', s.seed]),
    reset: () => { throw new Error('harmless reset error'); }
  };
  runRestore({ physicsScene: rich }, { host: hostFallback });
  assert.doesNotThrow(() => runRestore(migratedV4, { host: hostFallback }));
  assert.deepEqual(fallbackCalls, [['setScene', 4242]]);

  // Null gap7Physics handle must not throw.
  assert.doesNotThrow(() => runRestore({ physicsScene: rich }, null));
  assert.doesNotThrow(() => runRestore(migratedV4, null));
});

test('addBakedPhysicsClip appends baked tracks non-destructively and never overwrites authored animation tracks', () => {
  const src = readAppSource();
  assert.match(src, /addBakedClip/, 'app.mjs must wire addBakedClip on gap7Physics host/options');

  const findSrc = extractFunctionSource(src, 'findPhysicsBakeTarget');
  const addSrc = extractFunctionSource(src, 'addBakedPhysicsClip');

  const crateObj = { name: 'crate_1', uuid: 'uuid-crate-1', userData: {} };
  const authoredObj = { name: 'hero_mesh', uuid: 'uuid-hero-1', userData: { scultaAnimationId: 'sculta-uuid-hero-1' } };
  const root = {
    traverse(fn) {
      fn(root);
      fn(crateObj);
      fn(authoredObj);
    }
  };

  const authoredTrack = createAnimationTrack('sculta-uuid-hero-1', [
    { time: 0, transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { time: 1, transform: { position: [5, 2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ]);
  const authoredBefore = structuredClone(authoredTrack);

  let panelRefreshes = 0;
  let checkpoints = 0;
  const mockViewport = {
    modelRoot: root,
    hasEdits: false,
    animationTracks: new Map([['sculta-uuid-hero-1', authoredTrack]]),
    animationObjectId(obj, create = false) {
      if (!obj) return null;
      obj.userData ||= {};
      if (!obj.userData.scultaAnimationId && create) obj.userData.scultaAnimationId = `sculta-${obj.uuid}`;
      return obj.userData.scultaAnimationId || null;
    }
  };
  const mockGap7Physics = { host: {} };

  const addBakedPhysicsClip = new Function(
    'viewport',
    'gap7Physics',
    'createAnimationTrack',
    'renderAnimationPanelSafe',
    'scheduleCheckpoint',
    `${findSrc}\n${addSrc}\nreturn addBakedPhysicsClip;`
  )(
    mockViewport,
    mockGap7Physics,
    createAnimationTrack,
    () => { panelRefreshes += 1; },
    () => { checkpoints += 1; }
  );

  const crateBake = bakeRigidBodyTrack({
    targetId: 'crate_1',
    fps: 30,
    solver: 'rigid-world',
    seed: 1337,
    samples: [
      { time: 0, position: [0, 1.5, 0], quaternion: [0, 0, 0, 1] },
      { time: 0.5, position: [0, 0.75, 0], quaternion: [0, 0, 0, 1] },
      { time: 1.0, position: [0, 0.25, 0], quaternion: [0, 0, 0, 1] }
    ]
  });

  const heroBake = bakeRigidBodyTrack({
    targetId: 'hero_mesh',
    fps: 30,
    solver: 'rigid-world',
    seed: 1337,
    samples: [
      { time: 0, position: [0, 9, 0], quaternion: [0, 0, 0, 1] },
      { time: 1.0, position: [0, 0, 0], quaternion: [0, 0, 0, 1] }
    ]
  });

  const orphanBake = bakeRigidBodyTrack({
    targetId: 'nonexistent_body',
    fps: 30,
    solver: 'rigid-world',
    seed: 1337,
    samples: [
      { time: 0, position: [0, 1, 0], quaternion: [0, 0, 0, 1] },
      { time: 1.0, position: [0, 0, 0], quaternion: [0, 0, 0, 1] }
    ]
  });

  const res1 = addBakedPhysicsClip([crateBake.track, heroBake.track, orphanBake.track], crateBake.contract);

  assert.equal(res1.ok, true);
  assert.deepEqual(res1.applied, ['sculta-uuid-crate-1']);
  assert.deepEqual(res1.preserved, ['sculta-uuid-hero-1']);
  assert.deepEqual(res1.skipped, ['nonexistent_body']);
  assert.equal(mockViewport.hasEdits, true);
  assert.equal(panelRefreshes, 1);
  assert.equal(checkpoints, 1);

  // Authored hero track MUST NOT be overwritten.
  assert.deepEqual(mockViewport.animationTracks.get('sculta-uuid-hero-1'), authoredBefore);
  // Newly baked crate track MUST be attached to the matching scene object's animation ID.
  const appliedCrateTrack = mockViewport.animationTracks.get('sculta-uuid-crate-1');
  assert.ok(appliedCrateTrack, 'Expected baked crate track to be added to viewport.animationTracks');
  assert.ok(appliedCrateTrack.keyframes.length >= 2);
  assert.equal(appliedCrateTrack.keyframes[0].transform.position[1], 1.5);
  assert.equal(appliedCrateTrack.keyframes.at(-1).transform.position[1], 0.25);
  // Orphan track MUST NOT pollute viewport.animationTracks.
  assert.equal(mockViewport.animationTracks.has('nonexistent_body'), false);

  // Baking a second time must NOT overwrite either the crate track or the first baked clip entry.
  const res2 = addBakedPhysicsClip([crateBake.track], crateBake.contract);
  assert.equal(res2.ok, true);
  assert.deepEqual(res2.applied, []);
  assert.deepEqual(res2.preserved, ['sculta-uuid-crate-1']);
  assert.equal(mockGap7Physics.host.bakedClips.length, 2);
  assert.notEqual(mockGap7Physics.host.bakedClips[0].id, mockGap7Physics.host.bakedClips[1].id);
});
