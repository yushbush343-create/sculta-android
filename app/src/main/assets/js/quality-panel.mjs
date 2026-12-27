import * as T from '../vendor/three/build/three.module.js';
import { surface, inventory, animation, stress, summary, compare, checkpoint, recover } from './quality.mjs';
import { preflight } from './preflight.mjs';
import { ROBLOX_LIMITS } from './roblox-optimize.mjs';
import { reviewCleanup, applyCleanup } from './ai-inspect.mjs';
import { prepare } from './quality-edit.mjs';
import { bytesToBase64, base64ToBytes } from './core.mjs';

async function revisions(key, write) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('sculta-quality', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('revisions');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const read = () =>
      new Promise((resolve, reject) => {
        const req = db.transaction('revisions').objectStore('revisions').get(key);
        req.onsuccess = () => resolve(req.result ?? new Map());
        req.onerror = () => reject(req.error);
      });
    const data = await read();
    if (!write) return base64ToBytes(await recover(data));
    const previous = data.get('current');
    await checkpoint(data, bytesToBase64(write));
    await new Promise((resolve, reject) => {
      const tx = db.transaction('revisions', 'readwrite'),
        store = tx.objectStore('revisions'),
        request = store.get(key);
      request.onsuccess = () => {
        if (request.result?.get('current') !== previous) tx.abort();
        else store.put(data, key);
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || Error('Checkpoint changed'));
    });
  } finally {
    db.close();
  }
}
async function inspectFile(v, kind, write) {
  const report = preflight(v, kind === 'glb' ? 'glb' : 'binaryfbx');
  if (report.errors.length) throw Error(report.errors.join(' '));
  const root = v.modelRoot,
    bytes = await write(kind),
    buffer =
      bytes instanceof ArrayBuffer
        ? bytes
        : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const manager = new T.LoadingManager().setURLModifier((url) => {
    if (!/^(blob:|data:)/.test(url)) throw Error('External link omitted');
    return url;
  });
  let model;
  if (kind === 'glb') {
    const { GLTFLoader } = await import('../vendor/three/examples/jsm/loaders/GLTFLoader.js');
    const result = await new GLTFLoader(manager).parseAsync(buffer, '');
    model = result.scene;
    model.animations = result.animations;
  } else {
    const { FBXLoader } = await import('../vendor/three/examples/jsm/loaders/FBXLoader.js');
    model = new FBXLoader(manager).parse(buffer, '');
  }
  try {
    if (root !== v.modelRoot) throw Error('Scene changed');
    return {
      format: kind,
      bytes: buffer.byteLength,
      ...compare(root, model, report.animations || [], model.animations),
      warnings: report.warnings,
      scope:
        'Mesh order, world matrices, joint and morph names, indexed UV corners, map metadata, five clip samples. Pixel values unverified.',
    };
  } finally {
    model.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [o.material].flat().filter(Boolean)) {
        for (const t of Object.values(m)) if (t?.isTexture) t.dispose();
        m.dispose();
      }
    });
  }
}
function roblox(root, category) {
  const issues = [],
    names = new Set(),
    objects = [];
  root.traverse((o) => objects.push(o));
  for (const m of objects.filter((o) => o.isMesh)) {
    const name = m.name || '#' + m.id,
      g = m.geometry,
      fail = (issue) => issues.push(name + ' — ' + issue);
    if (!m.name || names.has(name)) fail('Missing or duplicate name');
    names.add(name);
    const cap =
      category === 'layered' ? ROBLOX_LIMITS.maxTrianglesLayeredAccessory : ROBLOX_LIMITS.maxTrianglesPerMesh;
    if ((g.index || g.attributes.position).count / 3 > cap) fail('Triangle cap ' + cap);
    if (category === 'layered' && !/_(Inner|Outer)Cage$/.test(name))
      for (const k of ['_InnerCage', '_OuterCage'])
        if (!root.getObjectByName(name + k)) fail('Missing ' + name + k);
  }
  if (category !== 'general' && !objects.some((o) => /Attachment$/.test(o.name)))
    issues.push('No named attachment found');
  return issues;
}
function mark(v, m, vertices) {
  const data = [];
  m.updateWorldMatrix(true, false);
  for (const i of new Set(vertices.slice(0, 10000)))
    data.push(...m.getVertexPosition(i, new T.Vector3()).applyMatrix4(m.matrixWorld).toArray());
  if (!data.length) return;
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(data, 3));
  const dots = new T.Points(
    g,
    new T.PointsMaterial({
      color: 0xff4455,
      size: 7,
      sizeAttenuation: false,
      depthTest: false,
      transparent: true,
    }),
  );
  dots.renderOrder = 9999;
  v.scene.add(dots);
  const clear = () => {
    dots.removeFromParent();
    g.dispose();
    dots.material.dispose();
    clearTimeout(timer);
  };
  const timer = setTimeout(clear, 15000);
  return clear;
}
const compact = (r) =>
  Object.fromEntries(
    Object.entries(r).map(([k, x]) => [
      k,
      Array.isArray(x) && x.length > 12 ? { count: x.length, examples: x.slice(0, 12) } : x,
    ]),
  );
export function mountQuality({ host, write, restore, busy, changed }) {
  const panel = document.createElement('details');
  panel.id = 'quality';
  panel.innerHTML = `<summary>Quality dashboard</summary>
 <label>Delivery profile<select id="q-profile"><option value="general">General mesh</option><option value="layered">Layered accessory</option><option value="avatar">Avatar</option></select></label>
 <div><button id="q-scan">Scan scene</button><button id="q-pin">Pin baseline</button><button id="q-pose">Stress poses</button><button id="q-clear">Clear markers</button></div>
 <details><summary>Preview a repair</summary>
 <button id="q-clean">Review mesh cleanup</button>
 <label>Vertex IDs<input id="q-ids" placeholder="0-5,12"></label>
 <label>Body side<select id="q-side"><option value="any">Normalize only</option><option value="left">Left</option><option value="right">Right</option></select></label>
 <label>Locked bone IDs<input id="q-lock" placeholder="Optional"></label>
 <button id="q-weight">Preview weights</button>
 <label>Inner mesh<select id="q-body"></select></label>
 <label>Clearance<input type="number" min="0" step="any" value="0.001" id="q-gap"></label>
 <label>Search distance<input type="number" min="0" step="any" value="0.05" id="q-depth"></label>
 <button id="q-fit">Preview garment fit</button></details>
 <details><summary>Delivery and recovery</summary>
 <button id="q-glb">Compare GLB</button><button id="q-fbx">Compare FBX</button>
 <button id="q-save">Save checkpoint</button><button id="q-restore">Recover checkpoint</button></details>
 <div id="q-images"></div><div id="q-actions" hidden><button id="q-apply">Apply preview</button><button id="q-cancel">Cancel</button></div>
 <strong id="q-overview"></strong><pre id="q-output" role="status">Scan the scene to check export risks and inspect the selected mesh.</pre>`;
  document.getElementById('preflight').append(panel);
  const el = (k) => panel.querySelector('#q-' + k),
    val = (k) => el(k).value;
  let baseline,
    clear,
    plan,
    running = false;
  const reset = () => {
    plan?.candidate?.dispose();
    plan = null;
    el('actions').hidden = true;
    el('images').replaceChildren();
    clear?.();
    clear = null;
  };
  const run = async (id) => {
    const v = host.view(),
      root = v?.modelRoot,
      m = v?.selectedObject;
    if (id === 'apply') {
      if (!plan) throw Error('Preview first');
      if (plan.candidate) applyCleanup(host, plan);
      else plan.apply();
      changed();
      reset();
      return 'Applied. Use editor Undo to revert.';
    }
    reset();
    if (id === 'cancel' || id === 'clear') return 'Preview cleared. Scene unchanged.';
    const key = document.getElementById('project-name').value.trim() || 'Untitled';
    if (id === 'restore') {
      const bytes = await revisions(key);
      if (root !== host.view()?.modelRoot || busy()) throw Error('Scene changed');
      if (!confirm('Replace the current scene with the last intact checkpoint for ' + key + '?'))
        return 'Cancelled';
      await restore(bytes);
      return 'Checkpoint restored';
    }
    if (!root) throw Error('Build a scene first');
    if (id === 'save') {
      const bytes = await write('scultaproject');
      await revisions(key, bytes);
      return {
        project: key,
        bytes: bytes.length,
        scope: 'Two local revisions per project name. Linked external files are not embedded.',
      };
    }
    if (id === 'glb' || id === 'fbx') return inspectFile(v, id, write);
    if (id === 'pose') {
      if (v.animationPlaying || v.sculptStroke || v.paint || v.weights)
        throw Error('Pause playback and finish edits');
      const poses = stress(m);
      clear = mark(
        v,
        m,
        poses.flatMap((x) => [...(x.vertices || []), ...(x.contact?.vertices || [])]),
      );
      return poses;
    }
    if (id === 'clean') {
      plan = await reviewCleanup(host, { intent: 'Remove invalid triangles and unused vertices' });
      for (const image of [plan.reviewBefore, plan.reviewAfter])
        if (image) {
          const img = document.createElement('img');
          img.src = 'data:image/png;base64,' + bytesToBase64(image.bytes);
          img.alt = image === plan.reviewBefore ? 'Before' : 'Proposed';
          el('images').append(img);
        }
      el('actions').hidden = !plan.candidate;
      return {
        object: m.name,
        frames: 'Static copy only',
        bytes: plan.candidate?.attributes.position.array.byteLength,
        ...plan.summary,
      };
    }
    if (id === 'weight' || id === 'fit') {
      plan = prepare(v, {
        type: id,
        selection: val('ids'),
        region: val('side'),
        locks: val('lock'),
        body: id === 'fit' ? root.getObjectByProperty('uuid', val('body')) : null,
        gap: Number(val('gap')),
        depth: Number(val('depth')),
      });
      el('actions').hidden = false;
      clear = mark(
        v,
        m,
        plan.report.examples.map((x) => x.vertex),
      );
      return plan.report;
    }
    const started = performance.now(),
      assets = inventory(root),
      rows = [];
    const totals = { meshes: assets.length };
    for (const k of ['triangles', 'vertices', 'geometryBytes', 'mapBytes', 'rigBytes'])
      totals[k] = assets.reduce((n, a) => n + a[k], 0);

    const options = [];
    root.traverse((o) => {
      if (o.isMesh && o !== m) options.push(new Option(o.name || '#' + o.id, o.uuid));
    });
    el('body').replaceChildren(...options);
    for (const format of ['glb', 'binaryfbx', 'roblox']) {
      try {
        const { errors, warnings, animations = [] } = preflight(v, format);
        rows.push({ name: format, errors, warnings });
        if (format === 'roblox') errors.push(...roblox(root, val('profile')));
        if (format === 'glb') {
          const findings = animation(root, animations);
          rows.push({
            name: 'Animation',
            untested: !animations.length,
            warnings: findings.slice(0, 40),
            count: findings.length,
          });
        }
      } catch (e) {
        rows.push({ name: format, errors: [e.message] });
      }
    }
    if (m?.isMesh) {
      try {
        const s = surface(m),
          warnings = [],
          errors = [];
        for (const k of ['degenerate', 'nonmanifold', 'crossings']) if (s[k].length) errors.push(k);
        for (const k of [
          'borderRisk',
          'inverted',
          'slivers',
          'winding',
          'duplicates',
          'collapsed',
          'stretched',
          'flatUV',
          'badTangents',
          'overlaps',
        ])
          if (s[k].length) warnings.push(k);
        if (s.borderRisk.length)
          warnings.push('UV within two texels of a map edge. Check mip bleed or intentional wrapping.');
        if (!s.hasUV) warnings.push('No UV0');
        if (s.partial) warnings.push('Pair budget exhausted');
        rows.push({ name: m.name || 'Selection', warnings, errors, detail: compact(s) });
        const ids = [...s.poles, ...s.badTangents];
        for (const f of [
          ...s.degenerate,
          ...s.inverted,
          ...s.slivers,
          ...s.stretched,
          ...s.crossings.flat(),
          ...s.overlaps.flat(),
        ])
          for (let j = 0; j < 3; j++) ids.push(m.geometry.index?.getX(f * 3 + j) ?? f * 3 + j);
        clear = mark(v, m, ids);
      } catch (e) {
        rows.push({ name: 'Surface', errors: [e.message], untested: true });
      }
    } else rows.push({ name: 'Selected mesh', untested: true });
    rows.push({
      name: 'Texture sources',
      warnings: assets.filter((a) => a.maps.some((t) => t.missing)).map((a) => a.name),
    });
    for (const name of [
      'Pose penetration',
      'Physics',
      'External links',
      'Studio import',
      'Device performance',
    ])
      rows.push({ name, untested: true });
    const history = new Set();
    for (const stack of [v.editHistory, v.editRedoHistory, v.sculptUndoHistory, v.sculptRedoHistory])
      for (const entry of stack || [])
        for (const x of Object.values(entry)) if (ArrayBuffer.isView(x)) history.add(x.buffer);
    totals.directHistoryBytes = [...history].reduce((n, x) => n + x.byteLength, 0);
    if (id === 'pin') {
      baseline = { totals, assets };
      clear?.();
      return { pinned: totals };
    }
    const result = summary(rows),
      scanMs = performance.now() - started;
    const times = [];
    for (let i = 0; i < 6; i++) times.push(await new Promise((resolve) => requestAnimationFrame(resolve)));
    const delta =
      baseline && Object.fromEntries(Object.entries(totals).map(([k, n]) => [k, n - baseline.totals[k]]));
    const changes =
      baseline &&
      assets
        .flatMap((a, i) => {
          const before = baseline.assets[i];
          if (!before) return [{ added: a.name }];
          const fields = Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(before[k]));
          return fields.length ? [{ name: a.name, fields }] : [];
        })
        .concat(baseline.assets.slice(assets.length).map((a) => ({ removed: a.name })));
    return {
      changes,
      status: result.blocked ? 'BLOCKED' : 'Review warnings',
      ...result,
      scoreMeaning: 'Percent of tested categories without warnings. Blockers suppress score.',
      scanMs,
      frameIntervalMs: (times.at(-1) - times[0]) / 5,
      estimates:
        'Geometry and rig arrays per mesh, RGBA8 maps including mip estimate. Shared data counted per use. History only includes direct typed arrays. Object comparison uses traversal order. Frame interval includes browser scheduling.',
      totals,
      delta,
      rows,
      assets: assets.slice(0, 40),
    };
  };
  panel.addEventListener('input', reset);
  panel.addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    if (!button || running) return;
    if (busy()) {
      el('output').textContent = 'Finish the active operation first';
      return;
    }
    running = true;
    button.disabled = true;
    el('overview').textContent = '';
    el('output').textContent = 'Checking…';
    try {
      const result = await run(button.id.slice(2));
      if (result?.totals)
        el('overview').textContent =
          (result.blocked ? 'Blocked' : result.score + '% clear') +
          ' · ' +
          result.totals.triangles.toLocaleString() +
          ' triangles · ' +
          result.untested.length +
          ' untested';
      el('output').textContent = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
    } catch (error) {
      reset();
      el('output').textContent = error.message;
    } finally {
      running = false;
      button.disabled = false;
      el('output').scrollTop = 0;
    }
  });
  panel.addEventListener('toggle', () => {
    if (!panel.open) reset();
  });
}
