import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('tool audit resolves dispatch cases, field prefixes and delegated controls without counting schema declarations', () => {
  const input = {
    tools: ['sculta_get_script', 'sculta_ai_job_status', 'sculta_flipbook_render', 'sculta_unknown'].map(
      (name) => ({ name, inputSchema: {}, readOnly: true }),
    ),
    controlFields: ['id', 'label', 'tag', 'data', 'ordinal'],
    controls: [
      ['mcp-approve', 'Approve', 'button', {}, 0],
      [null, 'Use current UVs', 'button', { uv: 'existing' }, 1],
      ['perf-invented', 'Unknown', 'checkbox', {}, 2],
    ],
  };
  const r = spawnSync(process.execPath, ['scripts/gap20-audit.mjs'], {
    input: JSON.stringify(input),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const { rows } = JSON.parse(r.stdout);
  for (const [i, file] of [
    [0, 'mcp-tools.mjs'],
    [1, 'ai-automate.mjs'],
    [2, 'flipbook.mjs'],
    [4, 'mcp-editor.mjs'],
    [5, 'texture-editor.mjs'],
  ])
    assert.ok(rows[i].source.includes(file), rows[i].name);
  assert.deepEqual(rows[3].source, []);
  assert.deepEqual(rows[6].source, []);
});

import { SCULTA_TOOLS } from '../app/src/main/assets/js/mcp-tools.mjs';
import { createAccess } from '../app/src/main/assets/js/mcp-access.mjs';
test('every phone operation rejects malformed arguments before any editor callback', async () => {
  const access = createAccess(
    new Proxy(
      {},
      {
        get() {
          throw Error('unexpected editor access');
        },
      },
    ),
  );
  for (const { name } of SCULTA_TOOLS) {
    await assert.rejects(access.call(name, { __invalid_probe__: true }), /Invalid argument|Missing /, name);
  }
});

import { assessChange } from '../scripts/gap20-change.mjs';
test('a reported success with no intended change remains flagged even if history moved', () => {
  const before = { meshes: 1, history: 0 };
  assert.equal(
    assessChange(true, before, { meshes: 1, history: 1 }, { meshes: 1 }),
    'success without intended change',
  );
  assert.equal(assessChange(true, before, { meshes: 2, history: 1 }, { meshes: 1 }), 'verified');
  assert.equal(
    assessChange(false, before, { meshes: 2, history: 1 }, { meshes: 1 }),
    'failed with side effects',
  );
  assert.equal(assessChange(false, before, before, { meshes: 1 }), 'rejected unchanged');
});

test('reject stale browser control evidence instead of crediting a different app build', () => {
  const result = spawnSync(process.execPath, ['scripts/gap20-audit.mjs','--controls','tests/gap20-reference.json'], {
    input: JSON.stringify({tools:[],controls:[]}), encoding:'utf8'
  });
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/control evidence/);
});

test('quality controls resolve literal helper calls without inventing behavior verification', () => {
  const input = {tools:[],controlFields:['id','label','tag','data','ordinal'],
    controls:[['q-uv','Inspect UVs','button',{},0],['q-not-real','Not a tool','button',{},1]]};
  const result = spawnSync(process.execPath,['scripts/gap20-audit.mjs'],{input:JSON.stringify(input),encoding:'utf8'});
  const [uv, unknown] = JSON.parse(result.stdout).rows;
  assert.ok(uv.tests.includes('gap20-repair-touch.py'));
  assert.deepEqual(uv.behavior, ['untested by this audit']);
  assert.ok(!unknown.tests.includes('gap20-repair-touch.py'));
});
