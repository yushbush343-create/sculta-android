import test from 'node:test';
import assert from 'node:assert/strict';
import { keepFilePictures, keepPictures } from '../app/src/main/assets/js/sparse-morphs.mjs';

const source = () => ({ version: 1 });
const parser = (entries, json = {}) => ({ json, associations: new Map(entries), getDependency: async (kind, i) => new Uint8Array([kind.length, i, 7]).buffer });

test('models without pictures load: default materials have no association', async () => {
  const plugin = keepFilePictures(parser([[{ isMaterial: true }, undefined], [{ isMesh: true }, { meshes: 0 }], [{ isTexture: true, userData: {}, source: source() }, undefined]]));
  assert.ok(plugin.name, 'GLTFLoader asks for a plugin name');
  await plugin.afterRoot({});
});

test('a picture from a file is written back byte for byte until it is painted', async () => {
  globalThis.HTMLCanvasElement ??= class { toBlob(done, type) { this.encoded = (this.encoded ?? 0) + 1; done(new Blob([new Uint8Array([1, 2, 3])], { type })); } };
  const image = new HTMLCanvasElement(), map = { isTexture: true, image, source: source(), flipY: false, userData: { mimeType: 'image/jpeg' } };
  await keepFilePictures(parser([[map, { textures: 0 }]], { textures: [{ source: 2 }], images: [{}, {}, { bufferView: 5 }] })).afterRoot({});
  const save = async () => {
    const written = [], writer = { options: { binary: true }, pending: [], json: {}, cache: { images: new Map() }, processTextureAsync: async () => 0,
      processBufferViewImage: async blob => written.push([...new Uint8Array(await blob.arrayBuffer())]) - 1 };
    keepPictures(writer); await writer.processTextureAsync(map); await writer.processTextureAsync(map); await Promise.all(writer.pending);
    assert.deepEqual(writer.json.images, [{ mimeType: 'image/jpeg', bufferView: 0 }]);
    return written;
  };
  assert.deepEqual(await save(), [['bufferView'.length, 5, 7]]); assert.equal(image.encoded, undefined);
  map.source.version++;
  assert.deepEqual(await save(), [[1, 2, 3]]); assert.deepEqual(await save(), [[1, 2, 3]]);
  assert.equal(image.encoded, 1, 'painted once, encoded once');
});
