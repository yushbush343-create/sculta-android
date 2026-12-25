// Gap 5 (skeleton slice): Dedicated Custom Skeleton, Appendages, IK/FK & Constraints Panel + MCP hooks.
// Exports SKELETON_MCP_TOOLS (validated with validateMcpToolDefs) and registerSkeletonPanel(host) (guarded with assertPanelHost).
// Uses unique DOM IDs prefixed with `gap5-rig-skeleton-` and >=44px mobile touch targets.

import {
  assertPanelHost,
  validateMcpToolDefs,
  createRigExtension,
  okResult
} from './rig-contract.mjs';
import {
  APPENDAGE_KINDS,
  createSkeletonDoc,
  createBone,
  renameBone,
  reparentBone,
  deleteBone,
  duplicateBoneSubtree,
  mirrorBoneSubtree,
  resolveMultiRoot,
  addAppendage,
  computeAppendageSolveOrder
} from './skeleton-edit.mjs';
import { solveRigChainIK } from './ik-solvers.mjs';
import {
  evaluateConstraints,
  bakeConstraintsToTracks,
  detectConstraintCycles
} from './constraints.mjs';

function readDocFromCtx(ctx) {
  const raw = typeof ctx?.getRig === 'function' ? ctx.getRig() : ctx?.rig;
  if (raw && typeof raw === 'object' && raw.rig && Array.isArray(raw.rig.bones)) {
    return createSkeletonDoc({
      rig: raw.rig,
      extension: raw.extension ?? ctx?.getExtension?.() ?? createRigExtension(),
      tracks: raw.tracks ?? ctx?.getTracks?.() ?? [],
      binding: raw.binding ?? ctx?.getBinding?.() ?? null
    });
  }
  return createSkeletonDoc({
    rig: raw,
    extension: ctx?.getExtension?.() ?? ctx?.extension ?? createRigExtension(),
    tracks: ctx?.getTracks?.() ?? ctx?.tracks ?? [],
    binding: ctx?.getBinding?.() ?? ctx?.binding ?? null
  });
}

function writeDocToCtx(ctx, nextDoc) {
  if (typeof ctx?.setRig !== 'function') return;
  ctx.setRig({
    rig: nextDoc.rig,
    extension: nextDoc.extension,
    tracks: nextDoc.tracks,
    binding: nextDoc.binding
  });
}

function poseMapFromArgs(rig, poseObj = null) {
  const map = new Map();
  for (const b of rig.bones) {
    const override = poseObj && typeof poseObj === 'object' ? poseObj[b.id] : null;
    map.set(b.id, override ? structuredClone(override) : structuredClone(b.restTransform));
  }
  return map;
}

function serializePoseMap(poseMap) {
  const out = {};
  for (const [id, tr] of poseMap.entries()) {
    out[id] = tr;
  }
  return out;
}

export const SKELETON_MCP_TOOLS = Object.freeze([
  {
    name: 'sculta_skeleton_create_bone',
    description: 'Create a new bone under an existing parent bone with pure snapshot-safe state updates.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        parentId: { type: 'string' },
        position: { type: 'array', items: { type: 'number' } },
        quaternion: { type: 'array', items: { type: 'number' } },
        scale: { type: 'array', items: { type: 'number' } },
        restTransform: { type: 'object' },
        worldTransform: { type: 'object' },
        meta: { type: 'object' },
        attachment: { type: 'object' }
      },
      required: ['parentId']
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const restTransform = args.restTransform ?? (
        args.position || args.quaternion || args.scale
          ? {
            position: args.position ?? [0, 0, 0],
            quaternion: args.quaternion ?? [0, 0, 0, 1],
            scale: args.scale ?? [1, 1, 1]
          }
          : undefined
      );
      const res = createBone(doc, {
        id: args.id,
        name: args.name,
        parentId: args.parentId,
        restTransform,
        worldTransform: args.worldTransform,
        meta: args.meta,
        attachment: args.attachment
      });
      if (res.ok) writeDocToCtx(ctx, res.value);
      return res;
    }
  },
  {
    name: 'sculta_skeleton_rename_bone',
    description: 'Rename a bone display name while keeping its stable bone ID and references unchanged.',
    inputSchema: {
      type: 'object',
      properties: {
        boneId: { type: 'string' },
        name: { type: 'string' }
      },
      required: ['boneId', 'name']
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const res = renameBone(doc, { boneId: args.boneId, name: args.name });
      if (res.ok) writeDocToCtx(ctx, res.value);
      return res;
    }
  },
  {
    name: 'sculta_skeleton_reparent_bone',
    description: 'Reparent a bone under a new ancestor while optionally preserving world rest pose and remapping animation.',
    inputSchema: {
      type: 'object',
      properties: {
        boneId: { type: 'string' },
        newParentId: { type: 'string' },
        preserveWorld: { type: 'boolean' },
        remapAnimation: { type: 'boolean' }
      },
      required: ['boneId', 'newParentId']
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const res = reparentBone(doc, args);
      if (res.ok) writeDocToCtx(ctx, res.value);
      return res;
    }
  },
  {
    name: 'sculta_skeleton_duplicate_bone',
    description: 'Duplicate a bone subtree under a target parent with unique IDs and optional metadata, constraints, and animation copies.',
    inputSchema: {
      type: 'object',
      properties: {
        boneId: { type: 'string' },
        parentId: { type: 'string' },
        idSuffix: { type: 'string' },
        transformOffset: { type: 'array', items: { type: 'number' } },
        copyMeta: { type: 'boolean' },
        copyConstraints: { type: 'boolean' },
        copyAnimation: { type: 'boolean' }
      },
      required: ['boneId']
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const res = duplicateBoneSubtree(doc, args);
      if (res.ok) writeDocToCtx(ctx, res.value);
      return res;
    }
  },
  {
    name: 'sculta_skeleton_mirror_bone',
    description: 'Mirror a bone subtree across the YZ plane (.L <-> .R) using proper rotations and positive scale.',
    inputSchema: {
      type: 'object',
      properties: {
        boneId: { type: 'string' },
        parentId: { type: 'string' },
        copyConstraints: { type: 'boolean' },
        copyAnimation: { type: 'boolean' }
      },
      required: ['boneId']
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const res = mirrorBoneSubtree(doc, args);
      if (res.ok) writeDocToCtx(ctx, res.value);
      return res;
    }
  },
  {
    name: 'sculta_skeleton_delete_bone',
    description: 'Delete a non-root bone with explicit child handling (reparent-children, delete-subtree, or fail) and cleanup.',
    inputSchema: {
      type: 'object',
      properties: {
        boneId: { type: 'string' },
        mode: { type: 'string', enum: ['reparent-children', 'delete-subtree', 'fail'] },
        remapWeights: { type: 'boolean' },
        remapAnimation: { type: 'boolean' }
      },
      required: ['boneId']
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const res = deleteBone(doc, args);
      if (res.ok) writeDocToCtx(ctx, res.value);
      return res;
    }
  },
  {
    name: 'sculta_skeleton_add_appendage',
    description: 'Attach an arm, leg, tail, wing, jaw, tentacle, spine, horn, or chain appendage with optional mirroring and cycle-free constraints.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...APPENDAGE_KINDS] },
        idPrefix: { type: 'string' },
        parentId: { type: 'string' },
        side: { type: 'string', enum: ['L', 'R', 'C'] },
        mirror: { type: 'boolean' },
        segments: { type: 'integer' },
        length: { type: 'number' },
        direction: { type: 'array', items: { type: 'number' } },
        worldStart: { type: 'array', items: { type: 'number' } },
        addConstraints: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } }
      },
      required: ['kind', 'parentId']
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const res = addAppendage(doc, args);
      if (res.ok) writeDocToCtx(ctx, res.value);
      return res;
    }
  },
  {
    name: 'sculta_skeleton_resolve_multi_root',
    description: 'Resolve multi-root candidate bones using an explicit strategy: wrap-root, select-primary, or reject.',
    inputSchema: {
      type: 'object',
      properties: {
        rawBones: { type: 'array' },
        strategy: { type: 'string', enum: ['wrap-root', 'select-primary', 'reject'] },
        rootId: { type: 'string' },
        rootName: { type: 'string' },
        primaryRootId: { type: 'string' },
        apply: { type: 'boolean' }
      },
      required: ['rawBones', 'strategy']
    },
    handler(ctx, args = {}) {
      const res = resolveMultiRoot(args.rawBones, {
        strategy: args.strategy,
        rootId: args.rootId,
        rootName: args.rootName,
        primaryRootId: args.primaryRootId
      });
      if (!res.ok) return res;
      if (args.apply === true) writeDocToCtx(ctx, res.value);
      return okResult({
        rootId: res.value.rig.rootId,
        boneCount: res.value.rig.bones.length,
        doc: res.value
      }, res.issues);
    }
  },
  {
    name: 'sculta_skeleton_solve_ik',
    description: 'Solve inverse kinematics for a contiguous bone chain using analytic two-bone, FABRIK, or damped CCD.',
    inputSchema: {
      type: 'object',
      properties: {
        chainBoneIds: { type: 'array', items: { type: 'string' } },
        target: { type: 'array', items: { type: 'number' } },
        solver: { type: 'string', enum: ['auto', 'two-bone', 'fabrik', 'ccd'] },
        pole: { type: 'array', items: { type: 'number' } },
        targetSpace: { type: 'string', enum: ['world', 'parent', 'local', 'bone'] },
        poleSpace: { type: 'string', enum: ['world', 'parent', 'local', 'bone'] },
        endOrientation: { type: 'array', items: { type: 'number' } },
        tolerance: { type: 'number' },
        maxIterations: { type: 'integer' },
        pose: { type: 'object' }
      },
      required: ['chainBoneIds', 'target']
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const poseMap = poseMapFromArgs(doc.rig, args.pose);
      const res = solveRigChainIK(doc.rig, poseMap, args.chainBoneIds, args.target, args);
      if (!res.ok) return res;
      return okResult({
        solver: res.value.solver,
        reached: res.value.reached,
        reason: res.value.reason,
        error: res.value.error,
        iterations: res.value.iterations,
        chainWorldPoints: res.value.chainWorldPoints,
        pose: serializePoseMap(res.value.poseMap)
      }, res.issues);
    }
  },
  {
    name: 'sculta_skeleton_evaluate_constraints',
    description: 'Evaluate all bone constraints in deterministic topological order with cycle detection.',
    inputSchema: {
      type: 'object',
      properties: {
        constraints: { type: 'array' },
        passes: { type: 'integer' },
        pose: { type: 'object' }
      }
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const constraints = args.constraints ?? doc.extension.constraints;
      const poseMap = poseMapFromArgs(doc.rig, args.pose);
      const res = evaluateConstraints(doc.rig, poseMap, constraints, { passes: args.passes });
      if (!res.ok) return res;
      return okResult({
        solveOrder: res.value.solveOrder,
        boneCount: doc.rig.bones.length,
        cycleCount: 0,
        pose: serializePoseMap(res.value.poseMap)
      }, res.issues);
    }
  },
  {
    name: 'sculta_skeleton_bake_constraints',
    description: 'Bake evaluated bone constraints into portable animation tracks and report max live-vs-baked residual.',
    inputSchema: {
      type: 'object',
      properties: {
        constraints: { type: 'array' },
        fps: { type: 'number' },
        startTime: { type: 'number' },
        endTime: { type: 'number' },
        passes: { type: 'integer' },
        apply: { type: 'boolean' }
      }
    },
    handler(ctx, args = {}) {
      const doc = readDocFromCtx(ctx);
      const constraints = args.constraints ?? doc.extension.constraints;
      const res = bakeConstraintsToTracks(doc.rig, doc.tracks, constraints, {
        fps: args.fps,
        startTime: args.startTime,
        endTime: args.endTime,
        passes: args.passes
      });
      if (!res.ok) return res;
      if (args.apply !== false) {
        writeDocToCtx(ctx, { ...doc, tracks: res.value.tracks });
      }
      return res;
    }
  },
  {
    name: 'sculta_skeleton_solve_order',
    description: 'Compute deterministic parent-before-child solve order grouped by root, core, limbs, and appendages.',
    inputSchema: {
      type: 'object',
      properties: {}
    },
    handler(ctx) {
      return computeAppendageSolveOrder(readDocFromCtx(ctx));
    }
  }
]);

const _check = validateMcpToolDefs(SKELETON_MCP_TOOLS);
if (!_check.ok) {
  throw new Error(`Invalid SKELETON_MCP_TOOLS: ${_check.issues.map((i) => i.message).join('; ')}`);
}

function appendNode(parent, child) {
  if (typeof parent.appendChild === 'function') {
    parent.appendChild(child);
  } else if (typeof parent.append === 'function') {
    parent.append(child);
  }
}

function styleTouchTarget(el) {
  el.style.minHeight = '44px';
  el.style.minWidth = '44px';
  el.style.padding = '8px 12px';
  el.style.boxSizing = 'border-box';
}

/**
 * Register the Gap 5 Skeleton, Appendages, IK/FK & Constraints panel inside a validated host.
 */
export function registerSkeletonPanel(host) {
  assertPanelHost(host);

  const root = host.root;
  const domDoc = root?.ownerDocument ?? globalThis.document;
  let container = null;
  let statusEl = null;

  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  if (root && typeof domDoc?.createElement === 'function') {
    container = domDoc.createElement('section');
    container.id = 'gap5-rig-skeleton-panel';
    container.className = 'gap5-rig-section';
    container.setAttribute('aria-label', 'Custom Skeleton, Appendages and Constraints');
    container.style.display = 'grid';
    container.style.gap = '8px';

    const title = domDoc.createElement('h3');
    title.id = 'gap5-rig-skeleton-title';
    title.textContent = 'Skeleton & Appendages';
    appendNode(container, title);

    statusEl = domDoc.createElement('div');
    statusEl.id = 'gap5-rig-skeleton-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    statusEl.style.fontSize = '12px';
    appendNode(container, statusEl);

    const boneIdInput = domDoc.createElement('input');
    boneIdInput.id = 'gap5-rig-skeleton-bone-id';
    boneIdInput.type = 'text';
    boneIdInput.value = 'extra_bone';
    boneIdInput.setAttribute('aria-label', 'Bone ID');
    styleTouchTarget(boneIdInput);
    appendNode(container, boneIdInput);

    const parentIdInput = domDoc.createElement('input');
    parentIdInput.id = 'gap5-rig-skeleton-parent-id';
    parentIdInput.type = 'text';
    parentIdInput.value = '';
    parentIdInput.setAttribute('aria-label', 'Parent bone ID');
    styleTouchTarget(parentIdInput);
    appendNode(container, parentIdInput);

    const kindSelect = domDoc.createElement('select');
    kindSelect.id = 'gap5-rig-skeleton-appendage-kind';
    kindSelect.setAttribute('aria-label', 'Appendage kind');
    styleTouchTarget(kindSelect);
    for (const kind of APPENDAGE_KINDS) {
      const opt = domDoc.createElement('option');
      opt.value = kind;
      opt.textContent = kind;
      appendNode(kindSelect, opt);
    }
    kindSelect.value = 'arm';
    appendNode(container, kindSelect);

    const segInput = domDoc.createElement('input');
    segInput.id = 'gap5-rig-skeleton-appendage-segments';
    segInput.type = 'number';
    segInput.min = '1';
    segInput.max = '32';
    segInput.step = '1';
    segInput.value = '3';
    segInput.setAttribute('aria-label', 'Appendage segments');
    styleTouchTarget(segInput);
    appendNode(container, segInput);

    const strategySelect = domDoc.createElement('select');
    strategySelect.id = 'gap5-rig-skeleton-root-strategy';
    strategySelect.setAttribute('aria-label', 'Multi-root strategy');
    styleTouchTarget(strategySelect);
    for (const strat of ['wrap-root', 'select-primary', 'reject']) {
      const opt = domDoc.createElement('option');
      opt.value = strat;
      opt.textContent = strat;
      appendNode(strategySelect, opt);
    }
    strategySelect.value = 'wrap-root';
    appendNode(container, strategySelect);

    const makeBtn = (id, label, onClick) => {
      const btn = domDoc.createElement('button');
      btn.id = id;
      btn.type = 'button';
      btn.textContent = label;
      btn.setAttribute('aria-label', label);
      styleTouchTarget(btn);
      btn.addEventListener('click', () => {
        try { onClick(); } catch (error) { setStatus(error.message); }
      });
      appendNode(container, btn);
      return btn;
    };

    makeBtn('gap5-rig-skeleton-add-bone', 'Add Bone', () => {
      const doc = readDocFromCtx(host);
      const parentId = parentIdInput.value.trim() || doc.rig.rootId;
      const res = createBone(doc, {
        id: boneIdInput.value.trim() || undefined,
        parentId,
        restTransform: { position: [0, 0.2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }
      });
      if (res.ok) {
        writeDocToCtx(host, res.value);
        setStatus(`Added bone under ${parentId}. Total: ${res.value.rig.bones.length}.`);
      } else {
        setStatus(res.issues.map((i) => i.message).join(' '));
      }
    });

    makeBtn('gap5-rig-skeleton-mirror-bone', 'Mirror Bone (.L ↔ .R)', () => {
      const doc = readDocFromCtx(host);
      const targetId = boneIdInput.value.trim();
      const res = mirrorBoneSubtree(doc, { boneId: targetId, copyConstraints: true, copyAnimation: true });
      if (res.ok) {
        writeDocToCtx(host, res.value);
        setStatus(`Mirrored ${targetId}. Total bones: ${res.value.rig.bones.length}.`);
      } else {
        setStatus(res.issues.map((i) => i.message).join(' '));
      }
    });

    makeBtn('gap5-rig-skeleton-delete-bone', 'Delete Bone', () => {
      const doc = readDocFromCtx(host);
      const targetId = boneIdInput.value.trim();
      const res = deleteBone(doc, { boneId: targetId, mode: 'reparent-children' });
      if (res.ok) {
        writeDocToCtx(host, res.value);
        setStatus(`Deleted ${targetId}. Total bones: ${res.value.rig.bones.length}.`);
      } else {
        setStatus(res.issues.map((i) => i.message).join(' '));
      }
    });

    makeBtn('gap5-rig-skeleton-add-appendage', 'Add Appendage', () => {
      const doc = readDocFromCtx(host);
      const kind = kindSelect.value || 'arm';
      const parentId = parentIdInput.value.trim() || doc.rig.rootId;
      const segments = Math.max(1, Math.min(32, Number.parseInt(segInput.value || '3', 10) || 3));
      const mirror = kind === 'arm' || kind === 'leg' || kind === 'wing';
      const res = addAppendage(doc, {
        kind,
        idPrefix: boneIdInput.value.trim() || kind,
        parentId,
        side: mirror ? 'L' : 'C',
        mirror,
        segments,
        addConstraints: true
      });
      if (res.ok) {
        writeDocToCtx(host, res.value);
        setStatus(`Added ${kind} appendage (${segments} seg${mirror ? ' ×2' : ''}). Bones: ${res.value.rig.bones.length}.`);
      } else {
        setStatus(res.issues.map((i) => i.message).join(' '));
      }
    });

    makeBtn('gap5-rig-skeleton-eval-constraints', 'Evaluate Constraints', () => {
      const doc = readDocFromCtx(host);
      const cycles = detectConstraintCycles(doc.rig, doc.extension.constraints);
      if (cycles.length) {
        setStatus(`Cycles detected: ${cycles.map((c) => c.message).join(' ')}`);
        return;
      }
      const res = evaluateConstraints(doc.rig, poseMapFromArgs(doc.rig), doc.extension.constraints);
      if (res.ok) {
        setStatus(`Evaluated ${res.value.solveOrder.length} constraint(s) with 0 cycles.`);
      } else {
        setStatus(res.issues.map((i) => i.message).join(' '));
      }
    });

    makeBtn('gap5-rig-skeleton-bake-constraints', 'Bake Constraints', () => {
      const doc = readDocFromCtx(host);
      const res = bakeConstraintsToTracks(doc.rig, doc.tracks, doc.extension.constraints, { fps: 30 });
      if (res.ok) {
        writeDocToCtx(host, { ...doc, tracks: res.value.tracks });
        setStatus(`Baked ${res.value.tracks.length} track(s). Max residual: ${res.value.maxResidual.toFixed(5)}.`);
      } else {
        setStatus(res.issues.map((i) => i.message).join(' '));
      }
    });

    makeBtn('gap5-rig-skeleton-solve-order', 'Inspect Solve Order', () => {
      const doc = readDocFromCtx(host);
      const res = computeAppendageSolveOrder(doc);
      if (res.ok) {
        setStatus(`Order: ${res.value.boneOrder.length} bones · ${res.value.appendages.length} appendage chain(s).`);
      } else {
        setStatus(res.issues.map((i) => i.message).join(' '));
      }
    });

    appendNode(root, container);
  }

  return {
    id: 'gap5-rig-skeleton-panel',
    tools: SKELETON_MCP_TOOLS,
    refresh() {
      const doc = readDocFromCtx(host);
      const order = computeAppendageSolveOrder(doc);
      const count = doc.rig?.bones?.length ?? 0;
      const appCount = order.ok ? order.value.appendages.length : 0;
      const constraintCount = doc.extension?.constraints?.length ?? 0;
      setStatus(`Bones: ${count} · Appendages: ${appCount} · Constraints: ${constraintCount}`);
      return { boneCount: count, appendageCount: appCount, constraintCount };
    },
    dispose() {
      if (typeof container?.remove === 'function') container.remove();
      container = null;
      statusEl = null;
    }
  };
}
