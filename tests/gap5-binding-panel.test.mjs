import test from 'node:test';
import assert from 'node:assert/strict';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';
import { validateMcpToolDefs, validateSkinBinding } from '../app/src/main/assets/js/rig-contract.mjs';
import { BINDING_MCP_TOOLS, registerBindingPanel } from '../app/src/main/assets/js/rig-binding-panel.mjs';

function makeHost(fixture) {
  let state = {
    rig: fixture.rig,
    mesh: fixture.mesh,
    binding: fixture.binding,
    extension: fixture.extension,
    segments: fixture.segments
  };
  return {
    root: null,
    viewport: null,
    getRig: () => state.rig,
    setRig: (r) => { state.rig = r; },
    getMesh: () => state.mesh,
    getBinding: () => state.binding,
    setBinding: (b) => { state.binding = b; },
    getExtension: () => state.extension,
    setExtension: (e) => { state.extension = e; },
    getSegments: () => state.segments,
    setSegments: (s) => { state.segments = s; },
    getState: () => state
  };
}

test('rig-binding-panel: BINDING_MCP_TOOLS passes validateMcpToolDefs with unique sculta_* names', () => {
  const res = validateMcpToolDefs(BINDING_MCP_TOOLS);
  assert.equal(res.ok, true, res.issues.map((i) => i.message).join('; '));
  assert.ok(BINDING_MCP_TOOLS.length >= 15);
});

test('rig-binding-panel: registerBindingPanel enforces assertPanelHost guard', () => {
  assert.throws(() => registerBindingPanel(null), TypeError);
  assert.throws(() => registerBindingPanel({}), TypeError);
  const host = makeHost(getGap5Fixtures().blockyHumanoid);
  const handle = registerBindingPanel(host);
  assert.equal(handle.id, 'gap5-rig-binding');
  assert.equal(handle.mounted, false);
  handle.dispose();
});

test('rig-binding-panel: MCP handlers execute end-to-end across G5.01, G5.02, G5.03, G5.06, G5.07', () => {
  const byName = new Map(BINDING_MCP_TOOLS.map((t) => [t.name, t]));
  const fixtures = getGap5Fixtures();

  // G5.01 rigid bind + verify
  const hBlocky = makeHost(fixtures.blockyHumanoid);
  const rRigid = byName.get('sculta_rig_bind_rigid').handler(hBlocky, {});
  assert.equal(rRigid.ok, true, rRigid.issues.map((i) => i.message).join('; '));
  const rVerify = byName.get('sculta_rig_verify_rigid').handler(hBlocky, { anglesDeg: [0, 90] });
  assert.equal(rVerify.ok, true);

  // Explicit malformed segments must still be rejected
  const rBadSeg = byName.get('sculta_rig_bind_rigid').handler(hBlocky, { segments: [{ boneId: 'torso', startVertex: 0, endVertex: 8 }] });
  assert.equal(rBadSeg.ok, false);

  // G5.02 humanoid autorig + landmark edit + bind
  const hHuman = makeHost(fixtures.organicHumanoidA);
  let savedLandmarks = null;
  hHuman.getLandmarks = () => savedLandmarks;
  hHuman.setLandmarks = (lm) => { savedLandmarks = lm; };
  const rPreview = byName.get('sculta_rig_autorig_humanoid').handler(hHuman, { pose: 'auto', bind: false });
  assert.equal(rPreview.ok, true);
  savedLandmarks = rPreview.value;
  const rEditLm = byName.get('sculta_rig_edit_landmark').handler(hHuman, {
    name: 'elbow.L',
    position: [0.49, 1.45, 0],
    mirror: true
  });
  assert.equal(rEditLm.ok, true);
  assert.equal(savedLandmarks.confidence['elbow.L'], 1);

  const rHum = byName.get('sculta_rig_autorig_humanoid').handler(hHuman, { pose: 'auto', bind: true, weightMethod: 'geodesic' });
  assert.equal(rHum.ok, true);
  assert.equal(validateSkinBinding(hHuman.getBinding(), hHuman.getRig()).ok, true);

  // G5.03 creature autorig
  const hQuad = makeHost(fixtures.quadruped);
  const rCrea = byName.get('sculta_rig_autorig_creature').handler(hQuad, { template: 'quadruped' });
  assert.equal(rCrea.ok, true);

  // G5.06 auto weights + benchmark
  const rAutoW = byName.get('sculta_rig_auto_weights').handler(hHuman, { method: 'voxel', voxelRes: 20 });
  assert.equal(rAutoW.ok, true);
  const rBench = byName.get('sculta_rig_benchmark_weights').handler(hHuman, {});
  assert.equal(rBench.ok, true);

  // G5.07 paint + lock + smooth + mirror + normalize + inspect + heatmap
  let lockedBones = [];
  hHuman.setLockedBones = (lb) => { lockedBones = lb; };
  Object.defineProperty(hHuman, 'lockedBones', { get: () => lockedBones });

  const rPaint = byName.get('sculta_weight_paint').handler(hHuman, {
    boneId: 'elbow.L', center: [0.47, 1.44, 0], radius: 0.25, strength: 0.5, mode: 'add', falloff: 'smoothstep'
  });
  assert.equal(rPaint.ok, true);
  const rLock = byName.get('sculta_weight_lock_bone').handler(hHuman, { boneId: 'elbow.L', locked: true });
  assert.equal(rLock.ok, true);
  assert.deepEqual(lockedBones, ['elbow.L']);
  const rUnlock = byName.get('sculta_weight_lock_bone').handler(hHuman, { boneId: 'elbow.L', locked: false });
  assert.equal(rUnlock.ok, true);
  assert.deepEqual(lockedBones, []);

  assert.equal(byName.get('sculta_weight_smooth').handler(hHuman, { iterations: 1, factor: 0.5 }).ok, true);
  assert.equal(byName.get('sculta_weight_mirror').handler(hHuman, { from: 'left' }).ok, true);
  assert.equal(byName.get('sculta_weight_normalize').handler(hHuman, {}).ok, true);

  const rInspect = byName.get('sculta_weight_inspect').handler(hHuman, { boneId: 'elbow.L', includeHeatmap: true, palette: 'viridis' });
  assert.equal(rInspect.ok, true);
  assert.ok(rInspect.value.heatmap.colors.length === hHuman.getBinding().vertexCount * 3);
});

test('rig-binding-panel: mounts unique gap5-rig-binding-* IDs with >=44px touch targets and disposes cleanly', () => {
  const prevDoc = globalThis.document;
  const created = [];
  const makeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      type: '',
      value: '',
      textContent: '',
      style: {},
      attrs: {},
      children: [],
      removed: false,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      appendChild(c) { this.children.push(c); return c; },
      remove() { this.removed = true; }
    };
    created.push(el);
    return el;
  };
  globalThis.document = { createElement: makeEl };
  try {
    const root = makeEl('div');
    const host = makeHost(getGap5Fixtures().organicHumanoidA);
    host.root = root;
    const handle = registerBindingPanel(host);
    assert.equal(handle.mounted, true);
    assert.equal(root.children.length, 1);

    const ids = created.filter((e) => e.id).map((e) => e.id);
    assert.ok(ids.length >= 10);
    assert.equal(new Set(ids).size, ids.length, 'DOM IDs must be unique');
    for (const id of ids) {
      assert.ok(id.startsWith('gap5-rig-binding-'), `unexpected ID prefix: ${id}`);
    }

    const controls = created.filter((e) => e.tagName === 'BUTTON' || e.tagName === 'SELECT');
    assert.ok(controls.length >= 8);
    for (const ctrl of controls) {
      assert.ok(parseInt(ctrl.style.minHeight, 10) >= 44, `${ctrl.id} minHeight=${ctrl.style.minHeight}`);
      assert.ok(parseInt(ctrl.style.minWidth, 10) >= 44, `${ctrl.id} minWidth=${ctrl.style.minWidth}`);
    }

    handle.dispose();
    assert.equal(handle.element.removed, true);
  } finally {
    globalThis.document = prevDoc;
  }
});
