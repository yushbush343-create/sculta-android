import { frameProbe } from './gap18-performance.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {
  assetChanges,
  surface,
  inspectUV,
  bufferCosts,
  inventory,
  animation,
  stress,
  summary,
  compare,
  checkpoint,
  recover,
} from './quality.mjs';
import { preflight } from './preflight.mjs';
import { ROBLOX_LIMITS } from './roblox-optimize.mjs';
import { reviewCleanup, applyCleanup, captureReview } from './ai-inspect.mjs';
import { prepare, prepareRepair } from './quality-edit.mjs';
import { topology, bend, brief, briefBend } from './quality-topology.mjs';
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
    const { unpackProject } = await import('./project-core.mjs');
    const validate = (base64) => unpackProject(base64ToBytes(base64));
    const data = await read();
    if (!write) return base64ToBytes(await recover(data, validate));
    const previous = data.get('current');
    await checkpoint(data, bytesToBase64(write), validate);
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
  root.traverseVisible((o) => objects.push(o));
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
        if (!objects.some((o) => o.isMesh && o.name === name + k)) fail('Missing ' + name + k);
    if (category === 'layered' && /_(Inner|Outer)Cage$/.test(name) &&
        !objects.some((o) => o.isMesh && o.name === name.replace(/_(Inner|Outer)Cage$/, '')))
      fail('No matching accessory mesh');
  }
  if (category !== 'general' && !objects.some((o) => /Attachment$/.test(o.name)))
    issues.push('No named attachment found');
  return issues;
}
function mark(v, m, vertices, size = 7) {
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
      size,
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
// Segments are [from, to, color] in mesh space.
function overlay(v, m, segments) {
  m.updateWorldMatrix(true, false);
  const g = new T.BufferGeometry().setFromPoints(segments.flatMap(([a, b]) => [a, b])).applyMatrix4(m.matrixWorld);
  g.setAttribute('color', new T.Float32BufferAttribute(segments.flatMap(([, , c]) => [c, c].flatMap((x) => new T.Color(x).toArray())), 3));
  const lines = new T.LineSegments(g, new T.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.85 }));
  lines.renderOrder = 9998;
  v.scene.add(lines);
  return () => {
    lines.removeFromParent();
    g.dispose();
    lines.material.dispose();
  };
}
const compact = (r) =>
  Object.fromEntries(
    Object.entries(r).map(([k, x]) => [
      k,
      Array.isArray(x) && x.length > 12 ? { count: x.length, examples: x.slice(0, 12) } : x,
    ]),
  );
export function mountQuality({ host, links = () => null, write, savePortable, restore, busy, changed }) {
  const panel = document.createElement('details');
  panel.id = 'quality';
  panel.innerHTML = `<summary>Quality dashboard</summary>
 <label>Delivery profile<select id="q-profile"><option value="general">General mesh</option><option value="layered">Layered accessory</option><option value="avatar">Avatar</option></select></label>
 <div id="q-links" hidden><label>Studio findings<select id="q-issues"></select></label>
 <button id="q-locate">Select affected mesh</button></div>
 <div><button id="q-scan">Scan scene</button><button id="q-pin">Pin baseline</button><button id="q-pose">Stress poses</button><button id="q-clear">Clear markers</button></div>
 <details><summary>Preview a repair</summary>
 <button id="q-mend">Repair this mesh</button>
 <button id="q-clean">Review mesh cleanup</button>
 <label>Vertex IDs<input id="q-ids" placeholder="0-5,12"></label>
 <label>Body side<select id="q-side"><option value="any">Normalize only</option><option value="left">Left</option><option value="right">Right</option></select></label>
 <label>Locked bone IDs<input id="q-lock" placeholder="Optional"></label>
 <button id="q-weight">Preview weights</button>
 <label>Inner mesh<select id="q-body"></select></label>
 <label>Clearance<input type="number" min="0" step="any" value="0.001" id="q-gap"></label>
 <label>Search distance<input type="number" min="0" step="any" value="0.05" id="q-depth"></label>
 <button id="q-fit">Preview garment fit</button></details>
 <details><summary>Edge flow and bending</summary>
 <button id="q-flow">Show edge flow</button>
 <label>Pose<select id="q-bend-pose">${['Squat', 'Shoulder lift', 'Elbow bend', 'Wrist twist', 'Neck turn', 'Walk'].map((x) => `<option>${x}</option>`).join('')}</select></label>
 <button id="q-bend">Compare neutral and bent</button>
 <p>Edge flow: green lines are joint loops, cyan lines show equal parent and child weights on triangle meshes, red dots are poles. Bent: gray is neutral, blue is bent, red is stretched, yellow is squashed.</p></details>
 <details><summary>Delivery and recovery</summary>
 <button id="q-glb">Compare GLB</button><button id="q-fbx">Compare FBX</button>
 <button id="q-portable">Export project with media</button>
 <button id="q-depends">Check linked files</button>
 <p>Export project with media holds the scene, sequence media with proxies, imported mesh resources and linked projects, up to 25 MiB. Opened simulation caches and the origin of library copies stay separate. Files with mesh resources or linked projects need this version or later.</p>
 <button id="q-save">Save checkpoint</button><button id="q-restore">Recover checkpoint</button></details>
 <div id="q-images"></div><div id="q-actions" hidden><button id="q-apply">Apply preview</button><button id="q-cancel">Cancel</button></div>
 <details><summary>UV and texture diagnostics</summary>
 <label>UV channel<select id="q-channel"><option>0</option><option>1</option><option>2</option><option>3</option></select></label>
 <label>Highlight<select id="q-uv-mode">
 <option value="mirrored">Mirrored orientation</option><option value="flatUV">Flattened</option>
 <option value="overlaps">Overlapping</option><option value="stretched">Stretched</option>
 <option value="densityOutliers">Density outside ½–2× median</option><option value="bleed">Close charts</option>
 <option value="borderRisk">Near map border</option><option value="badTangents">Invalid tangents</option>
 </select></label><button id="q-uv">Inspect UVs</button>
 <p>Red points mark the chosen finding. Mirrors can be intentional. Spacing uses two texels of the smallest mipmapped map before texture transforms.</p></details>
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
    plan?.dispose?.();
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
    if (id === 'depends') {
      const { mediaDependencies } = await import('./quality-portable.mjs');
      const { openProductionMediaStore } = await import('./production-media-store.mjs');
      const raw = await write('scultaproject'), store = await openProductionMediaStore();
      let files;
      try { files = [...await mediaDependencies(raw, store), ...(await links()?.dependencies(raw) ?? [])]; } finally { store.close(); }
      const faults = files.filter((f) => f.status !== 'available');
      return { status: faults.length ? 'BLOCKED: reimport or relink the faulty files' : 'All linked files are on this device', files };
    }
    if (id === 'portable') {
      const { packPortable } = await import('./quality-portable.mjs');
      const { openProductionMediaStore } = await import('./production-media-store.mjs');
      const raw = await write('scultaproject');
      const store = await openProductionMediaStore();
      try {
        const data = await packPortable(raw, store, await links()?.collect(raw));
        if (root !== host.view()?.modelRoot || busy()) throw Error('Scene changed');
        await savePortable(key + '-portable.scultaproject', data);
        return { bytes: data.length, projectBytes: raw.length, status: 'Save requested' };
      } finally { store.close(); }
    }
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
    if (id === 'locate') {
      const target = root.getObjectByProperty('uuid', val('issues'));
      if (!target?.isMesh) throw Error('Scan the current scene again');
      v.selectObject(target.id);
      return el('issues').selectedOptions[0].textContent;
    }
    if (id === 'uv') {
      if (!m?.isMesh) throw Error('Select a mesh first');
      const report = inspectUV(m, Number(val('channel'))), mode = val('uv-mode');
      const vertices = mode === 'badTangents' ? report.badTangents :
        report[mode].flat().flatMap((face) => [0, 1, 2].map((j) =>
          m.geometry.index?.getX(face * 3 + j) ?? face * 3 + j));
      clear = mark(v, m, vertices);
      return { mode, marked: new Set(vertices.slice(0, 10000)).size, limited: vertices.length > 10000, ...compact(report) };
    }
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
    if (id === 'flow') {
      if (!m?.isMesh) throw Error('Select a mesh first');
      const t = topology(m),
        at = (i) => m.getVertexPosition(i, new T.Vector3());
      const loops = overlay(
        v,
        m,
        t.joints.flatMap((j) => [
          ...j.loops.flatMap((l) => l.map((a, i) => [at(a), at(l[(i + 1) % l.length]), 0x22dd77])),
          ...j.transition.map(([a, b]) => [a, b, 0x00ddff]),
        ]),
      );
      const dots = mark(v, m, t.poles.map((x) => x.vertex), 2);
      clear = () => {
        loops();
        dots?.();
      };
      return brief(t);
    }
    if (id === 'bend') {
      if (v.animationPlaying) throw Error('Pause playback first');
      const b = bend(m, val('bend-pose')),
        color = { 0: 0x55aaff, 1: 0xff4455, [-1]: 0xffcc33 };
      clear = overlay(v, m, [
        ...b.lines.map(([i, j]) => [b.rest[i], b.rest[j], 0x777777]),
        ...b.lines.map(([i, j, s]) => [b.posed[i], b.posed[j], color[s]]),
      ]);
      return briefBend(b);
    }
    if (id === 'mend') {
      plan = prepareRepair(v);
      if (!plan.report.changed) return plan.report;
      for (const geometry of [m.geometry, plan.copy]) {
        const image = await captureReview(host, { expectedMesh: m, geometry, size: 128 }),
          img = document.createElement('img');
        img.src = 'data:image/png;base64,' + bytesToBase64(image.bytes);
        img.alt = geometry === m.geometry ? 'Before' : 'Proposed';
        el('images').append(img);
      }
      el('actions').hidden = false;
      return plan.report;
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
      assets = inventory(root, true),
      rows = [];
    const totals = { meshes: assets.length };
    for (const k of ['triangles', 'vertices', 'geometryBytes', 'mapBytes', 'rigBytes'])
      totals[k] = assets.reduce((n, a) => n + a[k], 0);

    const options = [];
    root.traverse((o) => {
      if (o.isMesh && o !== m) options.push(new Option(o.name || '#' + o.id, o.uuid));
    });
    el('body').replaceChildren(...options);
    el('links').hidden = true;
    el('issues').replaceChildren();
    for (const format of ['glb', 'binaryfbx', 'roblox']) {
      try {
        const { errors, warnings, animations = [] } = preflight(v, format);
        rows.push({ name: format, errors, warnings });
        if (format === 'roblox') {
          errors.push(...roblox(root, val('profile')));
          const findings = new Map();
          for (const message of [...errors, ...warnings]) {
            const sep = message.indexOf(' — ');
            if (sep < 0) continue;
            const label = message.slice(0, sep);
            if (!findings.has(label)) findings.set(label, []);
            findings.get(label).push(message);
          }
          root.traverseVisible((o) => {
            if (!o.isMesh) return;
            const messages = findings.get(o.name || '#' + o.id);
            if (messages) el('issues').add(new Option(messages.join(' · '), o.uuid));
          });
          el('links').hidden = !el('issues').length;
        }
        if (format === 'glb') {
          const findings = animation(root, animations);
          rows.push({
            name: 'Animation',
            partial: true,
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
        for (const k of ['degenerate', 'nonmanifold', 'crossings', 'coplanar']) if (s[k].length) errors.push(k);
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
        rows.push({ name: m.name || 'Selection', warnings, errors, partial: s.partial, detail: compact(s) });
        const ids = [...s.poles, ...s.badTangents];
        for (const f of [
          ...s.degenerate,
          ...s.inverted,
          ...s.slivers,
          ...s.stretched,
          ...s.crossings.flat(),
          ...s.coplanar.flat(),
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
      partial: true,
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
    const resident = bufferCosts(v);
    const result = summary(rows),
      scanMs = performance.now() - started;
    const times = [], probe = frameProbe();
    v.qualityFrameProbe = probe;
    try {
      for (let i = 0; i < 12; i++) {
        times.push(await new Promise((resolve) => requestAnimationFrame(resolve)));
        if (times.length >= 6 && probe.report().frames >= 2) break;
      }
    } finally {
      if (v.qualityFrameProbe === probe) delete v.qualityFrameProbe;
    }
    if (root !== host.view()?.modelRoot) throw Error('Scene changed during sampling');
    const { frameCost } = await import('./frame-cost.mjs');
    const cost = await frameCost(v, { still: () => root === host.view()?.modelRoot && !busy() });
    const delta =
      baseline && Object.fromEntries(Object.entries(totals).map(([k, n]) => [k, n - baseline.totals[k]]));
    const changes = baseline && assetChanges(baseline.assets, assets);
    const unhashed = assets.filter((a) => a.geometryFingerprint === null).map((a) => a.name);
    return {
      changes,
      unhashed,
      status: result.blocked ? 'BLOCKED' : 'Review warnings',
      ...result,
      scoreMeaning: 'Percent of tested categories without warnings. Blockers suppress score.',
      scanMs,
      frameCost: cost,
      resident,
      submittedFrames: v.frameDiagnostics?.report() ?? null,
      drawCalls: v.renderer?.info?.render?.calls ?? null,
      memoryScope: "Unique CPU backing bytes, including studio environment, contact and shadow data. Scan timings measure inspection only. GPU residency and per-pass times unverified.",
      cpuFrames: probe.report(),
      timingScope: 'CPU frame stages only. Submission includes renderer work and driver waits. No GPU pass attribution.',
      frameIntervalMs: (times.at(-1) - times[0]) / (times.length - 1),
      estimates:
        'Geometry and rig arrays per mesh, RGBA8 maps including mip estimate. Shared data counted per use. History only includes direct typed arrays. Object comparison uses live IDs. Geometry fingerprints stop at 16 MiB and are change hints only. Frame interval includes browser scheduling.',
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
