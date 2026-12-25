// G7.33 Roblox export workflows & preflight. Pure functions.
// IMPORTANT: Roblox Studio has NO native import for live XPBD/cloth/soft-body/liquid/volume
// solvers or arbitrary vertex-animation caches. Those are reported as unsupported, never converted silently.
import { ROBLOX_LIMITS } from './roblox-optimize.mjs';
import { makePhysicsIssue, validateBakeContract } from './physics-contract.mjs';

export const ROBLOX_PHYSICS_LIMITS = Object.freeze({
  maxTrianglesPerMesh: ROBLOX_LIMITS.maxTrianglesPerMesh, // 20,000 per mesh (Creator Hub: general specifications)
  maxInfluencesPerVertex: ROBLOX_LIMITS.maxInfluencesPerVertex,
  maxBoneNameLength: ROBLOX_LIMITS.maxBoneNameLength,
  maxFlipbookFps: 30, // ParticleEmitter.FlipbookFramerate max
  flipbookLayouts: Object.freeze({ Grid2x2: [2, 2], Grid4x4: [4, 4], Grid8x8: [8, 8] }),
  maxTextureSize: 1024, // flipbook sheets, not mesh textures
  singleAnimationTrackPerFbx: true,
  maxFragmentsPerPack: 256,
  maxCollisionProxiesPerBody: 32
});

export const UNSUPPORTED_SIMULATIONS = Object.freeze({
  xpbd: 'Live XPBD solver state',
  cloth: 'Live cloth simulation',
  'soft-body': 'Live soft-body simulation',
  liquid: 'Liquid/fluid simulation or meshes',
  volume: 'Volumetric smoke/fire caches',
  fracture: 'Live fracture dynamics',
  'vertex-cache': 'Per-vertex animation caches (no native MeshPart vertex animation)',
  'mesh-sequence': 'Changing-topology mesh sequences'
});

const NATIVE_NOTE = 'Roblox Studio has no native import for this simulation data; it is NOT included as live simulation.';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const issue = (code, sev, msg, extra) => makePhysicsIssue(code, sev, msg, extra);

/** Pick a ParticleEnum layout for N frames (Grid2x2/4x4/8x8 else Custom). */
export function chooseFlipbookLayout(columns, rows) {
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1) throw new RangeError('columns/rows must be positive integers.');
  for (const [name, [c, r]] of Object.entries(ROBLOX_PHYSICS_LIMITS.flipbookLayouts)) {
    if (c === columns && r === rows) return { FlipbookLayout: name };
  }
  return { FlipbookLayout: 'Custom', FlipbookSizeX: columns, FlipbookSizeY: rows };
}

/** ParticleEmitter flipbook metadata from a Sculta flipbook bake contract. */
export function buildFlipbookMetadata(bake, opts = {}) {
  const v = validateBakeContract(bake);
  if (!v.ok) throw new RangeError('Invalid flipbook bake contract.');
  if (bake.targetKind !== 'flipbook' || !bake.flipbook) throw new TypeError('A flipbook bake with descriptor is required.');
  const fb = bake.flipbook;
  const issues = [];
  const layout = chooseFlipbookLayout(fb.columns, fb.rows);
  if (fb.atlasWidth > ROBLOX_PHYSICS_LIMITS.maxTextureSize || fb.atlasHeight > ROBLOX_PHYSICS_LIMITS.maxTextureSize) {
    issues.push(issue('ROBLOX_FLIPBOOK_ATLAS_SIZE', 'error', `Atlas ${fb.atlasWidth}x${fb.atlasHeight} exceeds ${ROBLOX_PHYSICS_LIMITS.maxTextureSize}px.`));
  }
  if (fb.atlasWidth % fb.columns !== 0 || fb.atlasHeight % fb.rows !== 0) {
    issues.push(issue('ROBLOX_FLIPBOOK_NOT_MULTIPLE', 'error', 'Atlas size must be an exact multiple of the flipbook layout.'));
  }
  if (fb.frameCount < fb.columns * fb.rows) {
    issues.push(issue('ROBLOX_FLIPBOOK_PARTIAL_GRID', 'warning', 'Unused grid cells will be played as blank frames; fill the grid or trim rows.'));
  }
  const rate = Math.min(bake.fps, ROBLOX_PHYSICS_LIMITS.maxFlipbookFps);
  if (bake.fps > ROBLOX_PHYSICS_LIMITS.maxFlipbookFps) {
    issues.push(issue('ROBLOX_FLIPBOOK_FPS_CLAMPED', 'warning', `Flipbook framerate clamped from ${bake.fps} to ${ROBLOX_PHYSICS_LIMITS.maxFlipbookFps} fps.`));
  }
  const mode = opts.mode ?? (fb.loop === false ? 'OneShot' : 'Loop');
  if (!['Loop', 'OneShot', 'PingPong', 'Random'].includes(mode)) throw new RangeError('Invalid FlipbookMode.');
  issues.push(issue('ROBLOX_FLIPBOOK_APPROXIMATION', 'info', 'Flipbook is a baked 2D approximation of the simulation, not a live volume.'));
  return {
    emitter: {
      ...layout,
      FlipbookMode: mode,
      FlipbookFramerate: { min: rate, max: rate },
      FlipbookStartRandom: false,
      FlipbookBlendFrames: opts.blendFrames === true,
      Texture: opts.textureAssetId ?? null
    },
    atlas: { width: fb.atlasWidth, height: fb.atlasHeight, frameWidth: fb.frameWidth, frameHeight: fb.frameHeight, frameCount: fb.frameCount },
    issues
  };
}

function boxFromBounds(b) {
  if (!b || !Array.isArray(b.min) || !Array.isArray(b.max) || b.min.length !== 3 || b.max.length !== 3 || ![...b.min, ...b.max].every(fin)) {
    throw new RangeError('Collider bounds must be finite {min:[3],max:[3]}.');
  }
  return {
    size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]],
    center: [(b.max[0] + b.min[0]) / 2, (b.max[1] + b.min[1]) / 2, (b.max[2] + b.min[2]) / 2]
  };
}

/**
 * Convert one Sculta collider into a Roblox-safe proxy. Roblox collision is Block/Ball/Cylinder parts
 * or MeshPart CollisionFidelity Box/Hull; arbitrary triangle meshes are simplified, never copied 1:1.
 */
export function createCollisionProxy(collider) {
  if (!collider || typeof collider !== 'object') throw new TypeError('Collider must be an object.');
  const id = String(collider.id ?? '');
  const issues = [];
  let proxy;
  switch (collider.shape) {
    case 'box': {
      const s = collider.halfExtents;
      if (!Array.isArray(s) || s.length !== 3 || !s.every((x) => fin(x) && x > 0)) throw new RangeError('box halfExtents must be 3 finite positive numbers.');
      proxy = { id, robloxClass: 'Part', Shape: 'Block', Size: s.map((x) => x * 2) };
      break;
    }
    case 'sphere': {
      if (!fin(collider.radius) || collider.radius <= 0) throw new RangeError('sphere radius must be finite > 0.');
      proxy = { id, robloxClass: 'Part', Shape: 'Ball', Size: [collider.radius * 2, collider.radius * 2, collider.radius * 2] };
      break;
    }
    case 'cylinder': {
      if (!fin(collider.radius) || !fin(collider.height) || collider.radius <= 0 || collider.height <= 0) throw new RangeError('cylinder needs finite positive radius/height.');
      proxy = { id, robloxClass: 'Part', Shape: 'Cylinder', Size: [collider.height, collider.radius * 2, collider.radius * 2] };
      break;
    }
    case 'capsule': {
      if (!fin(collider.radius) || !fin(collider.height) || collider.radius <= 0 || collider.height <= 0) throw new RangeError('capsule needs finite positive radius/height.');
      proxy = { id, robloxClass: 'Part', Shape: 'Cylinder', Size: [collider.height, collider.radius * 2, collider.radius * 2], approximatedFrom: 'capsule' };
      issues.push(issue('ROBLOX_COLLIDER_CAPSULE', 'warning', `Capsule "${id}" has no Roblox primitive; approximated by a cylinder.`, { id }));
      break;
    }
    case 'convexHull':
    case 'triangleMesh': {
      const box = boxFromBounds(collider.bounds);
      const tris = collider.triangleCount ?? 0;
      if (!fin(tris) || tris < 0) throw new RangeError('triangleCount must be finite >= 0.');
      const fidelity = collider.shape === 'convexHull' ? 'Hull' : 'Box';
      proxy = { id, robloxClass: 'MeshPart', CollisionFidelity: fidelity, Size: box.size, Center: box.center, approximatedFrom: collider.shape };
      issues.push(issue('ROBLOX_COLLIDER_SIMPLIFIED', 'warning', `${collider.shape} "${id}" simplified to ${fidelity} collision fidelity.`, { id }));
      if (tris > ROBLOX_PHYSICS_LIMITS.maxTrianglesPerMesh) issues.push(issue('ROBLOX_MESH_TRIANGLE_LIMIT', 'error', `Collider mesh "${id}" has ${tris} triangles; Roblox limit is ${ROBLOX_PHYSICS_LIMITS.maxTrianglesPerMesh}.`, { id }));
      break;
    }
    case 'compound': {
      if (!Array.isArray(collider.children) || !collider.children.length) throw new RangeError('compound collider requires children.');
      if (collider.children.length > ROBLOX_PHYSICS_LIMITS.maxCollisionProxiesPerBody) {
        issues.push(issue('ROBLOX_COMPOUND_TOO_MANY', 'warning', `Compound "${id}" has ${collider.children.length} children; keep <= ${ROBLOX_PHYSICS_LIMITS.maxCollisionProxiesPerBody}.`, { id }));
      }
      const kids = collider.children.map((c, i) => createCollisionProxy({ id: `${id}/${c.id ?? i}`, ...c }));
      proxy = { id, robloxClass: 'Model', children: kids.map((k) => k.proxy) };
      for (const k of kids) issues.push(...k.issues);
      break;
    }
    default:
      throw new RangeError(`Unsupported collider shape "${String(collider.shape)}".`);
  }
  return { proxy, issues };
}

/** Static fracture fragment pack: pre-split MeshParts, no live fracture dynamics. */
export function buildFragmentPack(fragments, opts = {}) {
  if (!Array.isArray(fragments) || !fragments.length) throw new TypeError('fragments must be a non-empty array.');
  const issues = [];
  if (fragments.length > ROBLOX_PHYSICS_LIMITS.maxFragmentsPerPack) {
    issues.push(issue('ROBLOX_FRAGMENT_COUNT', 'error', `Fragment pack has ${fragments.length} pieces; cap is ${ROBLOX_PHYSICS_LIMITS.maxFragmentsPerPack}.`));
  }
  const seen = new Set();
  const parts = fragments.map((f, i) => {
    const id = String(f?.id ?? '');
    if (!id) throw new TypeError(`Fragment ${i} requires an id.`);
    if (seen.has(id)) throw new RangeError(`Duplicate fragment id "${id}".`);
    seen.add(id);
    const box = boxFromBounds(f.bounds);
    const tris = f.triangleCount;
    if (!Number.isInteger(tris) || tris < 1) throw new RangeError(`Fragment "${id}" triangleCount must be a positive integer.`);
    if (tris > ROBLOX_PHYSICS_LIMITS.maxTrianglesPerMesh) issues.push(issue('ROBLOX_MESH_TRIANGLE_LIMIT', 'error', `Fragment "${id}" has ${tris} triangles; limit ${ROBLOX_PHYSICS_LIMITS.maxTrianglesPerMesh}.`, { id }));
    return { id, robloxClass: 'MeshPart', Anchored: opts.anchored !== false, CollisionFidelity: 'Hull', Size: box.size, Center: box.center, triangleCount: tris };
  });
  issues.push(issue('ROBLOX_FRACTURE_STATIC', 'info', 'Fragments export as static MeshParts; fracture timing/dynamics must be scripted in Roblox (e.g. unanchor + impulse).'));
  return { parts, issues };
}

function checkClip(clip, issues) {
  const id = String(clip?.id ?? '');
  if (!clip || !Array.isArray(clip.tracks) || !clip.tracks.length) { issues.push(issue('ROBLOX_ANIM_EMPTY', 'error', `Clip "${id}" has no tracks.`, { id })); return; }
  if (!fin(clip.duration) || clip.duration <= 0) issues.push(issue('ROBLOX_ANIM_DURATION', 'error', `Clip "${id}" has invalid duration.`, { id }));
  for (const t of clip.tracks) {
    if (typeof t.objectId !== 'string' || t.objectId.length > ROBLOX_PHYSICS_LIMITS.maxBoneNameLength) {
      issues.push(issue('ROBLOX_BONE_NAME', 'error', `Bone/object id "${String(t.objectId).slice(0, 40)}" exceeds ${ROBLOX_PHYSICS_LIMITS.maxBoneNameLength} chars.`, { id: t.objectId }));
    }
    for (const k of t.keyframes ?? []) {
      const tr = k.transform;
      const ok = tr && [...tr.position, ...tr.quaternion, ...tr.scale].every(fin);
      if (!ok) { issues.push(issue('ROBLOX_ANIM_NONFINITE', 'error', `Track "${t.objectId}" has non-finite keys.`, { id: t.objectId })); break; }
    }
    const scaled = (t.keyframes ?? []).some((k) => k.transform.scale.some((s) => Math.abs(s - 1) > 1e-6));
    if (scaled) issues.push(issue('ROBLOX_ANIM_SCALE', 'warning', `Track "${t.objectId}" animates scale; Roblox keyframes support position/rotation only, scale will be dropped.`, { id: t.objectId }));
  }
}

/**
 * Export preflight + bundle. input: { clips[], colliders[], fragments[], flipbooks[] (bake contracts),
 * simulations[] ({id, kind}) } . Never claims native import of live simulation.
 */
export function buildRobloxExportBundle(input = {}) {
  const issues = [];
  const bundle = { animations: [], collisionProxies: [], fragmentPack: null, flipbooks: [], unsupported: [] };

  const clips = input.clips ?? [];
  for (const clip of clips) {
    checkClip(clip, issues);
    bundle.animations.push({ clipId: clip.id, name: clip.name, duration: clip.duration, tracks: clip.tracks, exportAs: 'separate-fbx' });
  }
  if (clips.length > 1) {
    issues.push(issue('ROBLOX_ANIM_SINGLE_TRACK', 'warning', 'Roblox FBX import carries a single animation track per export; clips are emitted as separate exports.'));
  }
  for (const c of input.colliders ?? []) {
    const r = createCollisionProxy(c);
    bundle.collisionProxies.push(r.proxy);
    issues.push(...r.issues);
  }
  if (input.fragments?.length) {
    const r = buildFragmentPack(input.fragments, input.fragmentOptions);
    bundle.fragmentPack = { parts: r.parts };
    issues.push(...r.issues);
  }
  for (const fb of input.flipbooks ?? []) {
    const r = buildFlipbookMetadata(fb, input.flipbookOptions);
    bundle.flipbooks.push({ targetId: fb.targetId, ...r.emitter, atlas: r.atlas });
    issues.push(...r.issues);
  }
  for (const sim of input.simulations ?? []) {
    const label = UNSUPPORTED_SIMULATIONS[sim.kind];
    if (label) {
      bundle.unsupported.push({ id: String(sim.id ?? ''), kind: sim.kind, reason: `${label}: ${NATIVE_NOTE}`, alternative: sim.kind === 'fracture' ? 'fragment pack' : (sim.kind === 'volume' || sim.kind === 'liquid') ? 'flipbook effect' : 'bake to skeletal/object animation only if topology is unchanged' });
      issues.push(issue('ROBLOX_UNSUPPORTED_SIMULATION', 'warning', `${label} "${sim.id ?? ''}" is not exported as live simulation. ${NATIVE_NOTE}`, { id: sim.id }));
    } else {
      issues.push(issue('ROBLOX_SIMULATION_UNKNOWN', 'warning', `Unknown simulation kind "${String(sim.kind)}"; not exported.`, { id: sim.id }));
    }
  }
  for (const b of input.bakes ?? []) {
    if (b.targetKind === 'vertex-cache' || b.targetKind === 'mesh-sequence') {
      bundle.unsupported.push({ id: b.targetId, kind: b.targetKind, reason: `${UNSUPPORTED_SIMULATIONS[b.targetKind]}: ${NATIVE_NOTE}`, alternative: 'flipbook effect or static fragment pack' });
      issues.push(issue('ROBLOX_UNSUPPORTED_SIMULATION', 'warning', `Bake "${b.targetId}" (${b.targetKind}) is not natively importable into Roblox and was left out.`, { id: b.targetId }));
    }
  }
  const errors = issues.filter((i) => i.severity === 'error').length;
  const report = {
    schema: 'sculta.roblox-physics-preflight',
    version: 1,
    ok: errors === 0,
    nativeLiveSimulationImport: false,
    errorCount: errors,
    warningCount: issues.filter((i) => i.severity === 'warning').length,
    unsupportedCount: bundle.unsupported.length,
    issues
  };
  return { bundle, report };
}
