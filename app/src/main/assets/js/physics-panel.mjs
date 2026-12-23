// Gap 7 (G7.05): Standalone Physics Scene Editor Panel + Typed MCP Tools.
// Exports PHYSICS_MCP_TOOLS (validated with validatePhysicsMcpTools) and
// registerPhysicsPanel(host) (guarded with assertPhysicsPanelHost).
// Uses unique DOM IDs prefixed with `gap7-physics-` and >=44px mobile touch targets.
// Zero imports from other in-progress Gap 7 worker modules.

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

const BODY_MODE_SET = new Set(BODY_MODES);
const COLLIDER_SHAPE_SET = new Set(COLLIDER_SHAPES);
const CONSTRAINT_KIND_SET = new Set(CONSTRAINT_KINDS);

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isVec3(v) {
  return Array.isArray(v) && v.length === 3 && v.every(isFiniteNum);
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

export const PHYSICS_MCP_TOOLS = Object.freeze([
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
      const id = makeEntityId('col', scene.colliders, args.id);
      const collider = {
        id,
        bodyId: args.bodyId,
        shape: args.shape,
        ...(args.size ? { size: [...args.size] } : {}),
        ...(args.radius !== undefined ? { radius: args.radius } : {}),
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
      const constraint = {
        id,
        kind: args.kind,
        bodyA: String(args.bodyA),
        bodyB: String(args.bodyB),
        ...(args.breakForce !== undefined ? { breakForce: args.breakForce } : {}),
        ...(Array.isArray(args.limits) ? { limits: args.limits.filter(isFiniteNum) } : {})
      };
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
        next.breakForce = args.breakForce;
      }
      if (args.limits !== undefined) {
        if (!Array.isArray(args.limits) || !args.limits.every(isFiniteNum)) {
          return failResult([makePhysicsIssue('PHYS_LIMITS_INVALID', 'error', 'limits must be finite numbers.')]);
        }
        next.limits = [...args.limits];
      }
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
      if (typeof ctx?.play === 'function') ctx.play();
      return okResult({ state: 'playing' });
    }
  },
  {
    name: 'sculta_phys_pause',
    description: 'Pause live physics simulation playback.',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      if (typeof ctx?.pause === 'function') ctx.pause();
      return okResult({ state: 'paused' });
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
      const steps = Math.max(1, Math.min(240, Math.floor(args.steps ?? 1)));
      if (typeof ctx?.step === 'function') {
        const out = ctx.step(steps);
        return okResult({ steps, result: out ?? null });
      }
      return okResult({ steps, result: null });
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
        return okResult({ reset: true, scene: out ?? getSceneFromCtx(ctx) });
      }
      return okResult({ reset: true, scene: getSceneFromCtx(ctx) });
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
      const scene = getSceneFromCtx(ctx);
      try {
        const contract = createBakeSampleContract({
          targetKind: args.targetKind ?? 'object',
          targetId: args.targetId,
          space: 'local',
          units: 'm',
          fps: args.fps ?? 30,
          startTime: 0,
          endTime: Math.max(0, Number(args.durationSec ?? 2)),
          topologyChanging: Boolean(args.topologyChanging),
          provenance: { solver: 'sculta-phys-panel', seed: scene.seed, profile: scene.qualityProfile }
        });
        return okResult({ bake: contract });
      } catch (err) {
        return failResult([makePhysicsIssue('BAKE_CONTRACT_ERROR', 'error', err.message)]);
      }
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

  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  const getCurrentScene = () => snapshotScene(host.getScene() ?? createPhysicsScene());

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

  const actions = {
    play() {
      running = true;
      host.play?.();
      setStatus(`Playing (steps: ${stepCount})`);
    },
    pause() {
      running = false;
      host.pause?.();
      setStatus(`Paused (steps: ${stepCount})`);
    },
    step() {
      stepCount += 1;
      host.step?.(1);
      setStatus(`Stepped to ${stepCount}`);
    },
    reset() {
      running = false;
      stepCount = 0;
      const restored = restoreScene(initialSnapshot);
      host.setScene(restored, { label: 'reset' });
      host.reset?.();
      renderBodies();
      syncInspector();
      setStatus('Reset to initial snapshot.');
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
    ctrlRow.style.gridTemplateColumns = 'repeat(4, minmax(0, 1fr))';
    ctrlRow.style.gap = '6px';
    const buttons = [
      ['gap7-physics-play-btn', 'Play', actions.play],
      ['gap7-physics-pause-btn', 'Pause', actions.pause],
      ['gap7-physics-step-btn', 'Step', actions.step],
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

    // Debug & multi-select toggles
    const toggleRow = doc.createElement('div');
    toggleRow.style.display = 'grid';
    toggleRow.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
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

    toggleRow.appendChild(debugBtnEl);
    toggleRow.appendChild(multiBtn);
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
