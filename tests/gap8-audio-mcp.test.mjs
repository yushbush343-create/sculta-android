import test from 'node:test';import assert from 'node:assert/strict';
import {createVfxStore} from '../app/src/main/assets/js/vfx-store.mjs';
test('audio MCP preset/edit/measure stays scoped to sound, rejects damaged recipe transactionally',()=>{
 const s=createVfxStore();s.run('sculta_vfx_add_preset',{id:'rain'});const before=s.asset;
 assert.equal(s.run('sculta_vfx_audio_presets').presets.length,120);
 s.run('sculta_vfx_audio_preset',{id:'horror-breath'});
 assert.deepEqual(s.asset.emitters,before.emitters);assert.deepEqual(s.asset.sfx,before.sfx);
 const a=s.run('sculta_vfx_audio_get').audio;a.preset.layers[0].gain=.1;
 s.run('sculta_vfx_audio_set',{audio:JSON.stringify(a)});
 const m=s.run('sculta_vfx_audio_measure');assert.ok(m.peak>0&&m.duration>0&&m.sampleRate===22050);
 const previous=s.asset;assert.throws(()=>s.run('sculta_vfx_audio_set',{audio:'{"version":999}'}));assert.strictEqual(s.asset,previous);
});
import {SCULTA_TOOLS as relayTools} from '../mcp-relay/lib/tools.mjs';
import {SCULTA_TOOLS as appTools} from '../app/src/main/assets/js/mcp-tools.mjs';
test('audio MCP tools present with matching relay and app definitions, mutation classified correctly',()=>{
 for(const name of ['sculta_vfx_audio_presets','sculta_vfx_audio_get','sculta_vfx_audio_preset','sculta_vfx_audio_set','sculta_vfx_audio_measure']){
  const a=appTools.find(t=>t.name===name),b=relayTools.find(t=>t.name===name);
  assert.ok(a&&b,name);assert.deepEqual(a,b);
  assert.equal(a.annotations.readOnlyHint,!['sculta_vfx_audio_preset','sculta_vfx_audio_set'].includes(name));
 }
});
