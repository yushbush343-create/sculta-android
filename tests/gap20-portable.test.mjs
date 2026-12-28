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

test('mesh resources and linked projects travel in the portable file, and plain files keep their format', async () => {
  const {packPortable, readPortable, mediaDependencies} = await import('../app/src/main/assets/js/quality-portable.mjs');
  const none = {get:async()=>null}, encode = p => new TextEncoder().encode(serializeProject(p)), text = b => new TextDecoder().decode(b.subarray(0,5));
  const raw = encode(createProject({name:'Main', script:'import("part.obj")'})), other = encode(createProject({name:'Other', script:'box(1,1,1)'}, {id:'other-project'}));
  assert.equal(text(await packPortable(raw, none)), 'SCPM1');
  assert.equal((await readPortable(await packPortable(raw, none, {assets:[], pins:[]}))).bundle, null);
  const part = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  const packed = await packPortable(raw, none, {assets:[{label:'part.obj', bytes:part}], pins:[{projectId:'other-project', bytes:other, sha256:await mediaHash(other), bundle:false}]});
  assert.equal(text(packed), 'SCPM2');
  const {project, bundle} = await readPortable(packed);
  assert.equal(project.name, 'Main'); assert.deepEqual(bundle.assets[0].bytes, part); assert.deepEqual(bundle.pins[0].bytes, other);
  for (const at of [3, 40, 90, packed.length - 1]) { const bad = packed.slice(); bad[at] ^= 1; await assert.rejects(readPortable(bad), /Corrupt/); }
  const png = Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13]), hash = await mediaHash(png);
  const film = encode(createProject({name:'Film', script:'box(1,1,1)', production:{sequence:{version:1, assets:[{id:'a', name:'a', hash, kind:'image', duration:100}], tracks:[]}}}));
  const status = async row => (await mediaDependencies(film, {get:async()=>row}))[0].status;
  assert.deepEqual([await status(null), await status({bytes:png}), await status({bytes:png.subarray(1).slice()})], ['missing','available','mismatch']);
});
