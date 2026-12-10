import test from 'node:test';
import assert from 'node:assert/strict';
import { createModifier, evaluateModifierStack, updateModifier, moveModifier, removeModifier } from '../app/src/main/assets/js/modifier-core.mjs';

const cubeCorner = {
  positions: new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,0,1]),
  indices: new Uint16Array([0,1,2, 1,0,3])
};

test('creates validated bevel and mirror modifiers with stable defaults', () => {
  assert.deepEqual(createModifier('mirror', 'm1'), {
    id:'m1', type:'mirror', enabled:true, axis:'x', merge:true, mergeThreshold:0.0001
  });
  assert.deepEqual(createModifier('bevel', 'b1'), {
    id:'b1', type:'bevel', enabled:true, width:0.05, segments:1, angle:30
  });
  assert.throws(() => createModifier('unknown', 'x'), /Unsupported modifier/);
});

test('mirror modifier reflects geometry, reverses winding, and merges vertices on the seam', () => {
  const mesh = { positions:new Float32Array([0,0,0, 1,0,0, 0,1,0]), indices:new Uint16Array([0,1,2]) };
  const result = evaluateModifierStack(mesh, [createModifier('mirror','m1')]);
  assert.equal(result.positions.length / 3, 4);
  assert.equal(result.indices.length / 3, 2);
  assert.deepEqual([...result.positions.slice(9)], [-1,0,0]);
  assert.deepEqual([...result.indices.slice(3)], [0,2,3]);
});

test('disabled modifiers do not alter the evaluated geometry', () => {
  const modifier = createModifier('mirror','m1');
  modifier.enabled = false;
  const result = evaluateModifierStack(cubeCorner, [modifier]);
  assert.deepEqual([...result.positions], [...cubeCorner.positions]);
  assert.deepEqual([...result.indices], [...cubeCorner.indices]);
});

test('bevel modifier uses crease angle and width without mutating the base mesh', () => {
  const basePositions = new Float32Array(cubeCorner.positions);
  const bevel = createModifier('bevel','b1');
  bevel.width = 0.1;
  bevel.angle = 20;
  const result = evaluateModifierStack(cubeCorner, [bevel]);
  assert.ok(result.positions.length > cubeCorner.positions.length);
  assert.deepEqual([...cubeCorner.positions], [...basePositions]);
});

test('modifier stack updates, reorders, and removes by stable ID', () => {
  const stack = [createModifier('bevel','b1'), createModifier('mirror','m1')];
  const updated = updateModifier(stack, 'b1', {width:0.2});
  assert.equal(updated[0].width, 0.2);
  assert.equal(stack[0].width, 0.05);
  assert.deepEqual(moveModifier(stack, 'm1', -1).map(item=>item.id), ['m1','b1']);
  assert.deepEqual(removeModifier(stack, 'b1').map(item=>item.id), ['m1']);
});

test('rejects invalid modifier values and malformed mesh data', () => {
  assert.throws(() => updateModifier([createModifier('bevel','b1')], 'b1', {width:-1}), /width/);
  assert.throws(() => updateModifier([createModifier('mirror','m1')], 'm1', {axis:'q'}), /axis/);
  assert.throws(() => evaluateModifierStack({positions:[0,0],indices:[0]}, []), /mesh/i);
});
