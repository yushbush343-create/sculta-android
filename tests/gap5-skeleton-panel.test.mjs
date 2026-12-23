import test from 'node:test';
import assert from 'node:assert/strict';
import { SKELETON_MCP_TOOLS, registerSkeletonPanel } from '../app/src/main/assets/js/rig-skeleton-panel.mjs';
import { validateMcpToolDefs, createRigExtension } from '../app/src/main/assets/js/rig-contract.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

function makeFakeElement(tag) {
  return {
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    type: '',
    value: '',
    min: '',
    max: '',
    step: '',
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    listeners: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k]; },
    append(...nodes) { this.children.push(...nodes); },
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    },
    querySelector(sel) {
      if (sel.startsWith('#')) {
        const id = sel.slice(1);
        const walk = (n) => {
          if (n.id === id) return n;
          for (const c of n.children || []) {
            const hit = walk(c);
            if (hit) return hit;
          }
          return null;
        };
        return walk(this);
      }
      return null;
    }
  };
}

test('SKELETON_MCP_TOOLS passes validateMcpToolDefs and executes handlers purely', () => {
  const check = validateMcpToolDefs(SKELETON_MCP_TOOLS);
  assert.equal(check.ok, true, check.issues.map((i) => i.message).join('; '));
  assert.ok(SKELETON_MCP_TOOLS.length >= 8);

  const byName = new Map(SKELETON_MCP_TOOLS.map((t) => [t.name, t]));
  const { organicHumanoidA, multiRootCandidate } = getGap5Fixtures();
  let currentRig = organicHumanoidA.rig;
  let currentExt = createRigExtension();
  let currentTracks = [];
  const ctx = {
    getRig: () => ({ rig: currentRig, extension: currentExt, tracks: currentTracks }),
    setRig: (next) => {
      currentRig = next.rig;
      currentExt = next.extension ?? currentExt;
      currentTracks = next.tracks ?? currentTracks;
    },
    getMesh: () => organicHumanoidA.mesh
  };

  // Add bone
  const addRes = byName.get('sculta_skeleton_create_bone').handler(ctx, {
    id: 'cape_root',
    name: 'Cape Root',
    parentId: 'chest',
    position: [0, 0.05, -0.15]
  });
  assert.equal(addRes.ok, true);
  assert.ok(currentRig.bones.some((b) => b.id === 'cape_root'));

  // Rename bone (ID remains stable)
  const renRes = byName.get('sculta_skeleton_rename_bone').handler(ctx, {
    boneId: 'cape_root',
    name: 'Cloak Anchor'
  });
  assert.equal(renRes.ok, true);
  assert.equal(currentRig.bones.find((b) => b.id === 'cape_root').name, 'Cloak Anchor');

  // Add mirrored appendage
  const appRes = byName.get('sculta_skeleton_add_appendage').handler(ctx, {
    kind: 'wing',
    idPrefix: 'wing',
    parentId: 'chest',
    side: 'L',
    mirror: true,
    segments: 3,
    length: 1.2,
    addConstraints: true
  });
  assert.equal(appRes.ok, true);
  assert.ok(currentRig.bones.some((b) => b.id === 'wing_1.R'));

  // Solve IK
  const ikRes = byName.get('sculta_skeleton_solve_ik').handler(ctx, {
    chainBoneIds: ['shoulder.L', 'elbow.L', 'hand.L'],
    target: [0.55, 1.35, 0.25],
    solver: 'two-bone'
  });
  assert.equal(ikRes.ok, true);
  assert.equal(ikRes.value.reached, true);

  // Evaluate constraints
  const cRes = byName.get('sculta_skeleton_evaluate_constraints').handler(ctx, {});
  assert.equal(cRes.ok, true);

  // Resolve multi-root
  const mrRes = byName.get('sculta_skeleton_resolve_multi_root').handler(ctx, {
    rawBones: multiRootCandidate.rawBones,
    strategy: 'wrap-root',
    rootId: 'scene_root'
  });
  assert.equal(mrRes.ok, true);
  assert.equal(mrRes.value.rootId, 'scene_root');

  // Delete bone
  const delRes = byName.get('sculta_skeleton_delete_bone').handler(ctx, {
    boneId: 'cape_root',
    mode: 'reparent-children'
  });
  assert.equal(delRes.ok, true);
  assert.equal(currentRig.bones.some((b) => b.id === 'cape_root'), false);
});

test('registerSkeletonPanel guards host contract and builds unique gap5-rig-skeleton IDs', () => {
  assert.throws(() => registerSkeletonPanel({}), /getRig/);

  const root = makeFakeElement('div');
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: makeFakeElement };
  try {
    const { organicHumanoidA } = getGap5Fixtures();
    let stored = { rig: organicHumanoidA.rig, extension: createRigExtension(), tracks: [] };
    const handle = registerSkeletonPanel({
      root,
      viewport: null,
      getRig: () => stored,
      setRig: (next) => { stored = next; },
      getMesh: () => organicHumanoidA.mesh
    });
    assert.ok(root.children.length === 1);
    const panel = root.children[0];
    assert.equal(panel.id, 'gap5-rig-skeleton-panel');
    assert.ok(panel.querySelector('#gap5-rig-skeleton-add-bone'));
    assert.ok(panel.querySelector('#gap5-rig-skeleton-add-appendage'));
    assert.ok(panel.querySelector('#gap5-rig-skeleton-bake-constraints'));
    assert.ok(panel.querySelector('#gap5-rig-skeleton-status'));

    // Collect all IDs and verify uniqueness
    const ids = new Set();
    const walk = (n) => {
      if (n.id) {
        assert.equal(ids.has(n.id), false, `duplicate id ${n.id}`);
        ids.add(n.id);
      }
      for (const c of n.children || []) walk(c);
    };
    walk(panel);

    assert.equal(typeof handle.refresh, 'function');
    assert.equal(typeof handle.dispose, 'function');
    handle.refresh();

    // Verify all interactive controls meet >=44px mobile touch-target floor
    const checkTargets = (n) => {
      if (['BUTTON', 'INPUT', 'SELECT'].includes(n.tagName)) {
        const minH = Number.parseFloat(String(n.style?.minHeight || '0'));
        assert.ok(minH >= 44, `control ${n.id || n.tagName} minHeight ${minH} < 44px`);
      }
      for (const c of n.children || []) checkTargets(c);
    };
    checkTargets(panel);

    // Trigger Add Bone -> Add Appendage -> Evaluate -> Bake -> Solve Order clicks
    panel.querySelector('#gap5-rig-skeleton-bone-id').value = 'panel_bone';
    panel.querySelector('#gap5-rig-skeleton-parent-id').value = 'chest';
    const beforeLen = stored.rig.bones.length;
    panel.querySelector('#gap5-rig-skeleton-add-bone').listeners.click[0]();
    assert.equal(stored.rig.bones.length, beforeLen + 1);

    panel.querySelector('#gap5-rig-skeleton-bone-id').value = 'panel_tail';
    panel.querySelector('#gap5-rig-skeleton-appendage-kind').value = 'tail';
    panel.querySelector('#gap5-rig-skeleton-appendage-segments').value = '3';
    panel.querySelector('#gap5-rig-skeleton-add-appendage').listeners.click[0]();
    assert.equal(stored.rig.bones.length, beforeLen + 4);

    panel.querySelector('#gap5-rig-skeleton-eval-constraints').listeners.click[0]();
    assert.match(panel.querySelector('#gap5-rig-skeleton-status').textContent, /Evaluated/);

    panel.querySelector('#gap5-rig-skeleton-bake-constraints').listeners.click[0]();
    assert.match(panel.querySelector('#gap5-rig-skeleton-status').textContent, /Baked/);

    panel.querySelector('#gap5-rig-skeleton-solve-order').listeners.click[0]();
    assert.match(panel.querySelector('#gap5-rig-skeleton-status').textContent, /Order:/);

    handle.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});
