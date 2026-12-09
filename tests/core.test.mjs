import test from 'node:test';
import assert from 'node:assert/strict';
import { bytesToBase64, base64ToBytes, safeFilename, mimeForFormat, extensionForFormat } from '../app/src/main/assets/js/core.mjs';

test('binary exports round-trip through the Android bridge encoding', () => {
  const original = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
  assert.deepEqual(base64ToBytes(bytesToBase64(original)), original);
});

test('safe filenames remove path components and invalid characters', () => {
  assert.equal(safeFilename('../../bad name?.glb'), 'bad_name_.glb');
});

test('export formats map to the correct file extensions and MIME types', () => {
  assert.equal(extensionForFormat('stp'), 'step');
  assert.equal(mimeForFormat('glb'), 'model/gltf-binary');
  assert.equal(mimeForFormat('png'), 'image/png');
  assert.equal(mimeForFormat('sculta'), 'text/plain');
});
