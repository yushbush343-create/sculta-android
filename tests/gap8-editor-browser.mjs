// Manual touch check, not part of `npm test`: node tests/gap8-editor-browser.mjs [screenshot-folder]
// Needs Playwright (PLAYWRIGHT=/path/to/playwright) and Chromium (CHROMIUM=/path/to/binary, or Playwright's own). Uses the app's own CSP and styles with a stub host.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const assets = path.resolve(import.meta.dirname, '../app/src/main/assets'), shots = process.argv[2];
const csp = (await readFile(assets + '/index.html?workspace=all', 'utf8')).match(/Content-Security-Policy" content="([^"]+)"/)[1].replace(/; frame-ancestors [^;]+/, '');
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${csp}"><link rel="icon" href="data:,"><link rel="stylesheet" href="./styles.css"><link rel="stylesheet" href="./vfx-editor.css"><main id="root"></main><script type="module" src="./host.mjs"></script></html>`;
const host = `import { mountVfxEditor } from './js/vfx-editor.mjs';
import { normalizeAsset } from './js/vfx-contract.mjs';
const w = window; w.sets = []; w.previews = 0; w.saved = null; w.refuse = false;
w.asset = normalizeAsset({ id: 'fx', name: '<img src=x onerror=alert(1)>', emitters: [{ id: 'a', name: '<b>Sparks</b>' }] });
const NODE_TYPES = {
  number: { label: 'Number', category: 'Input', outputs: [{ name: 'out', type: 'float' }], params: { value: { type: 'float', default: 1, min: 0, max: 5 } } },
  add: { label: 'Add', category: 'Math', inputs: [{ name: 'a', type: 'float' }, { name: 'b', type: 'float' }], outputs: [{ name: 'out', type: 'float' }] },
  output: { label: 'Output', category: 'Output', inputs: [{ name: 'size', type: 'float' }, { name: 'color', type: 'vec3' }] } };
const validate = g => g.nodes.filter(n => n.type === 'add' && !g.edges.some(e => e.to[0] === n.id && e.to[1] === 'b')).map(n => ({ nodeId: n.id, code: 'input', message: 'Input b is empty.' }));
w.editor = mountVfxEditor(document.getElementById('root'), { getAsset: () => w.asset, setAsset(a, label) { if (w.refuse) throw Error('disk full'); w.asset = a; w.sets.push(label); w.editor?.refresh(); },
  NODE_TYPES, validate, onPreview() { w.previews++; }, onSave: a => { w.saved = a; },
  listPresets: async () => [{ id: 'fire', name: 'Fire' }], getPreset: async () => ({ id: 'fire', emitters: [{ id: 'a', name: 'Flame' }] }) });`;
const types = { '.css': 'text/css', '.mjs': 'text/javascript' };
const server = createServer(async (q, r) => {
  const name = q.url.slice(1);
  try {
    const body = name === '' ? html : name === 'host.mjs' ? host : await readFile(path.join(assets, path.normalize('/' + name)));
    r.writeHead(200, { 'content-type': types[path.extname(name)] ?? 'text/html' }).end(body);
  } catch { r.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(ok => server.once('listening', ok));
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, args: ['--no-sandbox'] } : { channel: 'chromium' });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage(), problems = [];
  page.setDefaultTimeout(5000);
  page.on('console', m => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', e => problems.push(String(e)));
  page.on('dialog', d => { problems.push('dialog'); d.dismiss(); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const cdp = await context.newCDPSession(page);
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (from, to) => {
    await touch('touchStart', from);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [0, 1].map(k => from[k] + (to[k] - from[k]) * i / 6)); await page.waitForTimeout(16); }
    await page.waitForTimeout(60); await touch('touchEnd'); // slow like a finger, or Chromium takes the next tap as stopping a fling
  };
  const asset = () => page.evaluate(() => window.asset), graph = async () => (await asset()).emitters[0].graph;
  const button = name => page.getByRole('button', { name, exact: true });
  const centre = async locator => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const checkSizes = async label => {
    const small = await page.evaluate(() => [...document.querySelectorAll('.vfxe :is(button,select,summary,input:not([type=checkbox]),label.vfxe-check)')].filter(e => e.offsetWidth && !e.closest('.vfxe-world'))
      .map(e => [e.textContent || e.ariaLabel, e.offsetWidth, e.offsetHeight]).filter(([, w, h]) => w < 44 || h < 44));
    assert.deepEqual(small, [], label + ': 44 px targets');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label + ': no sideways scroll');
  };
  const shot = name => shots && page.screenshot({ path: path.join(shots, name + '.png') });

  // Emitter list and inspector
  await button('Emitters').tap(); await button('Add emitter').tap();
  assert.equal((await asset()).emitters.length, 2);
  await page.getByRole('button', { name: 'Delete Emitter 1' }).tap();
  await page.getByLabel('Particles per second').fill('120');
  await button('Add burst').tap(); // the tap that ends typing must still count
  let e = (await asset()).emitters[0];
  assert.equal(e.spawn.rate, 120); assert.equal(e.spawn.bursts.length, 1);
  await page.getByLabel('Shape', { exact: true }).selectOption('Box');
  await page.getByLabel('Half size (m) X').fill('2'); await page.keyboard.press('Tab');
  await page.locator('summary', { hasText: 'Change over life' }).tap();
  const curve = page.getByRole('group', { name: 'Size over life' });
  await curve.getByRole('button', { name: 'Add point' }).tap();
  const dot = curve.locator('.vfxe-dot').nth(1); await dot.scrollIntoViewIfNeeded();
  const [dx, dy] = await centre(dot), seen = await page.evaluate(() => window.previews);
  await swipe([dx, dy], [dx + 60, dy + 30]);
  e = (await asset()).emitters[0];
  assert.equal(e.shape.extent[0], 2); assert.ok(e.over.size[1][0] > .6 && e.over.size[1][1] < 1, JSON.stringify(e.over.size));
  assert.ok(await page.evaluate(() => window.previews) > seen, 'dragging previews');
  await page.getByLabel('Colour over life colour', { exact: true }).fill('#ff0000');
  assert.deepEqual((await asset()).emitters[0].over.color[0], [0, 1, 0, 0]);
  await page.locator('summary', { hasText: 'Forces' }).tap(); await button('Add force').tap();
  await page.locator('summary', { hasText: /^Collision/ }).tap(); await page.getByText('Collide with the scene').tap();
  await page.locator('summary', { hasText: 'Render' }).tap(); await page.getByLabel('Draw as').selectOption('Trail');
  e = (await asset()).emitters[0];
  assert.equal(e.forces[0].vector[1], -9.81); assert.equal(e.collision.enabled, true); assert.equal(e.render.mode, 'trail');
  await checkSizes('emitters'); await shot('emitters');
  await page.evaluate(() => scrollTo(0, 0));
  await button('Add to effect').tap(); await page.waitForFunction(() => window.asset.emitters.length === 2);
  await button('Undo').tap(); assert.equal((await asset()).emitters.length, 1);
  await shot('top');

  // Graph: create, wire by tap and by drag, see errors, move, pinch, multi-select, undo
  await button('Nodes').tap();
  const place = async (query, name) => { await button('Add node').tap(); await page.getByLabel('Find a node').fill(query); await button(name).tap(); };
  await place('input', 'Number'); await place('math', 'Add'); await place('output', 'Output');
  assert.equal((await graph()).nodes.length, 3);
  const card = i => page.locator('.vfxe-card').nth(i), head = i => card(i).locator('.vfxe-head');
  const board = await page.locator('.vfxe-board').boundingBox();
  const drop = async (i, x, y) => { const [hx, hy] = await centre(head(i)); await swipe([hx, hy], [board.x + x, board.y + y]); };
  await drop(2, 280, 330); await drop(1, 190, 190); await drop(0, 100, 40);
  await button('Fit').tap();
  assert.equal(await page.locator('.vfxe-card.vfxe-bad').count(), 1);
  const port = async (i, side, n = 0) => centre(card(i).locator(side + ' .vfxe-port').nth(n));
  const tapAt = p => page.touchscreen.tap(...p);
  // A socket drawn below full size zooms in on the first tap and acts on the next.
  const tapPort = async (...where) => {
    await button('Fit').tap(); await tapAt(await port(...where));
    if (/Zoomed in/.test(await page.locator('.vfxe-status').textContent())) await tapAt(await port(...where));
  };
  await tapPort(0, '.vfxe-outs'); await tapPort(1, '.vfxe-ins', 1);
  assert.deepEqual((await graph()).edges, [{ from: ['n1', 'out'], to: ['n2', 'b'] }]);
  assert.equal(await page.locator('.vfxe-card.vfxe-bad').count(), 0);
  await button('Fit').tap(); await swipe(await port(1, '.vfxe-outs'), await port(2, '.vfxe-ins'));
  assert.equal((await graph()).edges.length, 2);
  await tapPort(0, '.vfxe-outs'); await tapPort(2, '.vfxe-ins', 1); await button('Fit').tap();
  assert.equal((await graph()).edges.length, 3, 'this stub validator accepts float to vec3');
  await checkSizes('nodes'); await shot('nodes');
  const zoom = () => page.locator('.vfxe-zoom').textContent().then(parseFloat), z0 = await zoom(), n0 = await graph();
  const [cx, cy] = [board.x + 195, board.y + 200];
  await touch('touchStart', [cx - 30, cy]); await touch('touchStart', [cx - 30, cy], [cx + 30, cy]);
  for (let i = 1; i <= 5; i++) { await touch('touchMove', [cx - 30 - i * 9, cy], [cx + 30 + i * 9, cy]); await page.waitForTimeout(16); }
  await page.waitForTimeout(60); await touch('touchEnd');
  assert.ok(await zoom() > z0 * 1.5, 'pinch zooms'); assert.deepEqual(await graph(), n0, 'pinch edits nothing');
  await button('Fit').tap();
  await button('Select several').tap();
  await swipe([board.x + 4, board.y + 4], [board.x + board.width - 4, board.y + board.height - 4]);
  assert.equal(await page.locator('.vfxe-card.vfxe-on').count(), 3, 'box select');
  await button('Copy').tap(); assert.equal((await graph()).nodes.length, 6); assert.equal((await graph()).edges.length, 6);
  await button('Delete').tap(); assert.equal((await graph()).nodes.length, 3);
  await button('Undo').tap(); await button('Undo').tap(); assert.deepEqual(await graph(), n0);
  await button('Redo').tap(); assert.equal((await graph()).nodes.length, 6); await button('Undo').tap();
  await button('Select several').tap();
  await head(0).tap(); await page.getByRole('spinbutton', { name: 'Value value' }).fill('3'); await page.keyboard.press('Tab');
  assert.equal((await graph()).nodes[0].params.value, 3);
  await shot('node-inspector');
  await page.getByRole('button', { name: /^Disconnect Number out → Add b/ }).tap();
  assert.equal((await graph()).edges.length, 2);


  // Keyboard / accessibility focus must not land on a clipped node.
  await button('Fit').tap();
  await page.locator('.vfxe-board').focus();
  for (let i = 0; i < 8; i++) await button('Zoom in').click();
  await page.keyboard.press('Tab'); // switch back to keyboard modality
  const target = card(2).locator('.vfxe-ins .vfxe-port').first();
  await target.focus();
  const inBoard = await target.evaluate(e => {
    const b = e.closest('.vfxe-board').getBoundingClientRect(), p = e.getBoundingClientRect();
    return p.x >= b.x && p.y >= b.y && p.right <= b.right && p.bottom <= b.bottom;
  });
  assert.ok(inBoard, 'a keyboard-focused port remains visible inside the graph board');
  await button('Fit').tap();

  // Android pause can arrive before the browser forwards a pointercancel.
  await button('Fit').tap();
  const beforePause = await graph();
  const pt = await centre(head(0));
  await touch('touchStart', pt);
  await touch('touchMove', [pt[0]+35,pt[1]+30]);
  await page.evaluate(()=>window.dispatchEvent(new Event('sculta-native-pause')));
  await touch('touchEnd');
  assert.deepEqual(await graph(),beforePause,'native pause cancels graph drag');
  await head(0).tap();
  await page.locator('.vfxe-board').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await graph()).nodes[0].x,beforePause.nodes[0].x+16);
  await button('Undo').tap();
  assert.deepEqual(await graph(),beforePause);

  // A refused save leaves editor and host agreeing
  const before = await asset();
  await page.evaluate(() => { window.refuse = true; }); await button('Undo').tap();
  assert.match(await page.locator('.vfxe-status').textContent(), /disk full/);
  await page.evaluate(() => { window.refuse = false; }); assert.deepEqual(await asset(), before);
  await button('Save').tap(); assert.deepEqual(await page.evaluate(() => window.saved), before);
  await button('Effect').tap(); assert.equal(await page.getByLabel('Effect name').inputValue(), '<img src=x onerror=alert(1)>'); await checkSizes('effect');
  await page.evaluate(() => window.editor.dispose()); assert.equal(await page.locator('.vfxe').count(), 0);
  assert.deepEqual(problems, []);
  console.log('Touch check passed at 390x844.');
} finally { await browser.close(); server.close(); }
