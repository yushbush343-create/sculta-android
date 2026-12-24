import test from 'node:test';
import assert from 'node:assert/strict';
import {jobRequest,assetManifest} from '../app/src/main/assets/js/ai-contract.mjs';
import {AI_TOOL_DEFINITIONS} from '../app/src/main/assets/js/ai-tools.mjs';
import {AI_TOOL_DEFINITIONS as relay} from '../mcp-relay/lib/ai-tools.mjs';

const job={provider:'triposr',operation:'image-to-3d',input:{},seed:1,project:'p',idempotencyKey:'k',consent:true};
test('a job never leaves without consent, and bad ids are refused',()=>{
  assert.equal(jobRequest(job).consent,true);
  assert.throws(()=>jobRequest({...job,consent:false}),/Allow remote/);
  assert.throws(()=>jobRequest({...job,project:'../x'}),/project/);
  assert.throws(()=>jobRequest({...job,files:{a:'nothash'}}),/files/);
});
test('a manifest without provenance or with a path as name is refused',()=>{
  const provenance={provider:'a',model:'b',revision:'c',seed:1},asset={name:'m.glb',kind:'mesh',sha256:'a'.repeat(64),bytes:3};
  assert.equal(assetManifest({version:1,assets:[asset],provenance}).assets[0].name,'m.glb');
  assert.throws(()=>assetManifest({version:1,assets:[asset]}),/provenance/);
  assert.throws(()=>assetManifest({version:1,assets:[{...asset,name:'../m.glb'}],provenance}),/asset/);
});
test('the relay copy of the AI tools is current',()=>assert.deepEqual(relay,JSON.parse(JSON.stringify(AI_TOOL_DEFINITIONS))));
