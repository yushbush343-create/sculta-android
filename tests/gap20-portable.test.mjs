import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject, serializeProject} from '../app/src/main/assets/js/project-core.mjs';
import {mediaHash} from '../app/src/main/assets/js/production-media-store.mjs';

test('portable project collects deduplicated media and rejects missing or corrupted content', async () => {
  const {packPortable, readPortable} = await import('../app/src/main/assets/js/quality-portable.mjs');
  const bytes = Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13]);
  const hash = await mediaHash(bytes);
  const assets = ['first','second'].map(id => ({id, name:id, hash, kind:'image', duration:100}));
  const project = createProject({name:'Media', script:'box(1,1,1)', production:{sequence:{version:1, assets, tracks:[]}}});
  const raw = new TextEncoder().encode(serializeProject(project));
  await assert.rejects(packPortable(raw,{get:async()=>null}), /Missing/);
  const packed = await packPortable(raw,{get:async()=>({bytes})});
  const result = await readPortable(packed);
  assert.equal(result.media.length,1);
  assert.equal(result.media[0].hash,hash);
  assert.equal(result.project.production.sequence.assets.length,2);
  packed[packed.length-1] ^= 1;
  await assert.rejects(readPortable(packed), /Corrupt/);
  await assert.rejects(readPortable(packed.subarray(0,10)), /Corrupt/);
});
