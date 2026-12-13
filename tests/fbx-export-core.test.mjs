import test from 'node:test';
import assert from 'node:assert/strict';
import { exportAsciiFbx } from '../app/src/main/assets/js/fbx-export-core.mjs';

const triangle = {
  name: 'Triangle',
  positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
  indices: [0, 1, 2],
  material: { name: 'Blue', color: [0.2, 0.4, 0.8], opacity: 1 }
};

test('exports a valid ASCII FBX scene with geometry, model, material and connections', () => {
  const output = exportAsciiFbx([triangle], { name: 'Test Scene' });
  assert.match(output, /^; FBX 7\.4\.0 project file/);
  assert.match(output, /Geometry::Triangle/);
  assert.match(output, /Model::Triangle/);
  assert.match(output, /Material::Blue/);
  assert.match(output, /Vertices: \*9/);
  assert.match(output, /PolygonVertexIndex: \*3/);
  assert.match(output, /C: "OO"/);
  assert.match(output, /Takes:\s*\{/);
});

test('triangulates indexed polygons and marks each polygon end in FBX indices', () => {
  const quad = {
    name: 'Quad',
    positions: [0,0,0, 1,0,0, 1,1,0, 0,1,0],
    indices: [0,1,2, 0,2,3]
  };
  const output = exportAsciiFbx([quad]);
  assert.match(output, /PolygonVertexIndex: \*6 \{\s+a: 0,1,-3,0,2,-4\s+\}/);
});

test('rejects malformed geometry and scenes without exportable meshes', () => {
  assert.throws(() => exportAsciiFbx([]), /mesh/i);
  assert.throws(() => exportAsciiFbx([{ name: 'Bad', positions: [0, 0], indices: [0, 1, 2] }]), /position|geometry/i);
  assert.throws(() => exportAsciiFbx([{ name: 'Bad', positions: [0,0,0, 1,0,0, 0,1,0], indices: [0, 1, 9] }]), /index/i);
});

test('escapes FBX names and applies material defaults safely', () => {
  const output = exportAsciiFbx([{ ...triangle, name: 'Mesh "One"' }]);
  assert.match(output, /Mesh \\"One\\"/);
  assert.match(output, /DiffuseColor/);
  assert.match(output, /Opacity/);
});

test('separates FBX object and connection records with real line breaks', () => {
  const output = exportAsciiFbx([triangle]);
  assert.ok(output.includes('Objects:  {\n'));
  assert.ok(output.includes('Connections:  {\n'));
  assert.equal(output.includes('\\\\n'), false);
});
