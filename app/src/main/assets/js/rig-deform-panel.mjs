// Gap 5 (deform slice): Dedicated Rig Validation, Retarget, Deformation, Roblox Optimize & Face Panel + MCP hooks.
// Exports DEFORM_MCP_TOOLS (validated with validateMcpToolDefs) and registerDeformPanel(host) (guarded with assertPanelHost).
// Uses unique DOM IDs prefixed with `gap5-rig-deform-` and >=44px mobile touch targets.

import { assertPanelHost, validateMcpToolDefs } from './rig-contract.mjs';
import { validateRigDocument, applyRepair, applyAllSafeRepairs } from './rig-validate.mjs';
import { buildRetargetMap, retargetClip, previewRetarget } from './retarget.mjs';
import { compareSkinningAtAngles, addHalfAngleFollower } from './deform-correctives.mjs';
import { auditRobloxCompatibility, optimizeForRoblox, previewRobloxOptimization } from './roblox-optimize.mjs';
import { createFaceRigConfig, evaluateFaceRigPose } from './face-rig.mjs';

function makeDocFromCtx(ctx) {
  const rig = typeof ctx?.getRig === 'function' ? ctx.getRig() : ctx?.rig;
  const mesh = typeof ctx?.getMesh === 'function' ? ctx.getMesh() : ctx?.mesh;
  return {
    rig,
    mesh: mesh ?? null,
    binding: ctx?.getBinding?.() ?? ctx?.binding ?? null,
    extension: ctx?.getExtension?.() ?? ctx?.extension ?? null,
    tracks: ctx?.getTracks?.() ?? ctx?.tracks ?? []
  };
}

export const DEFORM_MCP_TOOLS = Object.freeze([
  {
    name: 'sculta_rig_validate',
    description: 'Validate a rig document for hierarchy, transforms, inverse binds, skin weights, tracks, constraints, deformation, and target-format compatibility.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['generic', 'glb', 'roblox', 'r15', 'fbx', 'binaryfbx'] }
      }
    },
    handler(ctx, args = {}) {
      return validateRigDocument(makeDocFromCtx(ctx), { target: args.target ?? 'generic' });
    }
  },
  {
    name: 'sculta_rig_repair',
    description: 'Apply a pure reversible rig repair (or all safe repairs) and update the rig document.',
    inputSchema: {
      type: 'object',
      properties: {
        repairId: { type: 'string' },
        target: { type: 'string' }
      }
    },
    handler(ctx, args = {}) {
      const doc = makeDocFromCtx(ctx);
      const res = args.repairId
        ? applyRepair(doc, args.repairId, { target: args.target })
        : applyAllSafeRepairs(doc, { target: args.target });
      if (res.ok && typeof ctx?.setRig === 'function') {
        const nextDoc = args.repairId ? res.value : res.value.doc;
        ctx.setRig(nextDoc.rig, nextDoc);
      }
      return res;
    }
  },
  {
    name: 'sculta_rig_retarget',
    description: 'Build a retarget map and preview/bake an animation clip onto the target rig without mutating the source clip.',
    inputSchema: {
      type: 'object',
      properties: {
        rootPolicy: { type: 'string', enum: ['scaled', 'inPlace', 'preserveSource', 'none'] },
        sampleRate: { type: 'number' },
        previewOnly: { type: 'boolean' }
      }
    },
    handler(ctx, args = {}) {
      const sourceRig = ctx?.sourceRig ?? ctx?.getSourceRig?.();
      const targetRig = ctx?.targetRig ?? ctx?.getRig?.();
      const sourceTracks = ctx?.sourceTracks ?? ctx?.getSourceTracks?.() ?? [];
      const mapRes = buildRetargetMap(sourceRig, targetRig, { overrides: args.overrides });
      if (!mapRes.ok) return mapRes;
      if (args.previewOnly) {
        return previewRetarget(sourceRig, targetRig, sourceTracks, mapRes.value, args);
      }
      return retargetClip(sourceRig, targetRig, sourceTracks, mapRes.value, args);
    }
  },
  {
    name: 'sculta_rig_compare_skinning',
    description: 'Compare LBS, DQS, and hybrid skinning across bend/twist angles for volume, strain, thickness, collapse, and inversions.',
    inputSchema: {
      type: 'object',
      properties: {
        boneId: { type: 'string' },
        axis: { type: 'array', items: { type: 'number' } },
        anglesDeg: { type: 'array', items: { type: 'number' } },
        dqsBlend: { type: 'number' }
      },
      required: ['boneId']
    },
    handler(ctx, args = {}) {
      return compareSkinningAtAngles(
        makeDocFromCtx(ctx),
        args.boneId,
        args.axis ?? [1, 0, 0],
        args.anglesDeg ?? [60, 90, 120, 130, 150],
        { dqsBlend: args.dqsBlend }
      );
    }
  },
  {
    name: 'sculta_rig_add_follower',
    description: 'Add a pure half-angle corrective follower bone under a joint for portable skeletal export baking.',
    inputSchema: {
      type: 'object',
      properties: {
        boneId: { type: 'string' },
        ratio: { type: 'number' },
        bulgeScale: { type: 'number' }
      },
      required: ['boneId']
    },
    handler(ctx, args = {}) {
      const res = addHalfAngleFollower(makeDocFromCtx(ctx), args.boneId, args);
      if (res.ok && typeof ctx?.setRig === 'function') {
        ctx.setRig(res.value.rig, res.value);
      }
      return res;
    }
  },
  {
    name: 'sculta_rig_roblox_audit',
    description: 'Audit rig, skin weights, triangles, names, and authoring methods against official Roblox Creator Hub limits.',
    inputSchema: {
      type: 'object',
      properties: {
        isLayeredAccessory: { type: 'boolean' }
      }
    },
    handler(ctx, args = {}) {
      return auditRobloxCompatibility(makeDocFromCtx(ctx), args);
    }
  },
  {
    name: 'sculta_rig_roblox_optimize',
    description: 'Preview or run pure Roblox optimization (prune unused bones, clear root weights, combine all slots to top 4, pose error guard).',
    inputSchema: {
      type: 'object',
      properties: {
        previewOnly: { type: 'boolean' },
        maxAllowedPoseError: { type: 'number' }
      }
    },
    handler(ctx, args = {}) {
      const doc = makeDocFromCtx(ctx);
      if (args.previewOnly) return previewRobloxOptimization(doc, args);
      const res = optimizeForRoblox(doc, args);
      if (res.ok && typeof ctx?.setRig === 'function') {
        ctx.setRig(res.value.doc.rig, res.value.doc);
      }
      return res;
    }
  },
  {
    name: 'sculta_rig_face_pose',
    description: 'Evaluate blended facial expressions and clamped bone controls (jaw, eyes, lids, brows, lips, FACS aliases).',
    inputSchema: {
      type: 'object',
      properties: {
        expressions: { type: 'object' },
        controls: { type: 'object' }
      }
    },
    handler(ctx, args = {}) {
      const doc = makeDocFromCtx(ctx);
      const cfgRes = createFaceRigConfig(doc.rig, doc.extension?.faceRig ?? {});
      if (!cfgRes.ok) return cfgRes;
      return evaluateFaceRigPose(doc.rig, cfgRes.value, args);
    }
  }
]);

const _check = validateMcpToolDefs(DEFORM_MCP_TOOLS);
if (!_check.ok) {
  throw new Error(`Invalid DEFORM_MCP_TOOLS: ${_check.issues.map((i) => i.message).join('; ')}`);
}

/**
 * Register the Gap 5 Rig Deform/Validate/Retarget/Optimize/Face panel inside a validated host.
 */
export function registerDeformPanel(host) {
  assertPanelHost(host);

  const root = host.root;
  const isDom = Boolean(root && typeof root.ownerDocument?.createElement === 'function');
  let container = null;
  let statusEl = null;

  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  if (isDom) {
    const doc = root.ownerDocument;
    container = doc.createElement('section');
    container.id = 'gap5-rig-deform-panel';
    container.setAttribute('aria-label', 'Rig Validation, Deformation and Export');
    container.style.display = 'grid';
    container.style.gap = '8px';

    const title = doc.createElement('h3');
    title.id = 'gap5-rig-deform-title';
    title.textContent = 'Deform & Validate';
    container.appendChild(title);

    statusEl = doc.createElement('div');
    statusEl.id = 'gap5-rig-deform-status';
    statusEl.setAttribute('role', 'status');
    statusEl.style.fontSize = '12px';
    container.appendChild(statusEl);

    const actions = [
      ['gap5-rig-deform-validate-btn', 'Validate Rig', () => {
        const res = validateRigDocument(makeDocFromCtx(host), { target: 'roblox' });
        setStatus(`Valid: ${res.value.valid} · Errors: ${res.value.errorCount} · Warnings: ${res.value.warningCount}`);
      }],
      ['gap5-rig-deform-repair-btn', 'Repair All Safe', () => {
        const res = applyAllSafeRepairs(makeDocFromCtx(host), { target: 'roblox' });
        if (res.ok) {
          host.setRig(res.value.doc.rig, res.value.doc);
          setStatus(`Applied ${res.value.applied.length} repair(s). Remaining: ${res.value.remaining.length}.`);
        }
      }],
      ['gap5-rig-deform-roblox-btn', 'Audit Roblox', () => {
        const res = auditRobloxCompatibility(makeDocFromCtx(host));
        setStatus(`Roblox audit: ${res.ok ? 'OK' : 'issues'} · Bones: ${res.value?.boneCount ?? 0} · Prunable: ${res.value?.prunableBones?.length ?? 0}`);
      }],
      ['gap5-rig-deform-optimize-btn', 'Optimize for Roblox', () => {
        const res = optimizeForRoblox(makeDocFromCtx(host));
        if (res.ok) {
          host.setRig(res.value.doc.rig, res.value.doc);
          setStatus(`Optimized: ${res.value.beforeBoneCount} → ${res.value.afterBoneCount} bones.`);
        } else {
          setStatus(res.issues.map((i) => i.message).join(' '));
        }
      }]
    ];

    for (const [id, label, onClick] of actions) {
      const btn = doc.createElement('button');
      btn.id = id;
      btn.type = 'button';
      btn.textContent = label;
      btn.style.minHeight = '44px';
      btn.style.padding = '8px 12px';
      btn.addEventListener('click', () => {
        try { onClick(); } catch (error) { setStatus(error.message); }
      });
      container.appendChild(btn);
    }

    root.appendChild(container);
  }

  return {
    id: 'gap5-rig-deform-panel',
    tools: DEFORM_MCP_TOOLS,
    refresh() {
      const res = validateRigDocument(makeDocFromCtx(host));
      setStatus(`Bones: ${res.value?.stats?.boneCount ?? 0} · Errors: ${res.value?.errorCount ?? 0}`);
      return res;
    },
    dispose() {
      container?.remove?.();
      container = null;
      statusEl = null;
    }
  };
}
