import {guardStep} from './quality-physics.mjs';
// Gap 7 (G7.05): Standalone Physics Scene Editor Panel + Typed MCP Tools.
// Exports PHYSICS_MCP_TOOLS (validated with validatePhysicsMcpTools) and
// registerPhysicsPanel(host) (guarded with assertPhysicsPanelHost).
// Uses unique DOM IDs prefixed with `gap7-physics-` and >=44px mobile touch targets.
// Zero imports from other in-progress Gap 7 worker modules.

import { attachConstraint, createConstraint, validateConstraintSpec } from './physics-constraints.mjs';
import {
  BODY_MODES,
  COLLIDER_SHAPES,
  CONSTRAINT_KINDS,
  QUALITY_PROFILES,
  assertPhysicsPanelHost,
  createBakeSampleContract,
  createPhysicsScene,
  failResult,
  makePhysicsIssue,
  okResult,
  restoreScene,
  snapshotScene,
  validatePhysicsMcpTools,
  validatePhysicsScene
} from './physics-contract.mjs';
import {
  PROFILE_BUDGETS,
  checkSceneBudget,
  measureSceneComplexity,
  resolveProfile
} from './physics-perf.mjs';
import { NARROW_LIMITS, hullPolytope } from './physics-narrow.mjs';
import { createRigidWorld } from './physics-world.mjs';
import { BAKE_LIMITS, bakeRigidBodyTrack } from './physics-bake.mjs';

const BODY_MODE_SET = new Set(BODY_MODES);
const COLLIDER_SHAPE_SET = new Set(COLLIDER_SHAPES);
const CONSTRAINT_KIND_SET = new Set(CONSTRAINT_KINDS);

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPositiveNum(v) {
  return isFiniteNum(v) && v > 0;
}

function isVec3(v) {
  return Array.isArray(v) && v.length === 3 && v.every(isFiniteNum);
}

function isPositiveVec3(v) {
  return Array.isArray(v) && v.length === 3 && v.every(isPositiveNum);
}

function isValidQuat(v) {
  return Array.isArray(v) && v.length === 4 && v.every(isFiniteNum) && Math.hypot(...v) >= 1e-6;
}

const isLimitPair = (v) => Array.isArray(v) && v.length === 2 && v.every(isFiniteNum) && v[0] <= v[1];
const badLimits = () => failResult([makePhysicsIssue('PHYS_LIMITS_INVALID', 'error', 'limits must be [min, max] with finite numbers.')]);

function clampNum(v, lo, hi, fallback) {
  if (!isFiniteNum(v)) return fallback;
  return Math.max(lo, Math.min(hi, v));
}

const WORLD_SHAPES = new Set(['box', 'sphere', 'capsule', 'cylinder', 'convexHull', 'triangleMesh']);

function adaptSceneBodyForWorld(body, collider, surface) {
  const mode = BODY_MODE_SET.has(body.mode) ? body.mode : 'dynamic';
  const rawShape = body.shape ?? collider?.shape ?? 'box';
  const points = body.points ?? collider?.points;
  let shape = WORLD_SHAPES.has(rawShape) ? rawShape : 'box';
  if (shape === 'convexHull' && !Array.isArray(points)) shape = 'box';
  const mesh = shape === 'triangleMesh' && mode === 'static' ? surface?.(body) : null;
  if (shape === 'triangleMesh' && !mesh) shape = 'box';

  let halfExtents = [0.5, 0.5, 0.5];
  if (isPositiveVec3(body.halfExtents)) {
    halfExtents = [...body.halfExtents];
  } else if (isPositiveVec3(body.size)) {
    halfExtents = body.size.map((s) => s * 0.5);
  } else if (isPositiveVec3(collider?.halfExtents)) {
    halfExtents = [...collider.halfExtents];
  } else if (isPositiveVec3(collider?.size)) {
    halfExtents = collider.size.map((s) => s * 0.5);
  } else if (isPositiveNum(body.radius ?? collider?.radius)) {
    const r = body.radius ?? collider.radius;
    halfExtents = [r, r, r];
  }

  let radius = 0.5;
  if (isPositiveNum(body.radius)) {
    radius = body.radius;
  } else if (isPositiveNum(collider?.radius)) {
    radius = collider.radius;
  } else if (isPositiveVec3(body.size)) {
    radius = Math.max(...body.size) * 0.5;
  } else if (isPositiveVec3(collider?.size)) {
    radius = Math.max(...collider.size) * 0.5;
  }

  // A collider size is the full width, height and depth; a capsule's height includes both caps.
  const height = body.size?.[1] ?? collider?.size?.[1] ?? 0;
  const halfHeight = isPositiveNum(body.halfHeight) ? body.halfHeight : isPositiveNum(height)
    ? Math.max(height / 2 - (shape === 'capsule' ? radius : 0), radius * 0.01) : 0.5;

  const groupRaw = body.group ?? body.collisionGroup ?? 1;
  const maskRaw = body.mask ?? body.collisionMask ?? 0xffff;

  return {
    id: String(body.id),
    mode,
    shape,
    halfExtents,
    radius,
    ...(shape === 'capsule' || shape === 'cylinder' ? { halfHeight } : {}),
    ...(shape === 'convexHull' ? { points } : {}),
    ...(mesh ? { mesh } : {}),
    ...(Array.isArray(body.ignore) ? { ignore: body.ignore } : {}),
    mass: isPositiveNum(body.mass) ? Math.min(1e6, body.mass) : 1,
    position: isVec3(body.position) ? [...body.position] : [0, 0, 0],
    rotation: isValidQuat(body.rotation) ? [...body.rotation] : [0, 0, 0, 1],
    linearVelocity: isVec3(body.linearVelocity) ? [...body.linearVelocity] : [0, 0, 0],
    angularVelocity: isVec3(body.angularVelocity) ? [...body.angularVelocity] : [0, 0, 0],
    gravityScale: clampNum(body.gravityScale, -100, 100, 1),
    linearDamping: clampNum(body.linearDamping, 0, 100, 0),
    angularDamping: clampNum(body.angularDamping, 0, 100, 0.05),
    friction: clampNum(body.friction, 0, 10, 0.5),
    restitution: clampNum(body.restitution, 0, 1, 0),
    // A body with only a sensor collider is a trigger volume: things pass through it.
    ...(collider?.isSensor ? { group: 0, mask: 0 } : {
    group: Number.isInteger(groupRaw) && groupRaw >= 0 && groupRaw <= 0xffffffff ? groupRaw : 1,
    mask: Number.isInteger(maskRaw) && maskRaw >= 0 && maskRaw <= 0xffffffff ? maskRaw : 0xffff }),
    allowSleep: body.allowSleep !== false
  };
}

/** Joint spec for the solver. Joints without anchors are pinned at body A as the bodies stand now. */
function attachSceneConstraint(spec, bodies) {
  const pivot = bodies.find((b) => b.id === spec.bodyA) ?? bodies.find((b) => b.id === spec.bodyB);
  const pinned = spec.anchorA || spec.anchorB || spec.worldAnchor || ['distance', 'spring'].includes(spec.kind);
  const full = { ...spec, breakForce: spec.breakForce || null };
  if (spec.refRotation) return createConstraint(full, new Set(bodies.map((b) => b.id)));
  return attachConstraint(bodies, pinned ? full : { ...full, worldAnchor: pivot?.position });
}

/** `surface(body)` supplies the triangles of a static triangleMesh body; without it that body is a box. */
export function createWorldFromPhysicsScene(scene, surface) {
  const safeScene = snapshotScene(scene ?? createPhysicsScene());
  const colliderByBody = new Map();
  for (const col of safeScene.colliders ?? []) {
    if (!col || typeof col.bodyId !== 'string') continue;
    const prev = colliderByBody.get(col.bodyId);
    if (!prev || (prev.isSensor && !col.isSensor)) {
      colliderByBody.set(col.bodyId, col);
    }
  }
  const seen = new Set();
  const bodies = [];
  for (const b of safeScene.bodies ?? []) {
    if (!b || typeof b.id !== 'string' || !b.id.trim() || seen.has(b.id)) continue;
    seen.add(b.id);
    bodies.push(adaptSceneBodyForWorld(b, colliderByBody.get(b.id), surface));
  }
  const fixedDt = clampNum(safeScene.fixedDt, 1e-4, 0.1, 1 / 60);
  const maxSubsteps = Number.isInteger(safeScene.maxSubsteps) ? Math.max(1, Math.min(32, safeScene.maxSubsteps)) : 4;
  const gravity = isVec3(safeScene.gravity) ? [...safeScene.gravity] : [0, -9.81, 0];
  return createRigidWorld({
    seed: safeScene.seed ?? 1337,
    fixedDt,
    maxSubsteps,
    gravity,
    bodies,
    constraints: (safeScene.constraints ?? []).flatMap((c) => {
      // An older scene can hold a joint to a deleted body; the rest of it still has to run.
      try { return [attachSceneConstraint(c, bodies)]; } catch { return []; }
    })
  });
}

export function syncWorldToScene(world, scene) {
  const next = snapshotScene(scene ?? createPhysicsScene());
  const byId = new Map((world?.bodies?.() ?? []).map((b) => [b.id, b]));
  next.bodies = next.bodies.map((b) => {
    const wb = byId.get(b.id);
    if (!wb) return b;
    return {
      ...b,
      position: [...wb.position],
      rotation: [...wb.rotation],
      linearVelocity: [...wb.linearVelocity],
      angularVelocity: [...wb.angularVelocity],
      sleeping: Boolean(wb.sleeping)
    };
  });
  const joints = new Map((world?.constraints?.() ?? []).map((c) => [c.id, c]));
  next.constraints = (next.constraints ?? []).map((c) => (joints.get(c.id)?.broken ? { ...c, broken: true, enabled: false } : c));
  return next;
}

export function formatLiveBodySummary(scene) {
  const bodies = Array.isArray(scene?.bodies) ? scene.bodies : [];
  const dynamic = bodies.filter((b) => b && b.mode === 'dynamic' && isVec3(b.position));
  const list = (dynamic.length ? dynamic : bodies.filter((b) => b && isVec3(b.position))).slice(0, 3);
  if (!list.length) return '';
  return list.map((b) => `${b.id} y=${b.position[1].toFixed(3)}m`).join(', ');
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function runPhysicsBake(scene, args = {}, surface) {
  const clonedScene = snapshotScene(scene ?? createPhysicsScene());
  const targetKind = args.targetKind ?? 'object';
  const topologyChanging = Boolean(args.topologyChanging);
  const fps = args.fps === undefined ? 30 : Number(args.fps);
  const startTime = args.startTime === undefined ? 0 : Number(args.startTime);
  const durationSec = args.endTime !== undefined
    ? Number(args.endTime) - startTime
    : Number(args.durationSec ?? 2);
  const endTime = args.endTime !== undefined ? Number(args.endTime) : startTime + durationSec;

  if (!isFiniteNum(fps) || fps <= 0 || fps > BAKE_LIMITS.maxFps) {
    return failResult([makePhysicsIssue('BAKE_FPS_INVALID', 'error', `fps must be in (0, ${BAKE_LIMITS.maxFps}].`)]);
  }
  if (!isFiniteNum(startTime) || !isFiniteNum(endTime) || startTime < 0 || endTime < startTime) {
    return failResult([makePhysicsIssue('BAKE_TIME_INVALID', 'error', 'Invalid bake time range: endTime must be >= startTime >= 0.')]);
  }
  const duration = endTime - startTime;
  const requestedTargetId = typeof args.targetId === 'string' ? args.targetId.trim() : '';

  try {
    createBakeSampleContract({
      targetKind,
      targetId: requestedTargetId || 'all',
      space: args.space ?? 'local',
      units: 'm',
      fps,
      startTime: 0,
      endTime: duration,
      topologyChanging,
      provenance: { solver: 'sculta-rigid-world', seed: clonedScene.seed, profile: clonedScene.qualityProfile }
    });
  } catch (err) {
    return failResult([makePhysicsIssue('BAKE_CONTRACT_ERROR', 'error', err.message)]);
  }

  let targetBodies = [];
  if (!requestedTargetId || requestedTargetId === '*' || requestedTargetId === 'all' || requestedTargetId === 'scene') {
    const dyn = clonedScene.bodies.filter((b) => b && b.mode === 'dynamic');
    targetBodies = dyn.length ? dyn : clonedScene.bodies.filter(Boolean);
  } else {
    const match = clonedScene.bodies.find((b) => b && b.id === requestedTargetId);
    if (!match) {
      return failResult([makePhysicsIssue('PHYS_BODY_NOT_FOUND', 'error', `Bake target body "${requestedTargetId}" not found.`)]);
    }
    targetBodies = [match];
  }

  if (!targetBodies.length) {
    return failResult([makePhysicsIssue('PHYS_BAKE_NO_TARGETS', 'error', 'No rigid bodies available to bake.')]);
  }

  const rolloutWorld = createWorldFromPhysicsScene(clonedScene, surface);
  const dt = rolloutWorld.fixedDt;
  const maxTotalSteps = BAKE_LIMITS.maxSamples * 4;

  // Advance to startTime if baking a slice starting after t=0.
  let guardSteps = 0;
  while (rolloutWorld.time + 1e-9 < startTime && guardSteps < maxTotalSteps) {
    rolloutWorld.stepFixed(dt);
    guardSteps += 1;
  }

  const samplesById = new Map(targetBodies.map((b) => [b.id, []]));
  const recordSample = () => {
    const t = rolloutWorld.time;
    for (const b of targetBodies) {
      const wb = rolloutWorld.getBody(b.id);
      if (!wb) continue;
      samplesById.get(b.id).push({
        time: t,
        position: [...wb.position],
        quaternion: [...wb.rotation],
        scale: [1, 1, 1]
      });
    }
  };

  recordSample();
  let simSteps = 0;
  const neededSteps = Math.max(duration > 0 ? 1 : 0, Math.ceil((endTime - rolloutWorld.time) / dt - 1e-9));
  if (neededSteps > maxTotalSteps) {
    return failResult([makePhysicsIssue('BAKE_DURATION_LIMIT', 'error', 'Bake rollout exceeds maximum step limit.')]);
  }
  while (rolloutWorld.time < endTime - 1e-9 && simSteps < maxTotalSteps) {
    rolloutWorld.stepFixed(dt);
    simSteps += 1;
    recordSample();
  }

  const tracks = [];
  const perBody = {};
  let totalKeys = 0;
  let totalDense = 0;
  let maxPosError = 0;
  let maxRotError = 0;
  let maxScaleError = 0;
  let maxDisplacement = 0;
  let maxNetDisplacement = 0;
  let primaryStartY = null;
  let primaryEndY = null;
  let primaryDy = 0;

  try {
    for (const body of targetBodies) {
      const samples = samplesById.get(body.id);
      const baked = bakeRigidBodyTrack({
        targetId: body.id,
        samples,
        fps,
        startTime,
        endTime,
        space: args.space ?? 'local',
        tolerances: args.tolerances,
        reduce: args.reduce,
        solver: 'sculta-rigid-world',
        seed: clonedScene.seed
      });
      tracks.push(baked.track);
      totalKeys += baked.metrics.keyCount;
      totalDense += baked.metrics.denseCount;
      maxPosError = Math.max(maxPosError, baked.metrics.position);
      maxRotError = Math.max(maxRotError, baked.metrics.rotation);
      maxScaleError = Math.max(maxScaleError, baked.metrics.scale);

      const keys = baked.track.keyframes;
      const firstPos = keys[0]?.transform?.position ?? [0, 0, 0];
      const lastPos = keys[keys.length - 1]?.transform?.position ?? firstPos;
      const netDisp = dist3(firstPos, lastPos);
      let peakDisp = netDisp;
      for (const kf of keys) {
        const d = dist3(firstPos, kf.transform.position);
        if (d > peakDisp) peakDisp = d;
      }
      const dy = lastPos[1] - firstPos[1];
      if (primaryStartY === null) {
        primaryStartY = firstPos[1];
        primaryEndY = lastPos[1];
        primaryDy = dy;
      }
      maxDisplacement = Math.max(maxDisplacement, peakDisp);
      maxNetDisplacement = Math.max(maxNetDisplacement, netDisp);
      perBody[body.id] = {
        keyCount: baked.metrics.keyCount,
        denseCount: baked.metrics.denseCount,
        maxPosError: baked.metrics.position,
        maxRotError: baked.metrics.rotation,
        displacement: peakDisp,
        netDisplacement: netDisp,
        startY: firstPos[1],
        endY: lastPos[1],
        dy
      };
    }

    const contract = createBakeSampleContract({
      targetKind,
      targetId: targetBodies.length === 1 ? targetBodies[0].id : (requestedTargetId || 'all'),
      space: args.space ?? 'local',
      units: 'm',
      fps,
      startTime: 0,
      endTime: duration,
      topologyChanging,
      interpolation: 'linear',
      maxError: maxPosError,
      provenance: {
        solver: 'sculta-rigid-world',
        seed: clonedScene.seed,
        profile: clonedScene.qualityProfile,
        bakedBy: 'sculta.physics-bake',
        trackCount: tracks.length,
        denseSamples: totalDense,
        keyframes: totalKeys,
        maxPositionError: maxPosError,
        maxRotationErrorRad: maxRotError,
        maxScaleError: maxScaleError,
        displacement: maxDisplacement
      },
      tracks
    });

    const metrics = {
      trackCount: tracks.length,
      keyCount: totalKeys,
      keyframeCount: totalKeys,
      denseCount: totalDense,
      maxPosError,
      maxRotError,
      maxScaleError,
      position: maxPosError,
      rotation: maxRotError,
      scale: maxScaleError,
      displacement: maxDisplacement,
      netDisplacement: maxNetDisplacement,
      startY: primaryStartY ?? 0,
      endY: primaryEndY ?? 0,
      dy: primaryDy,
      perBody
    };

    return okResult({ contract, bake: contract, tracks, metrics });
  } catch (err) {
    return failResult([makePhysicsIssue('BAKE_CONTRACT_ERROR', 'error', err.message)]);
  }
}

function getSceneFromCtx(ctx) {
  const raw = typeof ctx?.getScene === 'function' ? ctx.getScene() : ctx?.scene;
  if (!raw) return createPhysicsScene();
  return snapshotScene(raw);
}

function commitScene(ctx, nextScene, label) {
  const valid = validatePhysicsScene(nextScene);
  if (!valid.ok) return valid;
  if (typeof ctx?.pushUndo === 'function') {
    ctx.pushUndo(getSceneFromCtx(ctx), label);
  }
  if (typeof ctx?.setScene === 'function') {
    ctx.setScene(valid.value, { label });
  }
  return okResult(valid.value, valid.issues);
}

function checkApproval(ctx, action) {
  if (ctx?.requireApproval === true && ctx?.approved !== true) {
    return failResult([
      makePhysicsIssue('PHYS_APPROVAL_REQUIRED', 'error', `Approval required before destructive physics action "${action}".`)
    ]);
  }
  return null;
}

function makeEntityId(prefix, existingList, requestedId) {
  if (typeof requestedId === 'string' && requestedId.trim()) return requestedId.trim();
  const used = new Set((existingList ?? []).map((x) => x?.id));
  let idx = (existingList?.length ?? 0) + 1;
  while (used.has(`${prefix}-${idx}`)) idx += 1;
  return `${prefix}-${idx}`;
}

const modelTool = (run) => (ctx, args = {}) => {
  if (typeof ctx?.dropModel !== 'function') return failResult([makePhysicsIssue('PHYS_NO_MODEL', 'error', 'The live editor is needed to drop a model.')]);
  try { return okResult(run(ctx, args)); } catch (error) { return failResult([makePhysicsIssue('PHYS_MODEL_INVALID', 'error', error.message)]); }
};

const simTool = (run) => (ctx, args = {}) => {
  if (typeof ctx?.startSim !== 'function') return failResult([makePhysicsIssue('PHYS_NO_MODEL', 'error', 'The live editor is needed for this.')]);
  const refuse = (error) => failResult([makePhysicsIssue('PHYS_MODEL_INVALID', 'error', error.message)]);
  try { const result = run(ctx.sim, args, ctx); return result?.then ? result.then(okResult, refuse) : okResult(result); } catch (error) { return refuse(error); }
};

export const PHYSICS_MCP_TOOLS = Object.freeze([
  {
    name: 'sculta_phys_sim_start',
    description: "Run jelly, cloth, liquid or tearing fabric on the visible model. soft: the model (or selected part) falls as jelly. cloth: a sheet drapes over it. liquid: liquid pours on it, or into it if it is hollow. tear: stretchy fabric that rips when pulled; then use sculta_phys_sim_rip. cloth and liquid also work on a rigged model in its current pose; tight tear fabric is put on in its rest pose, and the pose comes back after. Shows a preview; the model itself stays unchanged. Then use sculta_phys_sim_step, sculta_render to look, and sculta_phys_sim_end.",
    inputSchema: {"type": "object", "properties": {"kind": {"type": "string", "enum": ["soft", "cloth", "liquid", "tear"]}, "fps": {"type": "integer", "enum": [12, 24, 30, 60], "description": "pictures recorded each second for the animation, 12 if left out"}, "shape": {"type": "string", "enum": ["wrap", "curtain"], "description": "tear only: skin-tight around the model, or hanging in front of it"}, "color": {"type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "description": "tear only"}, "what": {"type": "string", "enum": ["whole", "selected"], "description": "soft and tear: which part"}, "softness": {"type": "number", "minimum": 0, "maximum": 1, "description": "soft only"}, "lift": {"type": "number", "minimum": 0, "maximum": 3, "description": "soft only, in model sizes"}, "fabric": {"type": "string", "enum": ["silk", "cotton", "denim", "leather", "canvas", "tights", "rubber", "paper"], "description": "cloth: silk, cotton, denim, leather, canvas. tear: tights, cotton, denim, rubber, paper"}, "size": {"type": "number", "minimum": 0.3, "maximum": 3, "description": "cloth or curtain width in model sizes"}, "wind": {"type": "number", "minimum": 0, "maximum": 20, "description": "cloth only"}, "liquid": {"type": "string", "enum": ["water", "honey", "slime", "chocolate", "lava"]}, "amount": {"type": "string", "enum": ["small", "medium", "large"], "description": "liquid only"}, "aim": {"type": "string", "enum": ["middle", "selected"], "description": "liquid only: pour over the middle or the selected part"}}, "required": ["kind"]},
    handler: simTool((sim, { kind, ...args }, ctx) => ctx.startSim(kind, args))
  },
  {
    name: 'sculta_phys_sim_step',
    description: "Move the running jelly, cloth, liquid or fabric preview forward by seconds (up to 5) and stop there.",
    inputSchema: {"type": "object", "properties": {"seconds": {"type": "number", "minimum": 0, "maximum": 5}}},
    handler: simTool((sim, args) => sim.step(args.seconds))
  },
  {
    name: 'sculta_phys_sim_rip',
    description: "Pull, cut or punch a hole in the running tear fabric. at is a world point; the nearest fabric is used. pull drags it by move and lets go; far enough and it rips. cut slices from at along move. hole punches one of the given radius. Then use sculta_render to look.",
    inputSchema: {"type": "object", "properties": {"tool": {"type": "string", "enum": ["pull", "cut", "hole"]}, "at": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3}, "move": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3, "description": "world distance, for pull and cut"}, "radius": {"type": "number", "minimum": 0.005, "maximum": 0.3, "description": "in model sizes"}, "seconds": {"type": "number", "minimum": 0, "maximum": 5, "description": "how long to run, default 1"}, "hold": {"type": "boolean", "description": "keep holding after a pull"}}, "required": ["at"]},
    handler: simTool((sim, args) => sim.rip(args))
  },
  {
    name: 'sculta_phys_sim_scrub',
    description: "Show an earlier moment of the running or recovered simulation take. time is in seconds; status.take gives the range from and to. sculta_phys_sim_step goes on from the newest moment.",
    inputSchema: {"type": "object", "properties": {"time": {"type": "number", "minimum": 0}}, "required": ["time"]},
    handler: simTool((sim, args) => sim.scrub(args.time))
  },
  {
    name: 'sculta_phys_sim_recover',
    description: "Bring back the take of a simulation that was cut off, for example when the app closed. Needs the same model. Then use sculta_phys_sim_scrub to look and sculta_phys_sim_end to keep or drop it.",
    inputSchema: {"type": "object", "properties": {}},
    handler: simTool((sim, args, ctx) => { ctx.pause(); return sim.recover(); })
  },
  {
    name: 'sculta_phys_sim_end',
    description: "Finish the preview. keep true makes the shown moment real as undoable edits (bent model, new cloth, fabric or liquid part); On a rigged model, kept cloth and tight fabric follow its bones. animate true with keep turns the last 8 seconds into an animation instead of one still shape, or the part of the take between from and to in seconds (up to the last 60 seconds); not for rigged models. keep false throws it away.",
    inputSchema: {"type": "object", "properties": {"keep": {"type": "boolean"}, "animate": {"type": "boolean"}, "from": {"type": "number", "minimum": 0}, "to": {"type": "number", "minimum": 0}}, "required": ["keep"]},
    handler: simTool((sim, args) => sim.end(args.keep === true, { animate: args.animate === true, from: args.from, to: args.to }))
  },
  {
    name: 'sculta_phys_break_model',
    description: "Break the visible model (or the selected part) into solid pieces as one undo step. Parts must be closed solids. drop true lets the pieces fall right away as rigid bodies; then use sculta_phys_step and sculta_phys_end_model.",
    inputSchema: {"type": "object", "properties": {"what": {"type": "string", "enum": ["whole", "selected"]}, "pieces": {"type": "integer", "minimum": 2, "maximum": 40}, "seed": {"type": "integer", "minimum": 0, "maximum": 4294967295}, "drop": {"type": "boolean"}, "burst": {"type": "number", "minimum": 0, "maximum": 1, "description": "with drop: how hard the pieces fly apart"}, "lift": {"type": "number", "minimum": 0, "maximum": 1000}}},
    handler: async (ctx, args = {}) => {
      if (typeof ctx?.breakModel !== 'function') return failResult([makePhysicsIssue('PHYS_NO_MODEL', 'error', 'The live editor is needed for this.')]);
      try { return okResult(await ctx.breakModel(args)); } catch (error) { return failResult([makePhysicsIssue('PHYS_MODEL_INVALID', 'error', error.message)]); }
    }
  },
  {
    name: 'sculta_phys_ragdoll',
    description: "Make a rigged model go limp: it falls on real joints, knees and elbows fold the right way, and it lands on the floor and on other plain parts. The fall is written as bone keys from the current time, replacing later keys, as one undo step. A moving rig carries its speed into the fall. seconds is the longest it may take, up to 60; it ends sooner once everything lies still. Select the rig first if there are several. direction is degrees from the way it faces: 0 forward, 180 back. push 0 to 8, limp 0 stiff to 1 loose, scene false ignores other parts. Then use sculta_ai_animation_seek and sculta_render to look.",
    inputSchema: {"type": "object", "properties": {"push": {"type": "number", "minimum": 0, "maximum": 8}, "direction": {"type": "number", "minimum": -180, "maximum": 180}, "limp": {"type": "number", "minimum": 0, "maximum": 1}, "seconds": {"type": "number", "minimum": 0.5, "maximum": 60}, "scene": {"type": "boolean"}}, "additionalProperties": false},
    handler: simTool((_, args, ctx) => ctx.ragdoll(args))
  },
  {
    name: 'sculta_phys_drop_model',
    description: 'Make rigid bodies from the visible model and drop it on a floor. mode whole: one solid piece; selected: the selected part falls onto the others; parts: every part is loose. Lengths are scene units, tilt is degrees. Replaces the physics scene; then use sculta_phys_step or sculta_phys_play, sculta_render to look, and sculta_phys_end_model to finish.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['whole', 'selected', 'parts'] },
        lift: { type: 'number', minimum: 0, maximum: 1000 },
        tilt: { type: 'number', minimum: -90, maximum: 90 },
        bounce: { type: 'number', minimum: 0, maximum: 1 },
        friction: { type: 'number', minimum: 0, maximum: 2 },
        floor: { type: 'number', minimum: -100000, maximum: 100000 }
      }
    },
    handler: modelTool((ctx, args) => ({ bodies: ctx.dropModel(args).bodies.map((b) => ({ id: b.id, mode: b.mode, shape: b.shape, mass: b.mass, position: b.position, ...(b.ignore ? { ignores: b.ignore } : {}) })) }))
  },
  {
    name: 'sculta_phys_end_model',
    description: 'Finish a model drop. keep true leaves parts where they landed as undoable edits; keep false puts the model back.',
    inputSchema: { type: 'object', properties: { keep: { type: 'boolean' } }, required: ['keep'] },
    handler: modelTool((ctx, args) => ctx.endModel(args.keep === true))
  },
  {
    name: 'sculta_phys_scene_inspect',
    description: 'Inspect the active physics scene schema, counts, quality profile, and budget status.',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      const scene = getSceneFromCtx(ctx);
      const complexity = measureSceneComplexity(scene);
      const budget = checkSceneBudget(scene, scene.qualityProfile);
      return okResult({
        schema: scene.schema,
        version: scene.version,
        seed: scene.seed,
        fixedDt: scene.fixedDt,
        maxSubsteps: scene.maxSubsteps,
        gravity: scene.gravity,
        qualityProfile: scene.qualityProfile,
        complexity,
        withinBudget: budget.ok ? budget.value.withinBudget : false,
        warnings: budget.issues.map((i) => i.message)
      });
    }
  },
  {
    name: 'sculta_phys_add_body',
    description: 'Add a rigid body (static, kinematic, or dynamic) to the physics scene.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        mode: { type: 'string', enum: [...BODY_MODES] },
        mass: { type: 'number' },
        position: { type: 'array', items: { type: 'number' } },
        rotation: { type: 'array', items: { type: 'number' } },
        friction: { type: 'number' },
        restitution: { type: 'number' },
        collisionGroup: { type: 'number' },
        collisionMask: { type: 'number' }
      }
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      const mode = args.mode ?? 'dynamic';
      if (!BODY_MODE_SET.has(mode)) {
        return failResult([makePhysicsIssue('PHYS_MODE_INVALID', 'error', `Invalid body mode "${String(mode)}".`)]);
      }
      const mass = args.mass ?? (mode === 'dynamic' ? 1 : 0);
      if (!isFiniteNum(mass) || mass < 0 || (mode === 'dynamic' && mass <= 0)) {
        return failResult([makePhysicsIssue('PHYS_MASS_INVALID', 'error', 'Dynamic body mass must be a finite number > 0.')]);
      }
      const position = args.position ?? [0, 1, 0];
      if (!isVec3(position)) {
        return failResult([makePhysicsIssue('PHYS_POS_INVALID', 'error', 'position must be 3 finite numbers.')]);
      }
      const rotation = args.rotation ?? [0, 0, 0, 1];
      if (!Array.isArray(rotation) || rotation.length !== 4 || !rotation.every(isFiniteNum)) {
        return failResult([makePhysicsIssue('PHYS_ROT_INVALID', 'error', 'rotation must be a quaternion [x,y,z,w] of 4 finite numbers.')]);
      }
      const id = makeEntityId('body', scene.bodies, args.id);
      if (scene.bodies.some((b) => b.id === id)) {
        return failResult([makePhysicsIssue('PHYS_DUP_ID', 'error', `Body "${id}" already exists.`)]);
      }
      const body = {
        id,
        name: String(args.name ?? id),
        mode,
        mass,
        position: [...position],
        rotation: [...rotation],
        friction: isFiniteNum(args.friction) ? Math.max(0, args.friction) : 0.5,
        restitution: isFiniteNum(args.restitution) ? Math.max(0, Math.min(1, args.restitution)) : 0.2,
        collisionGroup: Number.isInteger(args.collisionGroup) ? args.collisionGroup : 1,
        collisionMask: Number.isInteger(args.collisionMask) ? args.collisionMask : 0xffff
      };
      scene.bodies.push(body);
      const res = commitScene(ctx, scene, `add-body:${id}`);
      return res.ok ? okResult({ body, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_update_body',
    description: 'Update properties of an existing rigid body.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        mode: { type: 'string', enum: [...BODY_MODES] },
        mass: { type: 'number' },
        position: { type: 'array', items: { type: 'number' } },
        friction: { type: 'number' },
        restitution: { type: 'number' }
      },
      required: ['id']
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      const idx = scene.bodies.findIndex((b) => b.id === args.id);
      if (idx === -1) {
        return failResult([makePhysicsIssue('PHYS_BODY_NOT_FOUND', 'error', `Body "${String(args.id)}" not found.`)]);
      }
      const next = { ...scene.bodies[idx] };
      if (args.mode !== undefined) {
        if (!BODY_MODE_SET.has(args.mode)) {
          return failResult([makePhysicsIssue('PHYS_MODE_INVALID', 'error', `Invalid body mode "${String(args.mode)}".`)]);
        }
        next.mode = args.mode;
      }
      if (args.mass !== undefined) {
        if (!isFiniteNum(args.mass) || args.mass < 0 || (next.mode === 'dynamic' && args.mass <= 0)) {
          return failResult([makePhysicsIssue('PHYS_MASS_INVALID', 'error', 'Invalid mass value.')]);
        }
        next.mass = args.mass;
      }
      if (args.position !== undefined) {
        if (!isVec3(args.position)) {
          return failResult([makePhysicsIssue('PHYS_POS_INVALID', 'error', 'position must be 3 finite numbers.')]);
        }
        next.position = [...args.position];
      }
      if (args.friction !== undefined) {
        if (!isFiniteNum(args.friction) || args.friction < 0) {
          return failResult([makePhysicsIssue('PHYS_FRICTION_INVALID', 'error', 'friction must be >= 0.')]);
        }
        next.friction = args.friction;
      }
      if (args.restitution !== undefined) {
        if (!isFiniteNum(args.restitution) || args.restitution < 0 || args.restitution > 1) {
          return failResult([makePhysicsIssue('PHYS_RESTITUTION_INVALID', 'error', 'restitution must be in [0, 1].')]);
        }
        next.restitution = args.restitution;
      }
      scene.bodies[idx] = next;
      const res = commitScene(ctx, scene, `update-body:${next.id}`);
      return res.ok ? okResult({ body: next, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_remove_body',
    description: 'Remove a rigid body and any colliders/constraints directly referencing it.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id']
    },
    handler(ctx, args = {}) {
      const blocked = checkApproval(ctx, 'sculta_phys_remove_body');
      if (blocked) return blocked;
      const scene = getSceneFromCtx(ctx);
      const before = scene.bodies.length;
      scene.bodies = scene.bodies.filter((b) => b.id !== args.id);
      if (scene.bodies.length === before) {
        return failResult([makePhysicsIssue('PHYS_BODY_NOT_FOUND', 'error', `Body "${String(args.id)}" not found.`)]);
      }
      scene.colliders = scene.colliders.filter((c) => c.bodyId !== args.id);
      scene.constraints = scene.constraints.filter((c) => c.bodyA !== args.id && c.bodyB !== args.id);
      const res = commitScene(ctx, scene, `remove-body:${args.id}`);
      return res.ok ? okResult({ removedId: args.id, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_add_collider',
    description: 'Add a collider shape to a body. Rejects dynamic concave triangleMesh colliders.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        bodyId: { type: 'string' },
        shape: { type: 'string', enum: [...COLLIDER_SHAPES] },
        size: { type: 'array', items: { type: 'number' } },
        radius: { type: 'number' },
        points: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
        isSensor: { type: 'boolean' },
        ccd: { type: 'boolean' }
      },
      required: ['bodyId', 'shape']
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      if (!COLLIDER_SHAPE_SET.has(args.shape)) {
        return failResult([makePhysicsIssue('PHYS_COLLIDER_INVALID', 'error', `Unsupported collider shape "${String(args.shape)}".`)]);
      }
      const body = scene.bodies.find((b) => b.id === args.bodyId);
      if (!body) {
        return failResult([makePhysicsIssue('PHYS_BODY_NOT_FOUND', 'error', `Body "${String(args.bodyId)}" not found.`)]);
      }
      if (args.shape === 'triangleMesh' && body.mode === 'dynamic') {
        return failResult([makePhysicsIssue(
          'PHYS_DYNAMIC_CONCAVE_REJECTED',
          'error',
          'Dynamic concave triangleMesh colliders are not supported. Use convexHull or compound shapes.'
        )]);
      }
      if (args.size !== undefined && !isVec3(args.size)) {
        return failResult([makePhysicsIssue('PHYS_SIZE_INVALID', 'error', 'size must be 3 finite numbers.')]);
      }
      if (args.radius !== undefined && (!isFiniteNum(args.radius) || args.radius <= 0)) {
        return failResult([makePhysicsIssue('PHYS_RADIUS_INVALID', 'error', 'radius must be a finite number > 0.')]);
      }
      if (args.points !== undefined && !(Array.isArray(args.points) && args.points.length <= NARROW_LIMITS.hullPoints && args.points.every(isVec3) && hullPolytope(args.points))) {
        return failResult([makePhysicsIssue('PHYS_HULL_INVALID', 'error', `points must be 4-${NARROW_LIMITS.hullPoints} [x,y,z] corners that enclose a volume.`)]);
      }
      const id = makeEntityId('col', scene.colliders, args.id);
      const collider = {
        id,
        bodyId: args.bodyId,
        shape: args.shape,
        ...(args.size ? { size: [...args.size] } : {}),
        ...(args.radius !== undefined ? { radius: args.radius } : {}),
        ...(args.points !== undefined ? { points: structuredClone(args.points) } : {}),
        isSensor: Boolean(args.isSensor),
        ccd: Boolean(args.ccd)
      };
      scene.colliders.push(collider);
      const res = commitScene(ctx, scene, `add-collider:${id}`);
      return res.ok ? okResult({ collider, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_update_collider',
    description: 'Update an existing collider shape, sensor flag, or CCD setting.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        isSensor: { type: 'boolean' },
        ccd: { type: 'boolean' },
        radius: { type: 'number' },
        size: { type: 'array', items: { type: 'number' } }
      },
      required: ['id']
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      const idx = scene.colliders.findIndex((c) => c.id === args.id);
      if (idx === -1) {
        return failResult([makePhysicsIssue('PHYS_COLLIDER_NOT_FOUND', 'error', `Collider "${String(args.id)}" not found.`)]);
      }
      const next = { ...scene.colliders[idx] };
      if (args.isSensor !== undefined) next.isSensor = Boolean(args.isSensor);
      if (args.ccd !== undefined) next.ccd = Boolean(args.ccd);
      if (args.radius !== undefined) {
        if (!isFiniteNum(args.radius) || args.radius <= 0) {
          return failResult([makePhysicsIssue('PHYS_RADIUS_INVALID', 'error', 'radius must be > 0.')]);
        }
        next.radius = args.radius;
      }
      if (args.size !== undefined) {
        if (!isVec3(args.size)) {
          return failResult([makePhysicsIssue('PHYS_SIZE_INVALID', 'error', 'size must be 3 finite numbers.')]);
        }
        next.size = [...args.size];
      }
      scene.colliders[idx] = next;
      const res = commitScene(ctx, scene, `update-collider:${next.id}`);
      return res.ok ? okResult({ collider: next, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_remove_collider',
    description: 'Remove a collider by ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id']
    },
    handler(ctx, args = {}) {
      const blocked = checkApproval(ctx, 'sculta_phys_remove_collider');
      if (blocked) return blocked;
      const scene = getSceneFromCtx(ctx);
      const before = scene.colliders.length;
      scene.colliders = scene.colliders.filter((c) => c.id !== args.id);
      if (scene.colliders.length === before) {
        return failResult([makePhysicsIssue('PHYS_COLLIDER_NOT_FOUND', 'error', `Collider "${String(args.id)}" not found.`)]);
      }
      const res = commitScene(ctx, scene, `remove-collider:${args.id}`);
      return res.ok ? okResult({ removedId: args.id, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_add_constraint',
    description: 'Add a rigid-body constraint (fixed, hinge, slider, ball, coneTwist, distance, spring).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        kind: { type: 'string', enum: [...CONSTRAINT_KINDS] },
        bodyA: { type: 'string' },
        bodyB: { type: 'string' },
        breakForce: { type: 'number' },
        limits: { type: 'array', items: { type: 'number' } }
      },
      required: ['kind', 'bodyA', 'bodyB']
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      if (!CONSTRAINT_KIND_SET.has(args.kind)) {
        return failResult([makePhysicsIssue('PHYS_CONSTRAINT_INVALID', 'error', `Unsupported constraint kind "${String(args.kind)}".`)]);
      }
      if (args.breakForce !== undefined && (!isFiniteNum(args.breakForce) || args.breakForce < 0)) {
        return failResult([makePhysicsIssue('PHYS_BREAK_INVALID', 'error', 'breakForce must be a finite number >= 0.')]);
      }
      const id = makeEntityId('cst', scene.constraints, args.id);
      if (args.limits !== undefined && !isLimitPair(args.limits)) return badLimits();
      let constraint;
      try {
        constraint = attachSceneConstraint({
          id,
          kind: args.kind,
          bodyA: String(args.bodyA),
          bodyB: String(args.bodyB),
          breakForce: args.breakForce,
          limits: args.limits
        }, createWorldFromPhysicsScene(scene).bodies());
      } catch (error) {
        return failResult([makePhysicsIssue('PHYS_CONSTRAINT_INVALID', 'error', error.message)]);
      }
      scene.constraints.push(constraint);
      const res = commitScene(ctx, scene, `add-constraint:${id}`);
      return res.ok ? okResult({ constraint, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_update_constraint',
    description: 'Update constraint break threshold or limits.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        breakForce: { type: 'number' },
        limits: { type: 'array', items: { type: 'number' } }
      },
      required: ['id']
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      const idx = scene.constraints.findIndex((c) => c.id === args.id);
      if (idx === -1) {
        return failResult([makePhysicsIssue('PHYS_CONSTRAINT_NOT_FOUND', 'error', `Constraint "${String(args.id)}" not found.`)]);
      }
      const next = { ...scene.constraints[idx] };
      if (args.breakForce !== undefined) {
        if (!isFiniteNum(args.breakForce) || args.breakForce < 0) {
          return failResult([makePhysicsIssue('PHYS_BREAK_INVALID', 'error', 'breakForce must be >= 0.')]);
        }
        next.breakForce = args.breakForce || null;
      }
      if (args.limits !== undefined) {
        if (!isLimitPair(args.limits)) return badLimits();
        next.limits = { min: args.limits[0], max: args.limits[1] };
      }
      const checked = validateConstraintSpec({ ...next, breakForce: next.breakForce || null });
      if (!checked.ok) return checked;
      scene.constraints[idx] = next;
      const res = commitScene(ctx, scene, `update-constraint:${next.id}`);
      return res.ok ? okResult({ constraint: next, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_remove_constraint',
    description: 'Remove a constraint by ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id']
    },
    handler(ctx, args = {}) {
      const blocked = checkApproval(ctx, 'sculta_phys_remove_constraint');
      if (blocked) return blocked;
      const scene = getSceneFromCtx(ctx);
      const before = scene.constraints.length;
      scene.constraints = scene.constraints.filter((c) => c.id !== args.id);
      if (scene.constraints.length === before) {
        return failResult([makePhysicsIssue('PHYS_CONSTRAINT_NOT_FOUND', 'error', `Constraint "${String(args.id)}" not found.`)]);
      }
      const res = commitScene(ctx, scene, `remove-constraint:${args.id}`);
      return res.ok ? okResult({ removedId: args.id, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_add_emitter',
    description: 'Add a liquid or volumetric smoke/fire emitter to the scene.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        domain: { type: 'string', enum: ['liquid', 'smoke', 'fire'] },
        position: { type: 'array', items: { type: 'number' } },
        rate: { type: 'number' },
        maxParticles: { type: 'number' },
        resolution: { type: 'array', items: { type: 'number' } }
      },
      required: ['domain']
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      const position = args.position ?? [0, 1, 0];
      if (!isVec3(position)) {
        return failResult([makePhysicsIssue('PHYS_POS_INVALID', 'error', 'position must be 3 finite numbers.')]);
      }
      if (args.domain === 'liquid') {
        const id = makeEntityId('liq', scene.liquids, args.id);
        const entry = {
          id,
          position: [...position],
          rate: isFiniteNum(args.rate) ? Math.max(0, args.rate) : 100,
          maxParticles: Math.min(100000, Math.max(1, Math.floor(args.maxParticles ?? 2000)))
        };
        scene.liquids.push(entry);
        const res = commitScene(ctx, scene, `add-liquid:${id}`);
        return res.ok ? okResult({ emitter: entry, scene: res.value }, res.issues) : res;
      }
      if (args.domain === 'smoke' || args.domain === 'fire') {
        const id = makeEntityId('vol', scene.volumes, args.id);
        const resolution = Array.isArray(args.resolution) && args.resolution.length === 3
          ? args.resolution.map((n) => Math.max(4, Math.min(128, Math.floor(n))))
          : [32, 32, 32];
        const entry = {
          id,
          kind: args.domain,
          position: [...position],
          rate: isFiniteNum(args.rate) ? Math.max(0, args.rate) : 1.0,
          resolution
        };
        scene.volumes.push(entry);
        const res = commitScene(ctx, scene, `add-volume:${id}`);
        return res.ok ? okResult({ emitter: entry, scene: res.value }, res.issues) : res;
      }
      return failResult([makePhysicsIssue('PHYS_EMITTER_INVALID', 'error', `Invalid emitter domain "${String(args.domain)}".`)]);
    }
  },
  {
    name: 'sculta_phys_add_fracture',
    description: 'Add a seeded fracture definition to the scene with explicit fragment budget.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        targetId: { type: 'string' },
        seed: { type: 'number' },
        fragmentCount: { type: 'number' },
        breakThreshold: { type: 'number' }
      },
      required: ['targetId']
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      const count = Math.floor(args.fragmentCount ?? 12);
      if (!Number.isInteger(count) || count < 2 || count > 1024) {
        return failResult([makePhysicsIssue('PHYS_FRAGMENT_BUDGET_INVALID', 'error', 'fragmentCount must be an integer in [2, 1024].')]);
      }
      const id = makeEntityId('frac', scene.fractures, args.id);
      const entry = {
        id,
        targetId: String(args.targetId),
        seed: (Number(args.seed ?? scene.seed) >>> 0) || 1,
        fragmentCount: count,
        breakThreshold: isFiniteNum(args.breakThreshold) ? Math.max(0, args.breakThreshold) : 50
      };
      scene.fractures.push(entry);
      const res = commitScene(ctx, scene, `add-fracture:${id}`);
      return res.ok ? okResult({ fracture: entry, scene: res.value }, res.issues) : res;
    }
  },
  {
    name: 'sculta_phys_set_settings',
    description: 'Update gravity, fixedDt, maxSubsteps, seed, or qualityProfile on the physics scene.',
    inputSchema: {
      type: 'object',
      properties: {
        gravity: { type: 'array', items: { type: 'number' } },
        fixedDt: { type: 'number' },
        maxSubsteps: { type: 'number' },
        seed: { type: 'number' },
        qualityProfile: { type: 'string', enum: [...QUALITY_PROFILES] }
      }
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      if (args.gravity !== undefined) scene.gravity = args.gravity;
      if (args.fixedDt !== undefined) scene.fixedDt = args.fixedDt;
      if (args.maxSubsteps !== undefined) scene.maxSubsteps = args.maxSubsteps;
      if (args.seed !== undefined) scene.seed = args.seed;
      if (args.qualityProfile !== undefined) {
        const prof = resolveProfile(args.qualityProfile);
        if (!prof.ok) return prof;
        scene.qualityProfile = args.qualityProfile;
      }
      return commitScene(ctx, scene, 'set-settings');
    }
  },
  {
    name: 'sculta_phys_play',
    description: 'Start live physics simulation playback.',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      const out = typeof ctx?.play === 'function' ? ctx.play() : null;
      return okResult({
        state: 'playing',
        running: true,
        stepCount: Number.isInteger(out?.stepCount) ? out.stepCount : 0,
        ...(out && typeof out === 'object' ? { result: out } : {})
      });
    }
  },
  {
    name: 'sculta_phys_pause',
    description: 'Pause live physics simulation playback.',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      const out = typeof ctx?.pause === 'function' ? ctx.pause() : null;
      return okResult({
        state: 'paused',
        running: false,
        stepCount: Number.isInteger(out?.stepCount) ? out.stepCount : 0,
        ...(out && typeof out === 'object' ? { result: out } : {})
      });
    }
  },
  {
    name: 'sculta_phys_step',
    description: 'Advance the simulation by a bounded number of fixed timesteps.',
    inputSchema: {
      type: 'object',
      properties: { steps: { type: 'number' } }
    },
    handler(ctx, args = {}) {
      const rawSteps = Number(args.steps ?? 1);
      const steps = Math.max(1, Math.min(240, Math.floor(Number.isFinite(rawSteps) ? rawSteps : 1)));
      if (typeof ctx?.step === 'function') {
        const out = ctx.step(steps);
        const scene = out?.scene?.schema === 'sculta.physics-scene' ? out.scene : getSceneFromCtx(ctx);
        const stepCount = Number.isInteger(out?.stepCount) ? out.stepCount : steps;
        const dt = isFiniteNum(out?.dt) ? out.dt : scene.fixedDt;
        const bodies = Array.isArray(out?.bodies) ? out.bodies : scene.bodies;
        return okResult({ steps, stepCount, dt, bodies, scene, result: out ?? null });
      }
      const scene = getSceneFromCtx(ctx);
      const world = createWorldFromPhysicsScene(scene);
      guardStep(world,steps,{count:true});
      const nextScene = syncWorldToScene(world, scene);
      if (typeof ctx?.setScene === 'function') {
        ctx.setScene(nextScene, { label: `step:${steps}` });
      } else if (ctx && typeof ctx === 'object' && 'scene' in ctx) {
        ctx.scene = nextScene;
      }
      const bodies = world.bodies();
      const out = { stepCount: world.stepCount, steps, dt: world.fixedDt, bodies, scene: nextScene };
      return okResult({ steps, stepCount: out.stepCount, dt: out.dt, bodies, scene: nextScene, result: out });
    }
  },
  {
    name: 'sculta_phys_reset',
    description: 'Reset the physics scene back to its initial snapshot.',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      const blocked = checkApproval(ctx, 'sculta_phys_reset');
      if (blocked) return blocked;
      if (typeof ctx?.reset === 'function') {
        const out = ctx.reset();
        const scene = out?.schema === 'sculta.physics-scene'
          ? out
          : (out?.scene?.schema === 'sculta.physics-scene' ? out.scene : getSceneFromCtx(ctx));
        return okResult({
          reset: true,
          running: false,
          stepCount: Number.isInteger(out?.stepCount) ? out.stepCount : 0,
          bodies: Array.isArray(out?.bodies) ? out.bodies : scene.bodies,
          scene
        });
      }
      const scene = getSceneFromCtx(ctx);
      return okResult({ reset: true, running: false, stepCount: 0, bodies: scene.bodies, scene });
    }
  },
  {
    name: 'sculta_phys_undo',
    description: 'Undo the last physics scene edit.',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      if (typeof ctx?.undo !== 'function') {
        return failResult([makePhysicsIssue('PHYS_UNDO_UNAVAILABLE', 'error', 'Undo stack is not wired on this host.')]);
      }
      const next = ctx.undo();
      return okResult({ undone: Boolean(next), scene: next ?? null });
    }
  },
  {
    name: 'sculta_phys_redo',
    description: 'Redo a previously undone physics scene edit.',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      if (typeof ctx?.redo !== 'function') {
        return failResult([makePhysicsIssue('PHYS_REDO_UNAVAILABLE', 'error', 'Redo stack is not wired on this host.')]);
      }
      const next = ctx.redo();
      return okResult({ redone: Boolean(next), scene: next ?? null });
    }
  },
  {
    name: 'sculta_phys_bake',
    description: 'Produce a validated physics-bake contract envelope for a target without silently overwriting authored clips.',
    inputSchema: {
      type: 'object',
      properties: {
        targetId: { type: 'string' },
        targetKind: { type: 'string', enum: ['object', 'skeleton', 'vertex-cache', 'mesh-sequence', 'flipbook'] },
        fps: { type: 'number' },
        durationSec: { type: 'number' },
        topologyChanging: { type: 'boolean' }
      },
      required: ['targetId']
    },
    handler(ctx, args = {}) {
      const blocked = checkApproval(ctx, 'sculta_phys_bake');
      if (blocked) return blocked;
      if (typeof ctx?.bake === 'function') {
        const out = ctx.bake(args);
        if (out && typeof out === 'object' && typeof out.ok === 'boolean') return out;
        if (out && typeof out === 'object') {
          return okResult({
            contract: out.contract ?? out.bake ?? null,
            bake: out.contract ?? out.bake ?? null,
            tracks: Array.isArray(out.tracks) ? out.tracks : [],
            metrics: out.metrics ?? null
          });
        }
      }
      const scene = getSceneFromCtx(ctx);
      const res = runPhysicsBake(scene, args);
      if (res.ok && typeof ctx?.addBakedClip === 'function') {
        ctx.addBakedClip(res.value.tracks, res.value.contract);
      }
      return res;
    }
  },
  {
    name: 'sculta_phys_cache_inspect',
    description: 'Inspect cache targets and estimated footprint for the active physics scene.',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      const scene = getSceneFromCtx(ctx);
      const complexity = measureSceneComplexity(scene);
      return okResult({
        bakeTargetCount: scene.bakeTargets.length,
        targets: scene.bakeTargets.map((t) => ({ id: t.id ?? 'unnamed', kind: t.targetKind ?? t.kind ?? 'object' })),
        estimatedEntities: complexity
      });
    }
  },
  {
    name: 'sculta_phys_benchmark',
    description: 'Evaluate the active physics scene against its target mobile quality profile budgets.',
    inputSchema: {
      type: 'object',
      properties: { profile: { type: 'string', enum: [...QUALITY_PROFILES] } }
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      return checkSceneBudget(scene, args.profile ?? scene.qualityProfile);
    }
  },
  {
    name: 'sculta_phys_export',
    description: 'Export a validated JSON snapshot of the physics scene with preflight budget notes.',
    inputSchema: {
      type: 'object',
      properties: { target: { type: 'string', enum: ['sculta', 'glb', 'roblox'] } }
    },
    handler(ctx, args = {}) {
      const scene = getSceneFromCtx(ctx);
      const valid = validatePhysicsScene(scene);
      if (!valid.ok) return valid;
      const target = args.target ?? 'sculta';
      const warnings = [];
      if (target === 'roblox' && (scene.liquids.length > 0 || scene.volumes.length > 0)) {
        warnings.push('Roblox does not natively import live liquid or volume caches; export flipbooks/proxies.');
      }
      return okResult({
        target,
        schema: valid.value.schema,
        version: valid.value.version,
        byteLength: JSON.stringify(valid.value).length,
        warnings,
        scene: valid.value
      });
    }
  }
]);

const _mcpCheck = validatePhysicsMcpTools(PHYSICS_MCP_TOOLS);
if (!_mcpCheck.ok) {
  throw new Error(`Invalid PHYSICS_MCP_TOOLS: ${_mcpCheck.issues.map((i) => i.message).join('; ')}`);
}

function styleTouchControl(el) {
  el.style.minHeight = '44px';
  el.style.padding = '8px 12px';
  el.style.boxSizing = 'border-box';
  el.style.fontSize = '14px';
}

/**
 * Register the standalone Gap 7 Physics Scene Editor panel inside a validated host.
 */
export function registerPhysicsPanel(host) {
  assertPhysicsPanelHost(host);

  const root = host.root;
  const isDom = Boolean(root && typeof root.ownerDocument?.createElement === 'function');

  let container = null;
  let statusEl = null;
  let bodyListEl = null;
  let inspectorModeEl = null;
  let inspectorMassEl = null;
  let profileSelectEl = null;
  let debugBtnEl = null;

  let initialSnapshot = snapshotScene(host.getScene() ?? createPhysicsScene());
  let undoStack = [];
  let redoStack = [];
  let selectedIds = new Set();
  let running = false;
  let debugViz = false;
  let stepCount = 0;
  let localWorld = null;
  let localLoopHandle = null;
  let localLoopKind = null;
  let localLastFrameTime = null;
  let unsubscribeHostStep = null;

  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  const getCurrentScene = () => snapshotScene(host.getScene() ?? createPhysicsScene());

  const stopLocalLoop = () => {
    if (localLoopHandle !== null) {
      if (localLoopKind === 'raf' && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(localLoopHandle);
      } else if (localLoopKind === 'interval') {
        clearInterval(localLoopHandle);
      }
      localLoopHandle = null;
      localLoopKind = null;
    }
    localLastFrameTime = null;
  };

  const statusSuffix = (sceneOverride) => {
    const summary = formatLiveBodySummary(sceneOverride ?? getCurrentScene());
    return summary ? ` (${summary})` : '';
  };

  const applySceneEdit = (nextScene, label) => {
    const res = validatePhysicsScene(nextScene);
    if (!res.ok) {
      setStatus(`Error: ${res.issues.map((i) => i.message).join(' ')}`);
      return res;
    }
    undoStack.push(getCurrentScene());
    if (undoStack.length > 50) undoStack.shift();
    redoStack.length = 0;
    host.setScene(res.value, { label });
    localWorld = null;
    if (stepCount === 0 && !running) {
      initialSnapshot = snapshotScene(res.value);
    }
    renderBodies();
    return res;
  };

  const selectBody = (id, multi = false) => {
    if (!id) {
      selectedIds.clear();
    } else if (multi) {
      if (selectedIds.has(id)) selectedIds.delete(id);
      else selectedIds.add(id);
    } else {
      selectedIds = new Set([id]);
    }
    renderBodies();
    syncInspector();
    return Array.from(selectedIds);
  };

  const syncInspector = () => {
    if (!inspectorModeEl || !inspectorMassEl) return;
    const scene = getCurrentScene();
    const firstId = selectedIds.values().next().value;
    const body = scene.bodies.find((b) => b.id === firstId);
    if (!body) {
      inspectorModeEl.value = 'dynamic';
      inspectorMassEl.value = '';
      return;
    }
    inspectorModeEl.value = body.mode ?? 'dynamic';
    inspectorMassEl.value = String(body.mass ?? 1);
  };

  const renderBodies = () => {
    if (!bodyListEl) return;
    const doc = root.ownerDocument;
    while (bodyListEl.firstChild) bodyListEl.removeChild(bodyListEl.firstChild);
    const scene = getCurrentScene();
    for (const b of scene.bodies) {
      const btn = doc.createElement('button');
      btn.id = `gap7-physics-body-item-${b.id}`;
      btn.type = 'button';
      const sel = selectedIds.has(b.id);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
      btn.textContent = `${sel ? '✓ ' : ''}${b.name ?? b.id} (${b.mode ?? 'dynamic'})`;
      styleTouchControl(btn);
      btn.addEventListener('click', (ev) => {
        selectBody(b.id, Boolean(ev?.shiftKey || multiSelectEnabled));
        setStatus(`Selected ${selectedIds.size} body(ies).`);
      });
      bodyListEl.appendChild(btn);
    }
    if (profileSelectEl && profileSelectEl.value !== scene.qualityProfile) {
      profileSelectEl.value = scene.qualityProfile;
    }
  };

  let multiSelectEnabled = false;

  const stepLocalWorld = (n = 1) => {
    const steps = Math.max(1, Math.min(240, Math.floor(Number.isFinite(Number(n)) ? Number(n) : 1)));
    const cur = getCurrentScene();
    if (!localWorld) {
      if (stepCount === 0) initialSnapshot = snapshotScene(cur);
      localWorld = createWorldFromPhysicsScene(cur);
    }
    guardStep(localWorld,steps,{count:true});
    const nextScene = syncWorldToScene(localWorld, cur);
    stepCount = localWorld.stepCount;
    host.setScene(nextScene, { label: `sim-step:${steps}`, fromSim: true });
    return { stepCount, steps, dt: localWorld.fixedDt, bodies: localWorld.bodies(), scene: nextScene };
  };

  if (typeof host.onStep === 'function') {
    unsubscribeHostStep = host.onStep((info) => {
      if (!info) return;
      if (Number.isInteger(info.stepCount)) stepCount = info.stepCount;
      if (typeof info.running === 'boolean') running = info.running;
      const summary = formatLiveBodySummary(info.scene ?? getCurrentScene());
      const suffix = summary ? ` (${summary})` : '';
      if (info.event === 'unstable') {
        setStatus(info.message);
      } else if (info.event === 'reset') {
        renderBodies();
        syncInspector();
        setStatus(`Reset to initial snapshot${suffix}`);
      } else if (info.event === 'pause') {
        setStatus(`Paused (steps: ${stepCount}${summary ? `, ${summary}` : ''})`);
      } else if (info.event === 'play') {
        setStatus(`Playing (steps: ${stepCount}${summary ? `, ${summary}` : ''})`);
      } else if (info.event === 'bake' && info.metrics) {
        setStatus(`Baked ${info.targetId ?? 'scene'}: ${info.metrics.keyCount} keyframe(s), disp=${info.metrics.displacement.toFixed(3)}m`);
      } else {
        setStatus(running ? `Playing (steps: ${stepCount}${summary ? `, ${summary}` : ''})` : `Stepped to ${stepCount}${suffix}`);
      }
    });
  }

  const actions = {
    play() {
      running = true;
      if (typeof host.play === 'function') {
        const res = host.play();
        if (Number.isInteger(res?.stepCount)) stepCount = res.stepCount;
        const summary = formatLiveBodySummary(res?.scene ?? getCurrentScene());
        setStatus(`Playing (steps: ${stepCount}${summary ? `, ${summary}` : ''})`);
        return res;
      }
      if (localLoopHandle === null) {
        if (stepCount === 0) initialSnapshot = getCurrentScene();
        if (!localWorld) localWorld = createWorldFromPhysicsScene(getCurrentScene());
        if (typeof globalThis.requestAnimationFrame === 'function') {
          const tick = (now) => {
            if (!running) return;
            const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
            const dt = localLastFrameTime == null ? localWorld.fixedDt : Math.min(0.1, Math.max(0, (ts - localLastFrameTime) / 1000));
            localLastFrameTime = ts;
            let r;
            try { r = guardStep(localWorld, dt > 0 ? dt : localWorld.fixedDt); }
            catch (error) { running = false; stopLocalLoop(); setStatus(error.message); return; }
            if (r.steps > 0) {
              const nextScene = syncWorldToScene(localWorld, getCurrentScene());
              stepCount = localWorld.stepCount;
              host.setScene(nextScene, { label: `sim-step:${r.steps}`, fromSim: true });
              const summary = formatLiveBodySummary(nextScene);
              setStatus(`Playing (steps: ${stepCount}${summary ? `, ${summary}` : ''})`);
            }
            if (running) {
              localLoopKind = 'raf';
              localLoopHandle = globalThis.requestAnimationFrame(tick);
            }
          };
          localLoopKind = 'raf';
          localLoopHandle = globalThis.requestAnimationFrame(tick);
        } else {
          const ms = Math.max(4, Math.round(localWorld.fixedDt * 1000));
          localLoopKind = 'interval';
          localLoopHandle = setInterval(() => {
            if (!running) return;
            let out;
            try { out = stepLocalWorld(1); }
            catch (error) { running = false; stopLocalLoop(); setStatus(error.message); return; }
            const summary = formatLiveBodySummary(out.scene);
            setStatus(`Playing (steps: ${stepCount}${summary ? `, ${summary}` : ''})`);
          }, ms);
          if (typeof localLoopHandle?.unref === 'function') localLoopHandle.unref();
        }
      }
      const summary = formatLiveBodySummary(getCurrentScene());
      setStatus(`Playing (steps: ${stepCount}${summary ? `, ${summary}` : ''})`);
      return { running, stepCount };
    },
    pause() {
      running = false;
      stopLocalLoop();
      if (typeof host.pause === 'function') {
        const res = host.pause();
        if (Number.isInteger(res?.stepCount)) stepCount = res.stepCount;
        const summary = formatLiveBodySummary(res?.scene ?? getCurrentScene());
        setStatus(`Paused (steps: ${stepCount}${summary ? `, ${summary}` : ''})`);
        return res;
      }
      const summary = formatLiveBodySummary(getCurrentScene());
      setStatus(`Paused (steps: ${stepCount}${summary ? `, ${summary}` : ''})`);
      return { running, stepCount };
    },
    step(n = 1) {
      const steps = Math.max(1, Math.min(240, Math.floor(Number.isFinite(Number(n)) ? Number(n) : 1)));
      if (running) {
        running = false;
        stopLocalLoop();
        host.pause?.();
      }
      if (typeof host.step === 'function') {
        const res = host.step(steps);
        if (Number.isInteger(res?.stepCount)) stepCount = res.stepCount;
        else stepCount += steps;
        const scene = res?.scene?.schema === 'sculta.physics-scene' ? res.scene : getCurrentScene();
        setStatus(`Stepped to ${stepCount}${statusSuffix(scene)}`);
        return res;
      }
      const out = stepLocalWorld(steps);
      setStatus(`Stepped to ${stepCount}${statusSuffix(out.scene)}`);
      return out;
    },
    reset() {
      running = false;
      stopLocalLoop();
      stepCount = 0;
      localWorld = null;
      let restoredScene = null;
      if (typeof host.reset === 'function') {
        const res = host.reset();
        restoredScene = res?.schema === 'sculta.physics-scene'
          ? res
          : (res?.scene?.schema === 'sculta.physics-scene' ? res.scene : getCurrentScene());
      } else {
        restoredScene = restoreScene(initialSnapshot);
        host.setScene(restoredScene, { label: 'reset' });
      }
      renderBodies();
      syncInspector();
      setStatus(`Reset to initial snapshot${statusSuffix(restoredScene)}`);
      return restoredScene;
    },
    bake(opts = {}) {
      const scene = getCurrentScene();
      const firstSelected = selectedIds.values().next().value;
      const firstDynamic = scene.bodies.find((b) => b && b.mode === 'dynamic')?.id;
      const targetId = opts.targetId ?? firstSelected ?? firstDynamic ?? 'all';
      const bakeArgs = { targetId, targetKind: 'object', fps: 30, durationSec: 2, ...opts };
      const res = typeof host.bake === 'function'
        ? host.bake(bakeArgs)
        : runPhysicsBake(scene, bakeArgs);
      if (typeof host.bake !== 'function' && res?.ok && typeof host.addBakedClip === 'function') {
        host.addBakedClip(res.value.tracks, res.value.contract);
      }
      if (!res?.ok) {
        const msg = res?.issues?.map((i) => i.message).join(' ') || 'Bake failed.';
        setStatus(`Bake error: ${msg}`);
        return res;
      }
      const m = res.value.metrics;
      setStatus(`Baked ${targetId}: ${m.keyCount} keyframe(s), disp=${m.displacement.toFixed(3)}m`);
      return res;
    },
    undo() {
      if (typeof host.undo === 'function') {
        host.undo();
      } else if (undoStack.length > 0) {
        redoStack.push(getCurrentScene());
        host.setScene(undoStack.pop(), { label: 'undo' });
      } else {
        setStatus('Nothing to undo.');
        return false;
      }
      localWorld = null;
      renderBodies();
      syncInspector();
      setStatus('Undid last change.');
      return true;
    },
    redo() {
      if (typeof host.redo === 'function') {
        host.redo();
      } else if (redoStack.length > 0) {
        undoStack.push(getCurrentScene());
        host.setScene(redoStack.pop(), { label: 'redo' });
      } else {
        setStatus('Nothing to redo.');
        return false;
      }
      localWorld = null;
      renderBodies();
      syncInspector();
      setStatus('Redid change.');
      return true;
    },
    toggleDebug() {
      debugViz = !debugViz;
      if (debugBtnEl) debugBtnEl.setAttribute('aria-pressed', debugViz ? 'true' : 'false');
      host.setDebugViz?.(debugViz);
      setStatus(`Debug viz: ${debugViz ? 'on' : 'off'}`);
    }
  };

  function controlBox(doc, id, title) {
    const box = doc.createElement('fieldset');
    box.id = `gap7-physics-${id}`;
    Object.assign(box.style, { display: 'grid', gap: '6px', margin: '0', minWidth: '0' });
    const legend = doc.createElement('legend');
    legend.textContent = title;
    box.appendChild(legend);
    const field = (label, control) => {
      const row = doc.createElement('label');
      Object.assign(row.style, { display: 'grid', gap: '2px' });
      const text = doc.createElement('span');
      text.textContent = label;
      row.appendChild(text);
      row.appendChild(control);
      styleTouchControl(control);
      box.appendChild(row);
      return control;
    };
    return {
      box,
      select(name, label, choices) {
        const list = doc.createElement('select');
        list.id = `gap7-physics-${name}`;
        for (const [value, text] of choices) {
          const option = doc.createElement('option');
          option.value = value; option.textContent = text;
          list.appendChild(option);
        }
        return field(label, list);
      },
      slider(name, label, min, max, value, step) {
        const input = doc.createElement('input');
        Object.assign(input, { type: 'range', id: `gap7-physics-${name}`, min: String(min), max: String(max), step: String(step), value: String(value) });
        return field(label, input);
      },
      buttons(list) {
        const row = doc.createElement('div');
        Object.assign(row.style, { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 5.5em), 1fr))', gap: '6px' });
        for (const [name, text, run] of list) {
          const b = doc.createElement('button');
          Object.assign(b, { id: `gap7-physics-${name}`, type: 'button', textContent: text });
          styleTouchControl(b);
          b.addEventListener('click', async () => {
            b.disabled = true;
            try { await run(); renderBodies(); syncInspector(); } catch (error) { setStatus(error.message); } finally { b.disabled = false; }
          });
          row.appendChild(b);
        }
        box.appendChild(row);
      }
    };
  }

  const kept = (n) => `Kept. Undo takes ${n} step${n === 1 ? '' : 's'}.`;

  function dropControls(doc) {
    const { box, select, slider, buttons: row } = controlBox(doc, 'drop', 'Drop my model');
    const what = select('drop-mode', 'What falls', [['whole', 'Whole model, one piece'], ['selected', 'Selected part onto the rest'], ['parts', 'Every part loose']]);
    const tilt = slider('drop-tilt', 'Tilt', 0, 45, 10, 1), bounce = slider('drop-bounce', 'Bounce', 0, 0.9, 0.1, 0.05);
    row([
      ['drop-btn', 'Drop', () => {
        host.dropModel({ mode: what.value, tilt: Number(tilt.value), bounce: Number(bounce.value) });
        selectedIds.clear();
        actions.play();
      }],
      ['drop-back-btn', 'Put back', () => { host.endModel(false); running = false; setStatus('The model is back where it was.'); }],
      ['drop-keep-btn', 'Keep pose', () => { const { undoSteps } = host.endModel(true); running = false; setStatus(kept(undoSteps)); }]
    ]);
    return box;
  }

  function ragdollControls(doc) {
    const { box, select, slider, buttons: row } = controlBox(doc, 'ragdoll', 'Ragdoll: a rigged model falls down');
    const way = select('ragdoll-way', 'Falls', [['180', 'Backward'], ['0', 'Forward'], ['90', 'To its left'], ['-90', 'To its right']]);
    const push = slider('ragdoll-push', 'Push', 0, 8, 1, 0.5), limp = slider('ragdoll-limp', 'Limp', 0, 1, 0.7, 0.05), seconds = slider('ragdoll-seconds', 'Seconds at most', 1, 60, 4, 1);
    row([['ragdoll-btn', 'Fall down', async () => {
      const result = await host.ragdoll({ direction: Number(way.value), push: Number(push.value), limp: Number(limp.value), seconds: Number(seconds.value), onProgress: (t) => setStatus(`Falling: ${t.toFixed(1)} s`) });
      host.playModel();
      running = false;
      setStatus(`${result.limbs} limbs fell. The fall is in the animation from ${result.from.toFixed(1)} s. Undo takes it out.`);
    }]]);
    return box;
  }

  function simControls(doc) {
    const { box, select, slider, buttons: row } = controlBox(doc, 'sim', 'Jelly, cloth, liquid and tearing');
    const kind = select('sim-kind', 'Make', [['soft', 'Jelly: the whole model'], ['soft-selected', 'Jelly: the selected part'], ['cloth', 'Cloth over the model'], ['tear', 'Tight fabric you can rip: whole model'], ['tear-selected', 'Tight fabric you can rip: selected part'], ['tear-curtain', 'Hanging fabric you can rip'], ['liquid', 'Liquid poured on the model'], ['liquid-selected', 'Liquid poured on the selected part']]);
    const rate = select('sim-fps', 'Recorded pictures a second', [['12', '12, small file'], ['24', '24, film'], ['30', '30'], ['60', '60, every step']]);
    const softness = slider('sim-softness', 'Softness', 0, 1, 0.5, 0.05);
    const fabric = select('sim-fabric', 'Fabric', [['cotton', 'Cotton'], ['silk', 'Silk'], ['denim', 'Denim'], ['leather', 'Leather'], ['canvas', 'Canvas']]);
    const size = slider('sim-size', 'Sheet size', 0.5, 2.5, 1.6, 0.1), wind = slider('sim-wind', 'Wind', 0, 15, 0, 1);
    const liquid = select('sim-liquid', 'Liquid', [['water', 'Water'], ['honey', 'Honey'], ['slime', 'Slime'], ['chocolate', 'Chocolate'], ['lava', 'Lava']]);
    const amount = select('sim-amount', 'Amount', [['medium', 'Medium'], ['small', 'Small'], ['large', 'Large, slower']]);
    const ripped = select('sim-rip-fabric', 'Rip fabric', [['tights', 'Tights, sheer and ladders'], ['cotton', 'Cotton'], ['denim', 'Denim'], ['rubber', 'Rubber, very stretchy'], ['paper', 'Paper']]);
    const color = select('sim-rip-color', 'Fabric color', [['', 'Normal'], ['#17171c', 'Black'], ['#f2f2f2', 'White'], ['#b3202c', 'Red'], ['#2456b8', 'Blue'], ['#2f8f4e', 'Green'], ['#d9729b', 'Pink'], ['#c79a6b', 'Tan']]);
    const finger = select('sim-rip-tool', 'Finger', [['pull', 'Pull until it rips'], ['cut', 'Cut'], ['hole', 'Punch a hole']]);
    finger.addEventListener('change', () => { host.sim.tool = finger.value; });
    const only = () => { for (const [group, list] of [['tear', [ripped, color, finger]], ['soft', [softness]], ['cloth', [fabric, size, wind]], ['liquid', [liquid, amount]]]) for (const c of list) c.parentElement.style.display = kind.value.startsWith(group) ? 'grid' : 'none'; };
    kind.addEventListener('change', only); only();
    let part = {};
    const take = slider('sim-take', 'Take: drag to look back, up to 60 seconds', 0, 60, 0, 'any');
    const range = () => { if (!host.sim.active) return null; const t = host.sim.pause().take; take.min = String(t.from); take.max = String(t.to); return t; };
    for (const type of ['pointerdown', 'focus']) take.addEventListener(type, range); // the range grows while it runs
    take.addEventListener('input', () => { if (range()) host.sim.scrub(Number(take.value)).then(({ take: t }) => setStatus(`${(t.at ?? t.to).toFixed(1)} s, take runs from ${t.from.toFixed(1)} to ${t.to.toFixed(1)} s.${t.note ? ` Only the last seconds are kept: ${t.note}` : ''}`), (error) => setStatus(error.message)); });
    const mark = (end, text) => () => { const t = range(); if (!t) throw Error('Start a simulation first.'); part[end] = t.at ?? t.to; setStatus(`The animation ${text} at ${part[end].toFixed(1)} s.`); };
    row([
      ['sim-from-btn', 'Start here', mark('from', 'starts')],
      ['sim-to-btn', 'End here', mark('to', 'ends')],
      ['sim-recover-btn', 'Recover take', async () => { host.pause(); running = false; part = {}; await host.sim.recover(); const t = range(); take.value = String(t.to); setStatus(`The take is back, ${(t.to - t.from).toFixed(1)} seconds. Drag Take to look, then Keep or Put back.`); }]
    ]);
    row([
      ['sim-btn', 'Start', () => {
        const [name, selected] = kind.value.split('-');
        const args = { soft: { softness: Number(softness.value), what: selected ?? 'whole' }, cloth: { fabric: fabric.value, size: Number(size.value), wind: Number(wind.value) }, liquid: { liquid: liquid.value, amount: amount.value, aim: selected ?? 'middle' }, tear: { fabric: ripped.value, ...(color.value && { color: color.value }), shape: selected === 'curtain' ? 'curtain' : 'wrap', what: selected === 'selected' ? 'selected' : 'whole' } }[name];
        host.startSim(name, { ...args, fps: Number(rate.value) }); part = {};
        running = false;
        host.sim.play((error) => setStatus(error.message));
        host.sim.tool = finger.value;
        setStatus(name === 'tear' ? 'Drag the fabric with one or two fingers. Drag beside it to turn the view.' : 'Running. Your model is safe until you tap Keep.');
      }],
      ['sim-pause-btn', 'Pause', () => {
        if (host.sim.playing) { host.sim.pause(); setStatus('Paused. Tap Pause again to go on.'); }
        else { host.sim.play((error) => setStatus(error.message)); setStatus('Running.'); }
      }],
      ['sim-back-btn', 'Put back', () => { host.sim.end(false); setStatus('The model is as it was.'); }],
      ['sim-keep-btn', 'Keep', () => { const r = host.sim.end(true); setStatus(kept(r.undoSteps) + (r.follows ? ' It follows the character.' : '')); }],
      ['sim-film-btn', 'Keep as animation', async () => { const r = await host.sim.end(true, { animate: true, ...part }); part = {}; setStatus(`${r.seconds} seconds are now an animation with ${Math.round(10 * r.fps) / 10} pictures a second. Press Play above. ${kept(1)}`); }]
    ]);
    return box;
  }

  function breakControls(doc) {
    const { box, select, slider, buttons: row } = controlBox(doc, 'break', 'Break it');
    const what = select('break-what', 'What breaks', [['whole', 'Whole model'], ['selected', 'Selected part']]);
    const pieces = slider('break-pieces', 'Pieces', 2, 40, 12, 1);
    const burst = slider('break-burst', 'Blast, for Break and drop', 0, 1, 0.4, 0.05);
    const hint = doc.createElement('p');
    hint.textContent = 'After Break and drop, use Put back or Keep pose above. Undo joins the pieces again.';
    hint.style.margin = '0';
    box.appendChild(hint);
    const run = async (drop) => {
      const result = await host.breakModel({ what: what.value, pieces: Number(pieces.value), seed: Math.floor(Math.random() * 4294967296), drop, burst: Number(burst.value) });
      selectedIds.clear();
      if (drop) actions.play();
      else setStatus(`Broke into ${result.pieces} pieces. Undo joins them again.`);
    };
    row([['break-btn', 'Break', () => run(false)], ['break-drop-btn', 'Break and drop', () => run(true)]]);
    return box;
  }

  if (isDom) {
    const doc = root.ownerDocument;
    container = doc.createElement('section');
    container.id = 'gap7-physics-editor';
    container.setAttribute('aria-label', 'Physics & Simulation Scene Editor');
    container.style.display = 'grid';
    container.style.gap = '8px';

    const title = doc.createElement('h3');
    title.id = 'gap7-physics-title';
    title.textContent = 'Physics Scene';
    container.appendChild(title);

    statusEl = doc.createElement('div');
    statusEl.id = 'gap7-physics-status';
    statusEl.setAttribute('role', 'status');
    statusEl.textContent = 'Ready.';
    statusEl.style.fontSize = '12px';
    container.appendChild(statusEl);

    if (typeof host.dropModel === 'function') for (const make of [dropControls, ragdollControls, simControls, breakControls]) container.appendChild(make(doc));

    // Profile picker
    const profRow = doc.createElement('div');
    profRow.style.display = 'grid';
    profRow.style.gap = '4px';
    const profLabel = doc.createElement('label');
    profLabel.htmlFor = 'gap7-physics-profile-select';
    profLabel.textContent = 'Quality Profile';
    profileSelectEl = doc.createElement('select');
    profileSelectEl.id = 'gap7-physics-profile-select';
    styleTouchControl(profileSelectEl);
    for (const name of QUALITY_PROFILES) {
      const opt = doc.createElement('option');
      opt.value = name;
      opt.textContent = PROFILE_BUDGETS[name]?.label ?? name;
      profileSelectEl.appendChild(opt);
    }
    profileSelectEl.value = initialSnapshot.qualityProfile;
    profileSelectEl.addEventListener('change', () => {
      const next = getCurrentScene();
      next.qualityProfile = profileSelectEl.value;
      const res = applySceneEdit(next, `profile:${next.qualityProfile}`);
      if (res.ok) setStatus(`Profile: ${next.qualityProfile}`);
    });
    profRow.appendChild(profLabel);
    profRow.appendChild(profileSelectEl);
    container.appendChild(profRow);

    // Playback & history controls
    const ctrlRow = doc.createElement('div');
    ctrlRow.style.display = 'grid';
    ctrlRow.style.gridTemplateColumns = 'repeat(auto-fit, minmax(min(100%, 5.5em), 1fr))';
    ctrlRow.style.gap = '6px';
    const buttons = [
      ['gap7-physics-play-btn', 'Play', actions.play],
      ['gap7-physics-pause-btn', 'Pause', actions.pause],
      ['gap7-physics-step-btn', 'Step', () => actions.step(1)],
      ['gap7-physics-reset-btn', 'Reset', actions.reset],
      ['gap7-physics-undo-btn', 'Undo', actions.undo],
      ['gap7-physics-redo-btn', 'Redo', actions.redo],
      ['gap7-physics-validate-btn', 'Validate', () => {
        const res = validatePhysicsScene(getCurrentScene());
        setStatus(res.ok ? `Valid: ${res.value.bodies.length} body(ies), ${res.value.constraints.length} constraint(s).` : `Invalid: ${res.issues[0]?.message}`);
      }],
      ['gap7-physics-budget-btn', 'Budget', () => {
        const scene = getCurrentScene();
        const res = checkSceneBudget(scene, scene.qualityProfile);
        setStatus(res.ok && res.value.withinBudget ? `Budget OK (${scene.qualityProfile})` : `Budget warning: ${res.issues.length} issue(s)`);
      }]
    ];
    for (const [id, label, handler] of buttons) {
      const btn = doc.createElement('button');
      btn.id = id;
      btn.type = 'button';
      btn.textContent = label;
      styleTouchControl(btn);
      btn.addEventListener('click', handler);
      ctrlRow.appendChild(btn);
    }
    container.appendChild(ctrlRow);

    // Debug, multi-select, and bake controls
    const toggleRow = doc.createElement('div');
    toggleRow.style.display = 'grid';
    toggleRow.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))';
    toggleRow.style.gap = '6px';

    debugBtnEl = doc.createElement('button');
    debugBtnEl.id = 'gap7-physics-debug-btn';
    debugBtnEl.type = 'button';
    debugBtnEl.textContent = 'Debug Viz';
    debugBtnEl.setAttribute('aria-pressed', 'false');
    styleTouchControl(debugBtnEl);
    debugBtnEl.addEventListener('click', actions.toggleDebug);

    const multiBtn = doc.createElement('button');
    multiBtn.id = 'gap7-physics-multiselect-btn';
    multiBtn.type = 'button';
    multiBtn.textContent = 'Multi-Select';
    multiBtn.setAttribute('aria-pressed', 'false');
    styleTouchControl(multiBtn);
    multiBtn.addEventListener('click', () => {
      multiSelectEnabled = !multiSelectEnabled;
      multiBtn.setAttribute('aria-pressed', multiSelectEnabled ? 'true' : 'false');
      setStatus(`Multi-select: ${multiSelectEnabled ? 'on' : 'off'}`);
    });

    const bakeBtn = doc.createElement('button');
    bakeBtn.id = 'gap7-physics-bake-btn';
    bakeBtn.type = 'button';
    bakeBtn.textContent = 'Bake';
    styleTouchControl(bakeBtn);
    bakeBtn.addEventListener('click', () => actions.bake());

    toggleRow.appendChild(debugBtnEl);
    toggleRow.appendChild(multiBtn);
    toggleRow.appendChild(bakeBtn);
    container.appendChild(toggleRow);

    // Body add/remove + list
    const bodyActions = doc.createElement('div');
    bodyActions.style.display = 'grid';
    bodyActions.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
    bodyActions.style.gap = '6px';

    const addBtn = doc.createElement('button');
    addBtn.id = 'gap7-physics-add-body-btn';
    addBtn.type = 'button';
    addBtn.textContent = 'Add Body';
    styleTouchControl(addBtn);
    addBtn.addEventListener('click', () => {
      const next = getCurrentScene();
      const id = makeEntityId('body', next.bodies);
      next.bodies.push({ id, name: id, mode: 'dynamic', mass: 1, position: [0, 1, 0], rotation: [0, 0, 0, 1] });
      const res = applySceneEdit(next, `add:${id}`);
      if (res.ok) {
        selectBody(id, false);
        setStatus(`Added body ${id}.`);
      }
    });

    const removeBtn = doc.createElement('button');
    removeBtn.id = 'gap7-physics-remove-body-btn';
    removeBtn.type = 'button';
    removeBtn.textContent = 'Remove Selected';
    styleTouchControl(removeBtn);
    removeBtn.addEventListener('click', () => {
      if (selectedIds.size === 0) {
        setStatus('Select a body to remove.');
        return;
      }
      const next = getCurrentScene();
      next.bodies = next.bodies.filter((b) => !selectedIds.has(b.id));
      next.colliders = next.colliders.filter((c) => !selectedIds.has(c.bodyId));
      next.constraints = next.constraints.filter((c) => !selectedIds.has(c.bodyA) && !selectedIds.has(c.bodyB));
      const count = selectedIds.size;
      selectedIds.clear();
      const res = applySceneEdit(next, 'remove-selected');
      if (res.ok) setStatus(`Removed ${count} body(ies).`);
    });

    bodyActions.appendChild(addBtn);
    bodyActions.appendChild(removeBtn);
    container.appendChild(bodyActions);

    bodyListEl = doc.createElement('div');
    bodyListEl.id = 'gap7-physics-body-list';
    bodyListEl.style.display = 'grid';
    bodyListEl.style.gap = '4px';
    container.appendChild(bodyListEl);

    // Body inspector
    const inspector = doc.createElement('div');
    inspector.id = 'gap7-physics-inspector';
    inspector.style.display = 'grid';
    inspector.style.gridTemplateColumns = '1fr 1fr auto';
    inspector.style.gap = '6px';

    inspectorModeEl = doc.createElement('select');
    inspectorModeEl.id = 'gap7-physics-inspector-mode';
    inspectorModeEl.setAttribute('aria-label', 'Body Mode');
    styleTouchControl(inspectorModeEl);
    for (const m of BODY_MODES) {
      const opt = doc.createElement('option');
      opt.value = m;
      opt.textContent = m;
      inspectorModeEl.appendChild(opt);
    }

    inspectorMassEl = doc.createElement('input');
    inspectorMassEl.id = 'gap7-physics-inspector-mass';
    inspectorMassEl.type = 'number';
    inspectorMassEl.step = '0.1';
    inspectorMassEl.placeholder = 'Mass';
    inspectorMassEl.setAttribute('aria-label', 'Body Mass');
    styleTouchControl(inspectorMassEl);

    const applyInspBtn = doc.createElement('button');
    applyInspBtn.id = 'gap7-physics-inspector-apply-btn';
    applyInspBtn.type = 'button';
    applyInspBtn.textContent = 'Apply';
    styleTouchControl(applyInspBtn);
    applyInspBtn.addEventListener('click', () => {
      const firstId = selectedIds.values().next().value;
      if (!firstId) {
        setStatus('Select a body to inspect.');
        return;
      }
      const next = getCurrentScene();
      const target = next.bodies.find((b) => b.id === firstId);
      if (!target) return;
      const mode = inspectorModeEl.value;
      const mass = Number(inspectorMassEl.value);
      if (!Number.isFinite(mass) || mass < 0 || (mode === 'dynamic' && mass <= 0)) {
        setStatus('Error: Invalid mass for body mode.');
        return;
      }
      target.mode = mode;
      target.mass = mass;
      const res = applySceneEdit(next, `inspect:${firstId}`);
      if (res.ok) setStatus(`Updated ${firstId}: ${mode}, mass ${mass}`);
    });

    inspector.appendChild(inspectorModeEl);
    inspector.appendChild(inspectorMassEl);
    inspector.appendChild(applyInspBtn);
    container.appendChild(inspector);

    root.appendChild(container);
    renderBodies();
    syncInspector();
  }

  return {
    id: 'gap7-physics-editor',
    tools: PHYSICS_MCP_TOOLS,
    selectBody,
    play: actions.play,
    pause: actions.pause,
    step: actions.step,
    reset: actions.reset,
    bake: actions.bake,
    getState() {
      return {
        running,
        debugViz,
        stepCount,
        selectedIds: Array.from(selectedIds),
        undoDepth: undoStack.length,
        redoDepth: redoStack.length
      };
    },
    refresh() {
      renderBodies();
      syncInspector();
      const valid = validatePhysicsScene(getCurrentScene());
      setStatus(valid.ok ? `Bodies: ${valid.value.bodies.length} · Constraints: ${valid.value.constraints.length}` : 'Scene invalid.');
      return valid;
    },
    dispose() {
      running = false;
      stopLocalLoop();
      unsubscribeHostStep?.();
      unsubscribeHostStep = null;
      host.pause?.();
      container?.remove?.();
      container = null;
      statusEl = null;
      bodyListEl = null;
      inspectorModeEl = null;
      inspectorMassEl = null;
      profileSelectEl = null;
      debugBtnEl = null;
      selectedIds.clear();
    }
  };
}
