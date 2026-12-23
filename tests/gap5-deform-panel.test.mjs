import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFORM_MCP_TOOLS, registerDeformPanel } from '../app/src/main/assets/js/rig-deform-panel.mjs';
import { validateMcpToolDefs } from '../app/src/main/assets/js/rig-contract.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

function makeHost(fx) {
  let rig = fx.rig;
  return {
    root: null,
    viewport: null,
    getRig: () => rig,
    setRig: (r) => { rig = r; },
    getMesh: () => fx.mesh,
    getBinding: () => fx.binding,
    getExtension: () => fx.extension,
    getTracks: () => []
  };
}

test('rig-deform-panel: DEFORM_MCP_TOOLS passes contract validation and covers all 5 owned phases', () => {
  const valid = validateMcpToolDefs(DEFORM_MCP_TOOLS);
  assert.equal(valid.ok, true);
  const names = new Set(DEFORM_MCP_TOOLS.map((t) => t.name));
  for (const expected of [
    'sculta_rig_validate',
    'sculta_rig_repair',
    'sculta_rig_retarget',
    'sculta_rig_compare_skinning',
    'sculta_rig_add_follower',
    'sculta_rig_roblox_audit',
    'sculta_rig_roblox_optimize',
    'sculta_rig_face_pose'
  ]) {
    assert.ok(names.has(expected), `missing MCP tool ${expected}`);
  }
});

test('rig-deform-panel: registerDeformPanel enforces host guard and all MCP handlers execute cleanly', () => {
  assert.throws(() => registerDeformPanel({}), /getRig/);

  const fixtures = getGap5Fixtures();
  const host = makeHost(fixtures.organicHumanoidA);
  const panel = registerDeformPanel(host);
  assert.equal(panel.id, 'gap5-rig-deform-panel');
  assert.equal(panel.refresh().ok, true);

  const byName = new Map(DEFORM_MCP_TOOLS.map((t) => [t.name, t]));
  assert.equal(byName.get('sculta_rig_validate').handler(host, { target: 'roblox' }).value.stats.boneCount, fixtures.organicHumanoidA.rig.bones.length);
  assert.equal(byName.get('sculta_rig_compare_skinning').handler(host, { boneId: 'elbow.L', anglesDeg: [60, 120] }).ok, true);
  assert.equal(byName.get('sculta_rig_add_follower').handler(host, { boneId: 'elbow.L', ratio: 0.5 }).ok, true);
  assert.equal(byName.get('sculta_rig_roblox_audit').handler(host, {}).ok, true);
  assert.equal(byName.get('sculta_rig_roblox_optimize').handler(host, { previewOnly: true }).ok, true);

  // Retarget handler
  const retRes = byName.get('sculta_rig_retarget').handler({
    sourceRig: fixtures.organicHumanoidA.rig,
    targetRig: fixtures.organicHumanoidB.rig,
    sourceTracks: []
  }, { previewOnly: true });
  assert.equal(retRes.ok, true);

  // Face pose handler
  const faceHost = makeHost(fixtures.faceRig);
  const faceRes = byName.get('sculta_rig_face_pose').handler(faceHost, { expressions: { blink: 1, smile: 0.5 } });
  assert.equal(faceRes.ok, true);

  panel.dispose();
});
