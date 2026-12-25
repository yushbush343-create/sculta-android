// Integration hooks for Gap 5 binding worker (G5.01, G5.02, G5.03, G5.06, G5.07).
// Exports BINDING_MCP_TOOLS (validated with validateMcpToolDefs) and
// registerBindingPanel(host) (guarded with assertPanelHost).

import {
  assertPanelHost,
  failResult,
  makeIssue,
  okResult,
  validateMcpToolDefs
} from './rig-contract.mjs';
import {
  bindRigidSegmentsOp,
  detectConnectedSegments,
  setSegmentCollisionOp,
  setSegmentPivotOp,
  verifyRigidPoseIntegrity
} from './rigid-bind.mjs';
import {
  CREATURE_TEMPLATES,
  autoRigCreature,
  overrideCreatureBranchOp
} from './creature-autorig.mjs';
import {
  WEIGHT_METHODS,
  benchmarkWeightMethods,
  computeAutoWeightsOp
} from './auto-weights.mjs';
import {
  FALLOFF_CURVES,
  computeInfluenceHeatmap,
  inspectBoneWeights,
  inspectVertexWeights,
  mirrorWeightsOp,
  normalizeWeightsOp,
  paintWeightsOp,
  setBoneLockOp,
  smoothWeightsOp,
  transferWeightsOp
} from './weight-tools.mjs';
import {
  bindHumanoidSession,
  editHumanoidLandmarkOp,
  inferHumanoidLandmarks
} from './autorig.mjs';

function requireDoc(ctx) {
  const rig = ctx?.getRig?.();
  const mesh = ctx?.getMesh?.();
  const binding = ctx?.getBinding?.() ?? ctx?.binding ?? null;
  const extension = ctx?.getExtension?.() ?? ctx?.extension ?? null;
  const segments = ctx?.getSegments?.() ?? ctx?.segments ?? null;
  return {
    rig,
    mesh,
    binding,
    extension,
    segments,
    lockedBones: ctx?.lockedBones ?? [],
    protectedVertices: ctx?.protectedVertices ?? []
  };
}

function commitDoc(ctx, res) {
  if (!res.ok) return res;
  // A live host takes rig and weights in one edit, so one undo restores both.
  if (ctx?.applyDoc) {
    ctx.applyDoc(res.value);
    return res;
  }
  if (ctx?.setRig && res.value.rig) ctx.setRig(res.value.rig);
  if (ctx?.setBinding && res.value.binding) ctx.setBinding(res.value.binding);
  if (ctx?.setExtension && res.value.extension) ctx.setExtension(res.value.extension);
  if (ctx?.setSegments && res.value.segments) ctx.setSegments(res.value.segments);
  return res;
}

export const BINDING_MCP_TOOLS = Object.freeze([
  {
    name: 'sculta_rig_bind_rigid',
    description: 'Bind segmented blocky character geometry with exact rigid 1.0 weights, pivots, connectors, and collision intent (G5.01).',
    inputSchema: {
      type: 'object',
      properties: {
        segments: { type: 'array', description: 'Array of { id, boneId, startVertex, endVertex, vertexIndices?, pivot?, connector?, collision? }.' },
        strict: { type: 'boolean' },
        fallbackBoneId: { type: 'string' }
      }
    },
    handler: (ctx, args = {}) => {
      const doc = requireDoc(ctx);
      const hasExplicit = args.segments !== undefined;
      const rawSegs = hasExplicit ? args.segments : doc.segments;
      if (!Array.isArray(rawSegs) || !rawSegs.length) {
        const autoSegs = doc.mesh?.positions
          ? detectConnectedSegments(doc.mesh.positions, doc.mesh.indices).map((s, i) => ({
            id: `seg_${i}`,
            boneId: doc.rig?.bones?.[Math.min(i, (doc.rig?.bones?.length ?? 1) - 1)]?.id,
            vertexIndices: s.vertexIndices,
            collision: { type: 'box', enabled: true }
          }))
          : [];
        if (!autoSegs.length) return failResult([makeIssue('RIGID_NO_SEGMENTS', 'error', 'No segments provided or detected.')]);
        return commitDoc(ctx, bindRigidSegmentsOp(doc, { segments: autoSegs, strict: args.strict ?? false, fallbackBoneId: args.fallbackBoneId }));
      }
      const segs = hasExplicit
        ? rawSegs
        : rawSegs.map((s, i) => (s && typeof s === 'object' && !s.id ? { ...s, id: s.boneId ?? `seg_${i}` } : s));
      return commitDoc(ctx, bindRigidSegmentsOp(doc, { segments: segs, strict: args.strict, fallbackBoneId: args.fallbackBoneId }));
    }
  },
  {
    name: 'sculta_rig_set_segment_pivot',
    description: 'Set pivot and optional connector on a rigid blocky segment (G5.01).',
    inputSchema: {
      type: 'object',
      required: ['segmentId', 'pivot'],
      properties: {
        segmentId: { type: 'string' },
        pivot: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        connector: { type: 'object' }
      }
    },
    handler: (ctx, args = {}) => commitDoc(ctx, setSegmentPivotOp(requireDoc(ctx), args))
  },
  {
    name: 'sculta_rig_set_segment_collision',
    description: 'Set collision intent on a rigid blocky segment (G5.01).',
    inputSchema: {
      type: 'object',
      required: ['segmentId', 'collision'],
      properties: {
        segmentId: { type: 'string' },
        collision: { type: 'object' }
      }
    },
    handler: (ctx, args = {}) => commitDoc(ctx, setSegmentCollisionOp(requireDoc(ctx), args))
  },
  {
    name: 'sculta_rig_verify_rigid',
    description: 'Verify zero gaps, zero shearing, and exact 1.0 weights across posed angles (G5.01).',
    inputSchema: {
      type: 'object',
      properties: {
        bones: { type: 'array', items: { type: 'string' } },
        anglesDeg: { type: 'array', items: { type: 'number' } }
      }
    },
    handler: (ctx, args = {}) => {
      const doc = requireDoc(ctx);
      return verifyRigidPoseIntegrity(doc.rig, doc.mesh, doc.binding, doc.extension, args);
    }
  },
  {
    name: 'sculta_rig_autorig_humanoid',
    description: 'Infer upright humanoid landmarks with confidence scores, optional fingers/toe/clavicles, and optionally bind (G5.02).',
    inputSchema: {
      type: 'object',
      properties: {
        pose: { type: 'string', enum: ['auto', 't', 'a'] },
        asymmetric: { type: 'boolean' },
        includeFingers: { type: 'boolean' },
        includeToe: { type: 'boolean' },
        includeClavicles: { type: 'boolean' },
        bind: { type: 'boolean' },
        weightMethod: { type: 'string', enum: [...WEIGHT_METHODS] }
      }
    },
    handler: (ctx, args = {}) => {
      const doc = requireDoc(ctx);
      if (!doc.mesh?.positions) return failResult([makeIssue('HUMANOID_INVALID_MESH', 'error', 'Mesh is required.')]);
      const inferred = inferHumanoidLandmarks(doc.mesh.positions, args);
      if (!inferred.ok || !args.bind) return inferred;
      return commitDoc(ctx, bindHumanoidSession({ mesh: doc.mesh, ...inferred.value }, args));
    }
  },
  {
    name: 'sculta_rig_edit_landmark',
    description: 'Edit an inferred humanoid landmark before binding (pure, mirror/children optional) (G5.02).',
    inputSchema: {
      type: 'object',
      required: ['name', 'position'],
      properties: {
        name: { type: 'string' },
        position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        mirror: { type: 'boolean' },
        children: { type: 'boolean' }
      }
    },
    handler: (ctx, args = {}) => {
      const target = ctx?.joints ? ctx : (ctx?.getLandmarks?.() ?? ctx);
      const res = editHumanoidLandmarkOp(target, args);
      if (res.ok && ctx?.setLandmarks) ctx.setLandmarks(res.value);
      return res;
    }
  },
  {
    name: 'sculta_rig_autorig_creature',
    description: 'Auto-rig nonhuman creatures (quadruped, spider, humanoidMonster, sixArmedMonster, wingedTailed, tentacle) with branch detection and verification (G5.03).',
    inputSchema: {
      type: 'object',
      properties: {
        template: { type: 'string', enum: ['auto', ...CREATURE_TEMPLATES] },
        tailSegments: { type: 'integer', minimum: 0, maximum: 10 },
        tentacleSegments: { type: 'integer', minimum: 2, maximum: 24 },
        includeJaw: { type: 'boolean' }
      }
    },
    handler: (ctx, args = {}) => {
      const doc = requireDoc(ctx);
      return commitDoc(ctx, autoRigCreature(doc.mesh, args));
    }
  },
  {
    name: 'sculta_rig_override_branch',
    description: 'Manually override an inferred creature branch hint/side/contact point (G5.03).',
    inputSchema: {
      type: 'object',
      required: ['branchId'],
      properties: {
        branchId: { type: 'string' },
        typeHint: { type: 'string' },
        side: { type: 'string', enum: ['L', 'R', 'C'] },
        contactPoint: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
      }
    },
    handler: (ctx, args = {}) => overrideCreatureBranchOp(ctx, args)
  },
  {
    name: 'sculta_rig_auto_weights',
    description: 'Compute automatic skin weights using idw, geodesic, or per-shell voxel diffusion with simultaneous all-slot normalization (G5.06).',
    inputSchema: {
      type: 'object',
      properties: {
        method: { type: 'string', enum: [...WEIGHT_METHODS] },
        influencesPerVertex: { type: 'integer', minimum: 1, maximum: 32 },
        sideGate: { type: 'boolean' },
        voxelRes: { type: 'integer', minimum: 8, maximum: 64 }
      }
    },
    handler: (ctx, args = {}) => commitDoc(ctx, computeAutoWeightsOp(requireDoc(ctx), args))
  },
  {
    name: 'sculta_rig_benchmark_weights',
    description: 'Benchmark idw, geodesic, and voxel skin weighting methods on the active mesh and rig (G5.06).',
    inputSchema: {
      type: 'object',
      properties: {
        influencesPerVertex: { type: 'integer', minimum: 1, maximum: 32 },
        sideGate: { type: 'boolean' }
      }
    },
    handler: (ctx, args = {}) => {
      const doc = requireDoc(ctx);
      return benchmarkWeightMethods(doc.mesh, doc.rig, { ...args, referenceBinding: doc.binding, extension: doc.extension });
    }
  },
  {
    name: 'sculta_weight_paint',
    description: 'Paint skin weights with add/subtract/replace, falloff curve, bone locks, and backface culling (G5.07).',
    inputSchema: {
      type: 'object',
      required: ['boneId', 'center', 'radius', 'strength'],
      properties: {
        boneId: { type: 'string' },
        center: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        radius: { type: 'number' },
        strength: { type: 'number', minimum: 0, maximum: 1 },
        mode: { type: 'string', enum: ['add', 'subtract', 'replace'] },
        falloff: { type: 'string', enum: [...FALLOFF_CURVES] },
        frontFacesOnly: { type: 'boolean' },
        viewDir: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
      }
    },
    handler: (ctx, args = {}) => commitDoc(ctx, paintWeightsOp(requireDoc(ctx), args))
  },
  {
    name: 'sculta_weight_smooth',
    description: 'Smooth skin weights across mesh topology while honoring locked bones and protected vertices (G5.07).',
    inputSchema: {
      type: 'object',
      properties: {
        iterations: { type: 'integer', minimum: 0, maximum: 50 },
        factor: { type: 'number', minimum: 0, maximum: 1 }
      }
    },
    handler: (ctx, args = {}) => commitDoc(ctx, smoothWeightsOp(requireDoc(ctx), args))
  },
  {
    name: 'sculta_weight_mirror',
    description: 'Mirror skin weights spatially left/right across matching bone pairs (G5.07).',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', enum: ['left', 'right'] },
        tolerance: { type: 'number' },
        midlineX: { type: 'number' }
      }
    },
    handler: (ctx, args = {}) => commitDoc(ctx, mirrorWeightsOp(requireDoc(ctx), args))
  },
  {
    name: 'sculta_weight_normalize',
    description: 'Normalize all skin weight slots simultaneously while preserving locked bones (G5.07).',
    inputSchema: {
      type: 'object',
      properties: {
        lockedBones: { type: 'array', items: { type: 'string' } }
      }
    },
    handler: (ctx, args = {}) => commitDoc(ctx, normalizeWeightsOp(requireDoc(ctx), args))
  },
  {
    name: 'sculta_weight_lock_bone',
    description: 'Lock or unlock a bone against weight painting and smoothing changes (G5.07).',
    inputSchema: {
      type: 'object',
      required: ['boneId', 'locked'],
      properties: {
        boneId: { type: 'string' },
        locked: { type: 'boolean' }
      }
    },
    handler: (ctx, args = {}) => {
      const res = setBoneLockOp(requireDoc(ctx), args);
      if (res.ok && ctx?.setLockedBones) ctx.setLockedBones(res.value.lockedBones);
      return res;
    }
  },
  {
    name: 'sculta_weight_transfer',
    description: 'Transfer skin weights from a source mesh/binding onto the current mesh topology (G5.07).',
    inputSchema: {
      type: 'object',
      required: ['sourceMesh', 'sourceBinding'],
      properties: {
        sourceMesh: { type: 'object' },
        sourceBinding: { type: 'object' },
        method: { type: 'string', enum: ['nearestFace', 'nearestVertex'] }
      }
    },
    handler: (ctx, args = {}) => commitDoc(ctx, transferWeightsOp(requireDoc(ctx), args))
  },
  {
    name: 'sculta_weight_inspect',
    description: 'Inspect weights for a specific vertex or bone, plus optional heatmap data (G5.07).',
    inputSchema: {
      type: 'object',
      properties: {
        vertexIndex: { type: 'integer', minimum: 0 },
        boneId: { type: 'string' },
        includeHeatmap: { type: 'boolean' },
        palette: { type: 'string', enum: ['thermal', 'viridis'] }
      }
    },
    handler: (ctx, args = {}) => {
      const doc = requireDoc(ctx);
      if (Number.isInteger(args.vertexIndex)) {
        return okResult(inspectVertexWeights(doc, args.vertexIndex));
      }
      if (args.boneId) {
        const stats = inspectBoneWeights(doc, args.boneId);
        if (args.includeHeatmap) {
          const hm = computeInfluenceHeatmap(doc, args.boneId, { palette: args.palette });
          if (!hm.ok) return hm;
          return okResult({ stats, heatmap: hm.value });
        }
        return okResult(stats);
      }
      return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'Provide either vertexIndex or boneId.')]);
    }
  }
]);

const validation = validateMcpToolDefs(BINDING_MCP_TOOLS);
if (!validation.ok) {
  throw new Error(`Invalid BINDING_MCP_TOOLS: ${validation.issues.map((i) => i.message).join('; ')}`);
}

// Mounts mobile-friendly touch UI controls under host.root using unique gap5-rig-binding-* IDs.
export function registerBindingPanel(host) {
  assertPanelHost(host);
  const { root } = host;
  if (!root || typeof root.appendChild !== 'function' || typeof document === 'undefined') {
    return { id: 'gap5-rig-binding', tools: BINDING_MCP_TOOLS, mounted: false, dispose() {} };
  }

  const section = document.createElement('section');
  section.id = 'gap5-rig-binding-panel';
  section.className = 'gap5-rig-section';
  section.setAttribute('aria-label', 'Binding and Weighting');

  const heading = document.createElement('h3');
  heading.textContent = 'Binding & Weights';
  section.appendChild(heading);

  const status = document.createElement('div');
  status.id = 'gap5-rig-binding-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = 'Ready';
  section.appendChild(status);

  const makeBtn = (id, label, onClick) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id;
    btn.textContent = label;
    btn.style.minHeight = '44px';
    btn.style.minWidth = '44px';
    btn.onclick = () => {
      try {
        const res = onClick();
        if (res && typeof res.ok === 'boolean') {
          status.textContent = res.ok
            ? `${label}: OK`
            : `${label}: ${res.issues.map((i) => i.message).join(' ')}`;
        }
      } catch (err) {
        status.textContent = `${label}: ${err.message}`;
      }
    };
    return btn;
  };

  const weightSelect = document.createElement('select');
  weightSelect.id = 'gap5-rig-binding-method';
  weightSelect.setAttribute('aria-label', 'Skin weighting method');
  weightSelect.style.minHeight = '44px';
  weightSelect.style.minWidth = '44px';
  for (const m of WEIGHT_METHODS) {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    weightSelect.appendChild(opt);
  }
  weightSelect.value = 'geodesic';
  section.appendChild(weightSelect);

  const creatureSelect = document.createElement('select');
  creatureSelect.id = 'gap5-rig-binding-creature';
  creatureSelect.setAttribute('aria-label', 'Creature template');
  creatureSelect.style.minHeight = '44px';
  creatureSelect.style.minWidth = '44px';
  for (const t of ['auto', ...CREATURE_TEMPLATES]) {
    const opt = document.createElement('option');
    opt.value = t;
    opt.textContent = t;
    creatureSelect.appendChild(opt);
  }
  section.appendChild(creatureSelect);

  const actions = document.createElement('div');
  actions.id = 'gap5-rig-binding-actions';
  actions.style.display = 'flex';
  actions.style.flexWrap = 'wrap';
  actions.style.gap = '6px';

  actions.appendChild(makeBtn('gap5-rig-binding-auto-human', 'Auto-Rig Human', () => {
    const tool = BINDING_MCP_TOOLS.find((t) => t.name === 'sculta_rig_autorig_humanoid');
    return tool.handler(host, { pose: 'auto', bind: true, weightMethod: weightSelect.value });
  }));
  actions.appendChild(makeBtn('gap5-rig-binding-auto-creature', 'Auto-Rig Creature', () => {
    const tool = BINDING_MCP_TOOLS.find((t) => t.name === 'sculta_rig_autorig_creature');
    return tool.handler(host, { template: creatureSelect.value });
  }));
  actions.appendChild(makeBtn('gap5-rig-binding-auto-weights', 'Auto Weights', () => {
    const tool = BINDING_MCP_TOOLS.find((t) => t.name === 'sculta_rig_auto_weights');
    return tool.handler(host, { method: weightSelect.value });
  }));
  actions.appendChild(makeBtn('gap5-rig-binding-smooth', 'Smooth Weights', () => {
    const tool = BINDING_MCP_TOOLS.find((t) => t.name === 'sculta_weight_smooth');
    return tool.handler(host, { iterations: 2, factor: 0.5 });
  }));
  actions.appendChild(makeBtn('gap5-rig-binding-mirror', 'Mirror L→R', () => {
    const tool = BINDING_MCP_TOOLS.find((t) => t.name === 'sculta_weight_mirror');
    return tool.handler(host, { from: 'left' });
  }));
  actions.appendChild(makeBtn('gap5-rig-binding-normalize', 'Normalize', () => {
    const tool = BINDING_MCP_TOOLS.find((t) => t.name === 'sculta_weight_normalize');
    return tool.handler(host, {});
  }));

  section.appendChild(actions);
  root.appendChild(section);

  return {
    id: 'gap5-rig-binding',
    tools: BINDING_MCP_TOOLS,
    mounted: true,
    element: section,
    dispose() {
      section.remove();
    }
  };
}
