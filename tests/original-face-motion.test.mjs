import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh } from '../app/src/main/assets/vendor/three/build/three.module.js';
import { fitOriginalFaceDetails } from '../app/src/main/assets/js/original-face-motion.mjs';

test('objects coincidentally named Teeth are not changed by fitting', () => {
  const body = new Group(), mesh = new Mesh();
  mesh.name = 'Teeth';
  body.add(mesh);
  const before = mesh.geometry;
  fitOriginalFaceDetails(body,{});
  assert.equal(mesh.geometry,before);
});
