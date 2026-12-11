import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSceneItems, toArrayBuffer } from '../app/src/main/assets/js/scene-tree.mjs';

test('collects only scene nodes that contain renderable meshes', () => {
  const root = {
    name: 'Scene',
    children: [
      {
        uuid: 'part-a',
        name: 'Gear',
        children: [
          { uuid: 'mesh-a', name: 'GearBody', isMesh: true, children: [] },
          { uuid: 'empty-a', name: 'Empty', children: [] }
        ]
      },
      { uuid: 'camera-a', name: 'Camera', isCamera: true, children: [] }
    ]
  };

  assert.deepEqual(collectSceneItems(root), [
    { id: 'part-a', name: 'Gear', depth: 0, type: 'Group' },
    { id: 'mesh-a', name: 'GearBody', depth: 1, type: 'Mesh' }
  ]);
});

test('uses a stable readable fallback label for unnamed mesh nodes', () => {
  const root = {
    children: [{ uuid: 'mesh-1', isMesh: true, children: [] }]
  };

  assert.deepEqual(collectSceneItems(root), [
    { id: 'mesh-1', name: 'Mesh 1', depth: 0, type: 'Mesh' }
  ]);
});

test('copies typed-array views using only their visible byte range', () => {
  const source = new Uint8Array([9, 1, 2, 3, 8]);
  const view = source.subarray(1, 4);
  const result = new Uint8Array(toArrayBuffer(view));

  assert.deepEqual([...result], [1, 2, 3]);
});

test('rejects unsupported model byte inputs', () => {
  assert.throws(() => toArrayBuffer('not binary'), /Uint8Array or ArrayBuffer/);
});
