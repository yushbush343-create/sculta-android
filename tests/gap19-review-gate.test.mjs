import test from 'node:test';
import assert from 'node:assert/strict';
import * as panel from '../app/src/main/assets/js/gap19-panel.mjs';
test('addon review gate rejects pending package verification after interruption or newer request',()=>{
 const gate=panel.createAddonReviewGate(),first=gate.begin();assert.equal(gate.current(first),true);
 gate.invalidate();assert.equal(gate.current(first),false);
 const second=gate.begin(),third=gate.begin();assert.equal(gate.current(second),false);assert.equal(gate.current(third),true);
});
