// Pipe the live gap14 inventory through this resolver. Literal references are leads, not coverage.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const report = JSON.parse(fs.readFileSync(0, 'utf8'));
const snapshot = process.argv.includes('--live')
  ? await (await import('./gap20-listeners.mjs')).listenerSnapshot()
  : null;
const live = snapshot?.controls;
if (live && live.length !== report.controls.length)
  throw Error('Control population changed. Recreate the inventory.');
const refs = new Map(),
  modules = new Map();
// Dynamic fields whose consumers are installed only when the panel is opened.
// A rule contributes evidence only while the named source expression still exists.
const fields = [
  [/^Behaviour JSON #\d+$/, 'procedural-editor.mjs', "body.querySelector('textarea')"],
  [/^r15-(skin|shirt|trousers|hair)$/, 'r15-editor.mjs', 'blockyColors.map(key=>'],
  [
    /^studio-(key|ground|shadows|preset|fill|rim|skin|exposure|area|fov|focus|blur|alpha)$/,
    'render.mjs',
    "'studio-'+key",
  ],
  [/^uv-link-(roughnessMap|metalnessMap|aoMap|normalMap|emissiveMap)$/, 'texture-editor.mjs', "'link-'+name"],
  [/^transform-[xyz]$/, 'app.mjs', "'transform-'+axis"],
  [/^original-joint-[xyz]$/, 'original-character-editor.mjs', "'joint-'+axis"],
  [
    /^wear-(curl|drop|wind|hair|hairColor|length|cape|clothColor|stiffness|fabric)$/,
    'wardrobe-editor.mjs',
    'Object.keys(defaults)',
  ],
  [/^limb-(target|pole)-[xyz]$/, 'limb-editor.mjs', "el(kind+'-'+axis)"],
  [/^motion-ease-[0-3]$/, 'motion-editor.mjs', "el('ease-'+i)"],
  [/^Cancel render #\d+$/, 'render.mjs', "dialog.querySelector('button').onclick"],
];
function sites(type, name, keys, binding) {
  const out = [];
  for (const [file, { prefixes, lines }] of modules) {
    let tokens = [];
    if (type === 'MCP') {
      if (file === 'mcp-tools.mjs') tokens = ["case '" + name + "'"];
      if (file === 'ai-automate.mjs' && name.startsWith('sculta_ai_'))
        tokens = ["tool('" + name.slice(10) + "'"];
      if (file === 'flipbook.mjs' && name === 'sculta_flipbook_render') tokens = ['one=canvasFor(a.frame'];
    } else {
      for (const [pattern, owner, token] of fields)
        if (file === owner && pattern.test(name)) tokens.push(token);
      if (file === 'clip-graph-editor.mjs' && binding?.clean)
        tokens.push('data-clean="' + binding.clean + '"');
      if (file === 'procedural-editor.mjs' && binding?.field)
        tokens.push(
          'name="' + binding.field + '"',
          "select('" + binding.field + "'",
          "number('" + binding.field + "'",
        );
      for (const prefix of prefixes)
        if (name.startsWith(prefix)) {
          const tail = name.slice(prefix.length);
          tokens.push("'" + tail + "'", '"' + tail + '"');
        }
      for (const key of keys)
        if (!['action', 'id', 'index', 'value', 'type'].includes(key)) tokens.push('dataset.' + key);
    }
    if (!tokens.length) continue;
    const i = lines.findIndex((line) => tokens.some((t) => line.includes(t)));
    if (i !== -1) out.push(file + ':' + (i + 1));
  }
  return out;
}
for (const dir of ['app/src/main/assets/js', 'tests']) {
  for (const file of fs.readdirSync(dir).filter((f) => /\.(m?js|py|cjs)$/.test(f))) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    // Resolve simple Python helpers such as press(name) -> locator('#q-' + name).
    // A literal call is a test reference only, never proof of an observed effect.
    if (dir === 'tests' && file.endsWith('.py')) {
      const helpers = [...src.matchAll(/def (\w+)\((\w+)\):\s*\w+\.locator\(['"]#([\w-]+-)['"]\s*\+\s*(\w+)\)/g)];
      for (const [, fn, arg, prefix, used] of helpers) {
        if (arg !== used) continue;
        const calls = new RegExp(`\\b${fn}\\(\\s*['"]([\\w-]+)['"]\\s*\\)`, 'g');
        for (const [, suffix] of src.matchAll(calls)) {
          const id = prefix + suffix;
          const r = refs.get(id) || {source:new Set(), tests:new Set()};
          r.tests.add(file);
          refs.set(id, r);
        }
      }
    }
    if (dir !== 'tests')
      modules.set(file, {
        lines: src.split('\n'),
        prefixes: [...src.matchAll(/getElementById\(\s*['"]([\w-]+-)['"]\s*\+/g)].map((m) => m[1]),
      });
    for (const match of src.matchAll(/['"`#]([a-zA-Z][\w-]{1,100})['"`]/g)) {
      const id = match[1],
        r = refs.get(id) || { source: new Set(), tests: new Set() };
      r[dir === 'tests' ? 'tests' : 'source'].add(file);
      refs.set(id, r);
    }
  }
}
const resolve = (type, name, owner, inputs, aliases, mutating, keys = [], binding) => {
  const matching = aliases.map((key) => refs.get(key)).filter(Boolean);
  const files = (kind) => [...new Set(matching.flatMap((r) => [...r[kind]]))].sort();
  const source = files('source').filter(
      (f) =>
        !['ai-tools.mjs', 'mcp-tools.mjs'].includes(f) &&
        (type !== 'MCP' ||
          refs.get(name)?.source.has(f) ||
          (name.startsWith('sculta_ai_') && f.startsWith('ai-'))),
    ),
    tests = files('tests');
  const locations = sites(type, name, keys, binding);
  for (const site of locations) if (!source.includes(site.split(':')[0])) source.push(site.split(':')[0]);
  return {
    failureModes:
      type === 'MCP'
        ? [
            'missing or invalid arguments',
            'access denied',
            'editor busy',
            ...(mutating ? ['stale approval or rejected edit'] : []),
          ]
        : [
            ...(inputs.disabled ? ['disabled at startup'] : []),
            ...(mutating ? ['action without intended result'] : ['input not consumed']),
          ],
    contractTest: type === 'MCP' ? 'tests/gap20-audit.test.mjs' : null,
    locations,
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
  if (binding && (binding.tag !== c.tag || binding.id !== c.id || (!c.id && binding.label !== c.label)))
    throw Error('Control identity changed at ' + c.ordinal);
  rows.push(
    resolve(
      'editor',
      c.id || c.label + ' #' + c.ordinal,
      c.category,
      { kind: c.kind, tag: c.tag, disabled: c.disabled, typed: c.typedOperations },
      c.id ? [c.id] : [c.label],
      c.tag === 'button',
      binding?.keys ?? Object.keys(c.data ?? {}),
      binding,
    ),
  );
  if (binding) {
    const row = rows.at(-1);
    row.inputs.limits = binding.limits;
    row.access = binding.access;
    row.source = [...new Set([...row.source, ...binding.access.map((s) => s.split(' ')[1].split(':')[0])])];
    if (row.source.length) row.flags = row.flags.filter((f) => f !== 'handler unresolved');
    if (binding.dialog && !c.id && c.tag === 'button' && c.label === 'Close') {
      row.source = ['index.html'];
      row.locations = ['form[method=dialog]'];
    }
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
const index = process.argv.indexOf('--operations');
const operations = index < 0 ? null : JSON.parse(fs.readFileSync(process.argv[index + 1], 'utf8'));
if (operations && operations.operations !== report.tools.length) throw Error('Different operation count');
const controlIndex = process.argv.indexOf('--controls');
const evidence = controlIndex < 0 ? null : JSON.parse(fs.readFileSync(process.argv[controlIndex+1], 'utf8'));
if (controlIndex >= 0) {
  const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
  if (!evidence?.controls || !evidence.browser ||
      evidence.assets !== git('rev-parse','HEAD:app/src/main/assets') ||
      git('diff','--name-only','HEAD','--','app/src/main/assets'))
    throw Error('Stale or invalid control evidence. Rerun tests/gap20-controls.py on clean assets.');
  const ids = new Set(rows.filter(r => r.type === 'editor').map(r => r.name));
  for (const key of Object.keys(evidence.controls))
    if (!ids.has(key)) throw Error('Unknown control evidence ID '+key);
}
const issues = [];
for (const row of rows) {
  if (operations && row.type === 'MCP' && row.name !== 'sculta_capabilities') {
    const key = row.name.slice(7);
    if (!Object.hasOwn(operations.rows, key)) throw Error('Missing operation ' + key);
    const { scene, outcome, offDenied, readOnlyDenied, badInputRejected } = operations.rows[key];
    const followUp = operations.rows[key].followUp;
    row.liveContract = { scene, outcome, offDenied, readOnlyDenied, badInputRejected, followUp };
    if (outcome?.startsWith('OK WITHOUT CHANGE') && !followUp?.verified)
      row.flags.push('review successful call with unchanged scene');
    if (outcome?.startsWith('REFUSED BUT CHANGED')) issues.push(row.name);
  }
  const probes = snapshot?.probes.filter((p) => p.name === row.name) ?? [];
  row.behavior = probes.length ? probes.map((p) => p.status) : ['untested by this audit'];
  if (row.type === 'editor' && evidence && Object.hasOwn(evidence.controls, row.name)) {
    row.behavior = ['verified in mobile Chromium fixture'];
    row.observation = evidence.controls[row.name];
    row.contractTest = 'tests/gap20-controls.py';
    row.flags = row.flags.filter(f => !f.startsWith('verify output'));
  }
  if (probes.some((p) => p.status === 'verified'))
    row.flags = row.flags.filter((f) => !f.startsWith('verify output'));
  if (!row.source.length || probes.some((p) => !['verified', 'rejected unchanged'].includes(p.status)))
    issues.push(row.name);
}
if (live && (issues.length || snapshot.probes.length !== 4)) process.exitCode = 1;
console.log(
  JSON.stringify(
    {
      scope: report.scope,
      issues,
      verifiedEditorControls: evidence ? Object.keys(evidence.controls).length : 0,
      controlBrowser: evidence?.browser,
      method:
        'Subsystem ownership. Literal source/test matches require review. Flags identify missing evidence, not observed failures.',
      totals: report.totals,
      editOutcomes: operations?.tally,
      probes: snapshot?.probes,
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
