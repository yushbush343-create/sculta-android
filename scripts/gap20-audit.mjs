// Pipe the live gap14 inventory through this resolver. Literal references are leads, not coverage.
import fs from 'node:fs';
import path from 'node:path';
const report = JSON.parse(fs.readFileSync(0, 'utf8'));
const live = process.argv.includes('--live')
  ? await (await import('./gap20-listeners.mjs')).listenerSnapshot()
  : null;
if (live && live.length !== report.controls.length)
  throw Error('Control population changed. Recreate the inventory.');
const refs = new Map();
for (const dir of ['app/src/main/assets/js', 'tests']) {
  for (const file of fs.readdirSync(dir).filter((f) => /\.(m?js|py|cjs)$/.test(f))) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const match of src.matchAll(/['"`#]([a-zA-Z][\w-]{1,100})['"`]/g)) {
      const id = match[1],
        r = refs.get(id) || { source: new Set(), tests: new Set() };
      r[dir === 'tests' ? 'tests' : 'source'].add(file);
      refs.set(id, r);
    }
  }
}
const resolve = (type, name, owner, inputs, aliases, mutating) => {
  const matching = aliases.map((key) => refs.get(key)).filter(Boolean);
  const files = (kind) => [...new Set(matching.flatMap((r) => [...r[kind]]))].sort();
  const source = files('source').filter((f) => !['ai-tools.mjs', 'mcp-tools.mjs'].includes(f)),
    tests = files('tests');
  return {
    type,
    name,
    owner,
    inputs,
    source,
    tests,
    flags: [
      ...(!source.length ? ['handler unresolved'] : []),
      ...(!tests.length ? ['no literal test reference'] : []),
      ...(mutating ? ['verify output delta and denied rollback'] : []),
    ],
  };
};
const rows = report.tools.map((t) =>
  resolve('MCP', t.name, t.category, t.inputSchema, [t.name, t.name.slice(7)], !t.readOnly),
);
for (const row of report.controls) {
  const c = Object.fromEntries(report.controlFields.map((k, i) => [k, row[i]]));
  const binding = live?.[c.ordinal];
  if (binding && (binding.tag !== c.tag || binding.id !== c.id))
    throw Error('Control identity changed at ' + c.ordinal);
  rows.push(
    resolve(
      'editor',
      c.id || c.label + ' #' + c.ordinal,
      c.category,
      { kind: c.kind, tag: c.tag, disabled: c.disabled, typed: c.typedOperations },
      [c.id, c.label],
      c.tag === 'button',
    ),
  );
  if (binding) {
    const row = rows.at(-1);
    row.inputs.limits = binding.limits;
    row.handlers = binding.direct;
    if (!row.handlers.length) row.delegationCandidates = binding.ancestors;
    if (row.handlers.length) {
      row.source = [...new Set([...row.source, ...row.handlers.map((h) => h.location.split(':')[0])])];
      row.flags = row.flags.filter((f) => f !== 'handler unresolved');
    } else
      row.flags.push(
        binding.ancestors.length ? 'verify delegated action' : 'check value consumer or other input hook',
      );
  }
}
console.log(
  JSON.stringify(
    {
      scope: report.scope,
      method:
        'Subsystem ownership. Literal source/test matches require review. Flags identify missing evidence, not observed failures.',
      totals: report.totals,
      directRegistrations: live?.filter((c) => c.direct.length).length,
      indirectCandidates: live?.filter((c) => !c.direct.length && c.ancestors.length).length,
      unresolved: rows.filter((r) => !r.source.length).length,
      withoutTests: rows.filter((r) => !r.tests.length).length,
      rows,
    },
    null,
    2,
  ),
);
