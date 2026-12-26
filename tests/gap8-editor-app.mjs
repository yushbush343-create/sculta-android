// Manual touch check of the effect editor in the whole app, not part of `npm test`. It needs a kit that serves the app and opens a
// 390x844 touch page: optional KIT=/path/run.mjs exporting open() -> {page, errors, close}. Optional: SHEET=/path/to/a 4 by 2 sprite sheet, and a folder for screenshots.
// The default kit is gap8-browser-kit.mjs: node tests/gap8-editor-app.mjs [screenshot-folder]
import assert from 'node:assert/strict';
import path from 'node:path';

const { open } = await import(process.env.KIT ?? './gap8-browser-kit.mjs'), shots = process.argv[2];
const { page, errors, close } = await open();
try {
  page.setDefaultTimeout(60000);
  await page.waitForFunction(() => document.querySelector('#engine-status')?.textContent.includes('ready'), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.locator('#vfx > summary').tap();
  await page.getByLabel('Effect quality').selectOption('low');
  const root = page.locator('#vfx-root'), button = name => root.getByRole('button', { name, exact: true }), shown = root.locator('.vfxe-page:not([hidden])'), field = name => shown.getByLabel(name, { exact: true });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  // Slow like a finger: Chromium takes the tap after a faster swipe as stopping a fling.
  const swipe = async (from, to) => {
    await touch('touchStart', from);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [0, 1].map(k => from[k] + (to[k] - from[k]) * i / 8)); await page.waitForTimeout(16); }
    await page.waitForTimeout(60); await touch('touchEnd'); await page.waitForTimeout(50);
  };
  const centre = async l => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const asset = () => page.evaluate(async () => (await import('./js/vfx-host.mjs')).vfxAsset()), graph = async () => (await asset()).emitters[0].graph;
  const status = () => root.locator('.vfxe-status').textContent();
  const type = async (name, value) => { await field(name).fill(String(value)); await page.keyboard.press('Tab'); };
  const healthy = async label => {
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#vfx-status').textContent(), '', label + ': the effect plays');
    const small = await page.evaluate(() => [...document.querySelectorAll('.vfxe :is(button,select,summary,input:not([type=checkbox]),label.vfxe-check)')].filter(e => e.offsetWidth && !e.closest('.vfxe-world'))
      .map(e => [e.textContent.slice(0, 30) || e.ariaLabel, e.offsetWidth, e.offsetHeight]).filter(([, w, h]) => w < 44 || h < 44));
    assert.deepEqual(small, [], label + ': 44 px targets');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label + ': no sideways scroll');
    if (shots) await root.screenshot({ path: path.join(shots, label + '.png'), timeout: 60000 });
  };

  // ---- nodes ----
  await button('Emitters').tap(); await button('Add emitter').tap(); await type('Most particles at once', 40); // software WebGL is slow with many large particles
  await button('Nodes').tap();
  const card = name => root.locator('.vfxe-card', { has: page.locator('.vfxe-head', { hasText: name }) });
  const port = (name, side, label) => centre(card(name).locator(`.vfxe-${side} .vfxe-port`, { hasText: label }).first());
  const place = async (query, name) => { await button('Add node').tap(); await field('Find a node').fill(query); await root.locator('.vfxe-results').getByRole('button', { name, exact: true }).tap(); };
  const visible = async () => { await root.locator('.vfxe-board').evaluate(e => e.scrollIntoView({ block: 'end' })); await page.waitForTimeout(100); };
  const fit = async () => { await button('Fit').tap(); await visible(); };
  await place('particle', 'Particle'); await place('curve', 'Curve'); await place('set size', 'Set size'); await place('mix', 'Mix');
  assert.equal((await graph()).nodes.length, 4);
  await fit();
  const boardBox = await root.locator('.vfxe-board').boundingBox();
  assert.ok(boardBox.y >= 0 && boardBox.y + boardBox.height < 845, 'the whole board fits the screen');
  const tapAt = async p => page.touchscreen.tap(...await p);
  // Small sockets zoom in on the first tap; zoomed in they are 44 px. A half-made wire survives fitting and zooming.
  const tapPort = async (...where) => {
    await fit(); await tapAt(port(...where));
    const b = await card(where[0]).locator(`.vfxe-${where[1]} .vfxe-port`, { hasText: where[2] }).first().boundingBox();
    assert.ok(b.height >= 44 && b.width >= 44, 'sockets are 44 px when they act');
    await tapAt(port(...where));
  };
  const wire = async (a, b) => { await tapPort(...a); await tapPort(...b); await fit(); };
  await wire(['Particle', 'outs', 'age01'], ['Curve', 'ins', 't']);
  await swipe(await port('Curve', 'outs', 'out'), await port('Set size', 'ins', 'value'));
  assert.deepEqual((await graph()).edges, [{ from: ['n1', 'age01'], to: ['n2', 't'] }, { from: ['n2', 'out'], to: ['n3', 'value'] }]);
  await wire(['Particle', 'outs', 'velocity'], ['Curve', 'ins', 't']);
  assert.match(await status(), /vec3 does not fit float/); assert.equal((await graph()).edges.length, 2);
  await healthy('nodes');
  // A type change breaks a wire: the card, the list below the board and a tap on it all show where.
  await wire(['Particle', 'outs', 'size'], ['Mix', 'ins', 'a']);
  await swipe(await port('Mix', 'outs', 'out'), await port('Set size', 'ins', 'value'));
  await card('Mix').locator('.vfxe-head').tap();
  await field('Type').selectOption('Vec3');
  assert.ok(await card('Set size').evaluate(e => e.classList.contains('vfxe-bad')), 'the node with the bad wire is marked');
  await root.locator('.vfxe-problems button').first().tap();
  assert.ok(await card('Set size').evaluate(e => e.classList.contains('vfxe-on')));
  if (shots) await root.screenshot({ path: path.join(shots, 'node-error.png') });
  await button('Undo').tap(); await button('Undo').tap(); await button('Undo').tap();
  assert.equal(await root.locator('.vfxe-bad').count(), 0); assert.equal((await graph()).edges.length, 2);
  await fit();
  // One finger pans, two pinch, and neither edits or scrolls the page.
  const still = await graph(), scroll = await page.evaluate(() => scrollY), box = await root.locator('.vfxe-board').boundingBox();
  const zoom = async () => parseFloat(await root.locator('.vfxe-zoom').textContent()), x0 = (await centre(card('Curve')))[0], z0 = await zoom();
  await swipe([box.x + 8, box.y + 8], [box.x + 68, box.y + 48]);
  assert.ok(Math.abs((await centre(card('Curve')))[0] - x0 - 60) < 2, 'pan follows the finger');
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  await touch('touchStart', [cx - 30, cy]); await touch('touchStart', [cx - 30, cy], [cx + 30, cy]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [cx - 30 - i * 8, cy], [cx + 30 + i * 8, cy]); await page.waitForTimeout(16); }
  await page.waitForTimeout(60); await touch('touchEnd');
  assert.ok(await zoom() > z0 * 1.5, 'pinch zooms');
  assert.deepEqual(await graph(), still); assert.equal(await page.evaluate(() => scrollY), scroll);
  await fit();
  await swipe(await centre(card('Mix').locator('.vfxe-head')), [box.x + 60, box.y + box.height - 40]);
  assert.notDeepEqual((await graph()).nodes[3], still.nodes[3], 'a card moves'); await button('Undo').tap(); assert.deepEqual(await graph(), still);
  // Several at once
  await fit(); await button('Select several').tap();
  await card('Particle').locator('.vfxe-head').tap(); await card('Curve').locator('.vfxe-head').tap();
  assert.equal(await root.locator('.vfxe-card.vfxe-on').count(), 3, 'the added node stays selected and two join it');
  await card('Mix').locator('.vfxe-head').tap(); assert.equal(await root.locator('.vfxe-card.vfxe-on').count(), 2);
  await button('Copy').tap(); assert.equal((await graph()).nodes.length, 6); assert.equal((await graph()).edges.length, 3);
  await button('Undo').tap(); await button('Redo').tap(); await button('Undo').tap(); assert.deepEqual(await graph(), still);
  await button('Select several').tap();

  // ---- subgraphs ----
  if (await button('Make subgraph').isVisible()) {
    await fit(); await card('Curve').locator('.vfxe-head').tap(); await button('Make subgraph').tap();
    let g = await graph();
    assert.deepEqual([g.nodes.length, Object.keys(g.subgraphs), g.edges.length], [4, ['group'], 2]);
    await healthy('subgraph-call');
    await button('Open group').tap(); assert.equal(await root.locator('.vfxe-card').count(), 3);
    await place('function', 'Function');
    assert.equal((await graph()).subgraphs.group.nodes.length, 4); assert.equal((await graph()).nodes.length, 4);
    await fit(); await swipe(await port('Curve', 'outs', 'out'), await port('Function', 'ins', 'x')); await swipe(await port('Function', 'outs', 'out'), await port('(output)', 'ins', 'value'));
    assert.equal((await graph()).subgraphs.group.edges.length, 3);
    await type('Subgraph name', 'grow'); await healthy('subgraph-inside');
    await button('Back to main graph').tap(); g = await graph();
    assert.deepEqual(Object.keys(g.subgraphs), ['grow']); assert.equal(g.nodes.find(n => n.type === 'subgraph').params.graph, 'grow');
    await place('grow', 'grow'); assert.equal((await graph()).nodes.length, 5); await button('Undo').tap();
  } else console.log('No collapse function in this build: subgraph steps skipped.');

  // ---- parameters ----
  await button('Effect').tap(); await button('Add parameter').tap(); await type('Parameter name', 'heat'); await type('Value in this effect value', .5);
  await button('Add its node to Emitter 1').tap(); await type('Most', 4); await type('Value in this effect value', 3);
  let a = await asset();
  assert.deepEqual([a.parameters[0].id, a.parameters[0].value], ['heat', 3]); assert.equal(a.emitters[0].graph.nodes.at(-1).params.max, 4);
  await field('Kind').selectOption('Colour'); await healthy('effect'); await button('Undo').tap();

  // ---- timeline ----
  await button('Timeline').tap(); await button('Add track').tap(); await field('Setting').selectOption('Particles per second'); await button('Add key').tap();
  const plot = shown.locator('.vfxe-plot'); await plot.scrollIntoViewIfNeeded();
  const [kx, ky] = await centre(plot.locator('.vfxe-dot').nth(1)), was = (await asset()).timeline.tracks[0].keys[1].time;
  await swipe([kx, ky], [kx + 50, ky]);
  a = await asset(); assert.ok(a.timeline.tracks[0].keys[1].time > was + .4, 'a key drags'); assert.equal(await field('Key').inputValue(), 'Key 2', 'and stays chosen');
  await type('Particles per second', 200); await field('Move to the next key').selectOption('Slow end');
  await tapAt(centre(plot.locator('.vfxe-dot').nth(0))); assert.equal(await field('Key').inputValue(), 'Key 1');
  await button('Add trigger').tap(); await field('When').selectOption('On a named event'); await type('Event name', 'hit');
  a = await asset(); assert.deepEqual(a.timeline.tracks[0].keys[1].ease, [0, 0, .58, 1]); assert.equal(a.timeline.tracks[0].keys[1].value, 200); assert.equal(a.timeline.triggers[0].event, 'hit');
  await healthy('timeline');

  // ---- colliders, materials, volumes ----
  await button('Colliders').tap(); await button('Add ground').tap(); await button('Add sphere').tap(); await type('Radius (m)', .8); await field('Shape').selectOption('Box'); await healthy('colliders');
  assert.deepEqual((await asset()).colliders.map(c => c.type), ['plane', 'box']);
  await button('Emitters').tap(); await root.locator('summary', { hasText: /^Collision/ }).tap(); await field('Collide with the scene').tap(); await healthy('emitters');
  await button('Materials').tap(); await button('Add material').tap(); await field('Animate the picture').tap(); await button('Use for Emitter 1').tap(); await healthy('materials');
  if (process.env.SHEET && await root.locator('summary', { hasText: 'Import a sprite sheet' }).count()) {
    await root.locator('summary', { hasText: 'Import a sprite sheet' }).tap(); await field('Picture file (PNG, JPEG or WebP)').setInputFiles(process.env.SHEET);
    await type('Sheet rows', 3); await button('Import').tap(); await root.getByText(/cannot be split evenly/).waitFor();
    await type('Sheet rows', 2); await type('Licence or source', 'test'); await button('Import').tap(); await field('Delete Balls').or(root.locator('.vfxe-name', { hasText: 'balls' })).first().waitFor();
    await button('Use for Emitter 1').tap(); await healthy('sheet');
    a = await asset(); assert.deepEqual([a.materials.length, a.materials[1].texture.type, a.emitters[0].render.material], [2, 'sheet', a.materials[1].id]);
    // Save, parse and load the project the way the app does.
    const saved = await page.evaluate(async () => {
      const [host, core] = await Promise.all([import('./js/vfx-host.mjs'), import('./js/project-core.mjs')]);
      if (!host.vfxSheets) return null;
      const workspace = { vfx: host.vfxAsset(), vfxSheets: host.vfxSheets(), position: [0, 1, 2], target: [0, 0, 0] };
      const text = core.serializeProject(core.createProject({ name: 'x', script: '# x', workspace })), back = core.parseProject(text);
      await host.loadVfx(null); const empty = host.vfxSheets().length;
      await host.loadVfx(back.workspace.vfx, back.workspace.vfxSheets);
      return { empty, count: host.vfxSheets().length, same: JSON.stringify(host.vfxSheets()) === JSON.stringify(workspace.vfxSheets) };
    });
    assert.deepEqual(saved, { empty: 0, count: 1, same: true });
    await button('Materials').tap(); await root.locator('.vfxe-name', { hasText: 'balls' }).tap(); assert.equal(await field('Picture').locator('option:checked').textContent(), 'Sheet: balls'); await healthy('sheet-loaded');
    if (shots) { await page.waitForTimeout(1500); await page.locator('#viewport-canvas').screenshot({ path: path.join(shots, 'sheet-view.png') }); }
  } else console.log('Sprite-sheet steps skipped.');
  await button('Volumes').tap(); await button('Add fog').tap(); await field('Kind').selectOption('Explosion'); await root.locator('summary', { hasText: 'Blasts' }).tap(); await button('Add blast').tap(); await healthy('volumes');
  assert.deepEqual((await asset()).volumes[0].bursts, [0, 1]);
  assert.deepEqual(errors.filter(e => !e.includes("'frame-ancestors' is ignored")), []);
  console.log('App touch check passed at 390x844.');
} catch (error) {
  if (shots) await page.screenshot({ path: path.join(shots, 'failed.png') }).catch(() => {});
  console.log(await page.locator('#vfx-root .vfxe-status').textContent().catch(() => ''), '|', await page.locator('#vfx-status').textContent().catch(() => ''), errors);
  throw error;
} finally { await close(); }
