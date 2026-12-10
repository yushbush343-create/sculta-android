import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlbBase64, createRobloxModelUpload, getRobloxModelUpload } from '../mcp-relay/lib/roblox-assets.mjs';

function tinyGlb() {
  const bytes = Buffer.alloc(12);
  bytes.write('glTF', 0, 'ascii');
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(12, 8);
  return bytes.toString('base64');
}

test('accepts a valid binary glTF v2 payload', () => {
  const bytes = decodeGlbBase64(tinyGlb());
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
  assert.equal(bytes.readUInt32LE(4), 2);
});

test('rejects non-GLB, truncated, and inconsistent-length payloads', () => {
  assert.throws(() => decodeGlbBase64(Buffer.from('not a model').toString('base64')), /GLB/i);
  const truncated = Buffer.from(tinyGlb(), 'base64');
  truncated.writeUInt32LE(64, 8);
  assert.throws(() => decodeGlbBase64(truncated.toString('base64')), /length/i);
  assert.throws(() => decodeGlbBase64('%%%'), /base64/i);
});

test('rejects a GLB larger than the upload limit', () => {
  const oversized = Buffer.alloc(20 * 1024 * 1024 + 1);
  oversized.write('glTF', 0, 'ascii');
  oversized.writeUInt32LE(2, 4);
  oversized.writeUInt32LE(oversized.length, 8);
  assert.throws(() => decodeGlbBase64(oversized.toString('base64')), /20 MB/i);
});

test('creates a Roblox model asset using the Open Cloud multipart contract', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ path: 'operations/op-123' }), { status: 200 });
  };
  const result = await createRobloxModelUpload({
    base64: tinyGlb(),
    displayName: 'Sculta Task Lamp',
    description: 'Parametric industrial task lamp.',
    creatorUserId: '123456789',
    apiKey: 'test-api-key-123456',
    fetchImpl
  });
  assert.equal(result.operationPath, 'operations/op-123');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://apis.roblox.com/assets/v1/assets');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['x-api-key'], 'test-api-key-123456');
  const form = calls[0].init.body;
  assert.equal(form.get('request').type, 'application/json');
  assert.equal(form.get('fileContent').type, 'model/gltf-binary');
  assert.equal(form.get('fileContent').size, 12);
  const metadata = JSON.parse(await form.get('request').text());
  assert.equal(metadata.assetType, 'Model');
  assert.equal(metadata.displayName, 'Sculta Task Lamp');
  assert.equal(metadata.creationContext.creator.userId, '123456789');
});

test('checks a Roblox model upload operation and returns its asset ID', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({
      done: true,
      response: { assetId: '987654321', displayName: 'Sculta Task Lamp' }
    }), { status: 200 });
  };
  const result = await getRobloxModelUpload({
    operationPath: 'operations/op-123',
    apiKey: 'test-api-key-123456',
    fetchImpl
  });
  assert.equal(result.done, true);
  assert.equal(result.assetId, '987654321');
  assert.equal(calls[0].url, 'https://apis.roblox.com/assets/v1/operations/op-123');
  assert.equal(calls[0].init.headers['x-api-key'], 'test-api-key-123456');
});

test('rejects unsafe operation paths before making a request', async () => {
  await assert.rejects(
    getRobloxModelUpload({ operationPath: 'https://attacker.invalid/steal', apiKey: 'x', fetchImpl: async () => { throw new Error('must not fetch'); } }),
    /operation path/i
  );
});
