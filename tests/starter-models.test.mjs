import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';

const assets = new URL('../app/src/main/assets/', import.meta.url), folder = new URL('models/', assets);
const models = JSON.parse(await readFile(new URL('catalogue.json', folder), 'utf8'));

test('every ready-made model is one sound textured mesh standing on the ground', async () => {
  assert.ok(models.length >= 50);
  assert.equal(new Set(models.map(m => m.id)).size, models.length);
  assert.equal(new Set(models.map(m => m.name)).size, models.length);
  const used = new Set(['catalogue.json']);
  for (const model of models) {
    assert.match(model.id, /^[a-z0-9-]+$/);
    const glb = await readFile(new URL(model.id + '.glb', folder));
    assert.equal(glb.readUInt32LE(8), glb.length, model.id);
    const size = glb.readUInt32LE(12), doc = JSON.parse(glb.toString('utf8', 20, 20 + size)), bin = glb.subarray(28 + size);
    assert.equal(doc.nodes.length, 1, model.id);
    const { attributes, indices } = doc.meshes[0].primitives[0], position = doc.accessors[attributes.POSITION], index = doc.accessors[indices];
    assert.equal(index.count, model.triangles * 3, model.id);
    assert.ok(Math.abs(position.min[1]) < 1e-4 && position.max[1] > 0, model.id);
    const at = doc.bufferViews[index.bufferView].byteOffset;
    for (let i = 0; i < index.count; i++) assert.ok(bin.readUInt16LE(at + i * 2) < position.count, model.id);
    for (let i = 0, n = doc.bufferViews[doc.accessors[attributes.NORMAL].bufferView].byteOffset; i < position.count; i++, n += 12)
      assert.ok(Math.abs(Math.hypot(bin.readFloatLE(n), bin.readFloatLE(n + 4), bin.readFloatLE(n + 8)) - 1) < 1e-3, model.id);
    await access(new URL(model.id + '.webp', folder));
    used.add(model.id + '.glb').add(model.id + '.webp').add(doc.images[0].uri);
  }
  assert.deepEqual((await readdir(folder)).sort(), [...used].sort());
});
test('the packs are credited with their licence', async () => {
  const text = await readFile(new URL('licenses/KayKit-CC0-1.0.txt', assets), 'utf8');
  assert.match(text, /Kay Lousberg/);
  assert.match(text, /publicdomain\/zero\/1\.0/);
});
