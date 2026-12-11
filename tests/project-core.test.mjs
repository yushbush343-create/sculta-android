import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, parseProject, serializeProject, updateProject } from '../app/src/main/assets/js/project-core.mjs';

test('creates a named project with versioned metadata and a non-empty script', () => {
  const project = createProject({ name: 'Gear Pair', script: 'units("mm")\nbox(2, 2, 2)' }, { now: '2026-12-11T00:00:00.000Z', id: 'project-1' });
  assert.deepEqual(project, {
    format: 'sculta-project',
    version: 1,
    id: 'project-1',
    name: 'Gear Pair',
    script: 'units("mm")\nbox(2, 2, 2)',
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z'
  });
});

test('updates project content while preserving identity and creation time', () => {
  const original = createProject({ name: 'Draft', script: 'box(1,1,1)' }, { now: '2026-12-01T00:00:00.000Z', id: 'p1' });
  const updated = updateProject(original, { name: 'Final', script: 'box(2,2,2)' }, { now: '2026-12-11T00:00:00.000Z' });
  assert.equal(updated.id, 'p1');
  assert.equal(updated.createdAt, original.createdAt);
  assert.equal(updated.updatedAt, '2026-12-11T00:00:00.000Z');
  assert.equal(updated.name, 'Final');
  assert.equal(updated.script, 'box(2,2,2)');
});

test('serializes and parses a project without losing script text', () => {
  const project = createProject({ name: '  My Model  ', script: 'units("mm")\nbox(5, 6, 7)' }, { now: '2026-12-11T00:00:00.000Z', id: 'p2' });
  const restored = parseProject(serializeProject(project));
  assert.deepEqual(restored, project);
  assert.equal(restored.name, 'My Model');
});

test('rejects invalid project names, empty scripts, unsupported versions, and malformed files', () => {
  assert.throws(() => createProject({ name: '  ', script: 'box(1,1,1)' }), /name/i);
  assert.throws(() => createProject({ name: 'Good', script: '   ' }), /script/i);
  assert.throws(() => parseProject('{broken'), /project file/i);
  assert.throws(() => parseProject(JSON.stringify({ format: 'sculta-project', version: 99 })), /version/i);
});

test('rejects oversized project names and scripts', () => {
  assert.throws(() => createProject({ name: 'x'.repeat(121), script: 'box(1,1,1)' }), /name/i);
  assert.throws(() => createProject({ name: 'Good', script: 'x'.repeat(1_000_001) }), /script/i);
});
