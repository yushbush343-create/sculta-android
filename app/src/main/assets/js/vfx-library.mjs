// Gap 8 effect library (G8.26): search, tags, favourites, user presets with revisions, packages, thumbnails.
// `storage` is injected and only needs getItem/setItem (localStorage in the app). Nothing here touches the DOM or network.
import { normalizeAsset, VFX_SCHEMA, rng, sampleCurve, sampleGradient } from './vfx-contract.mjs';
import { ALL_EFFECTS } from './vfx-catalogue.mjs';
import { inspectImage, SHEET_LIMITS, FRAME_ORDERS } from './vfx-assets.mjs';
import { MATERIAL_LIMITS } from './vfx-materials.mjs';

export const LIBRARY_KEY = 'sculta.vfx.library';
export const LIBRARY_VERSION = 1;
export const PACKAGE_SCHEMA = 'sculta.vfx-package';
export const PACKAGE_VERSION = 2;
const LIBRARY_SCHEMA = 'sculta.vfx-library';
const MAX_EFFECTS = 128, KEEP_REVISIONS = 5, MAX_PACKAGE = 16 * 1024 * 1024;
const PNG = /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/;

const issue = (code, message, path = '') => ({ code, path, message });
const texturesOf = asset => [...new Set(asset.materials.filter(m => m.texture?.type === 'sheet').map(m => String(m.texture.sheet)))];
const byId = list => new Map(list.map(p => [p.id, p]));

// The original file and import settings are one dependency. Do not re-encode an
// imported sheet; frame order, premultiplication and colour profile may matter.
function checkedSheet(record) {
  const o = record?.options, data = record?.data;
  const match = typeof data === 'string' && data.length <= MAX_PACKAGE &&
    /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  const whole = n => Number.isInteger(n) && n > 0 && n <= MATERIAL_LIMITS.grid;
  if (!match || !o || typeof o.id !== 'string' || !/^[A-Za-z0-9_.-]{1,48}$/.test(o.id) ||
      !whole(o.cols) || !whole(o.rows) || !Number.isInteger(o.frames) || o.frames < 1 || o.frames > Math.min(MATERIAL_LIMITS.frames, o.cols * o.rows) ||
      !Object.hasOwn(FRAME_ORDERS, o.order) || !['srgb','linear'].includes(o.colorSpace) ||
      !['straight','premultiplied'].includes(o.alpha) || !['alpha','additive','premultiplied'].includes(o.blend) ||
      (o.alpha === 'premultiplied' && o.blend !== 'premultiplied') || !Number.isFinite(o.fps) || o.fps < 0 || o.fps > 240)
    throw new RangeError('Invalid sprite sheet record.');
  let head;
  try { head = inspectImage(Uint8Array.from(atob(match[2]), c => c.charCodeAt(0))); } catch (e) { throw new RangeError('Invalid sprite sheet: ' + e.message); }
  if (head.format !== match[1] || head.animated || !head.width || !head.height ||
      Math.max(head.width, head.height) > SHEET_LIMITS.side || head.width % o.cols || head.height % o.rows)
    throw new RangeError('Invalid sprite sheet dimensions or format.');
  return structuredClone(record);
}
function dependencies(asset, list, required = false) {
  if (!Array.isArray(list)) throw new RangeError('Invalid sprite sheet list.');
  const needed = texturesOf(asset), results = [], ids = new Set();
  for (const raw of list) {
    if (!needed.includes(raw?.options?.id)) continue;
    const r = checkedSheet(raw), id = r.options.id;
    if (ids.has(id)) throw new RangeError('Duplicate sprite sheet: ' + id);
    ids.add(id); results.push(r);
  }
  if (required) for (const id of needed) if (!ids.has(id)) throw new RangeError('Missing sprite sheet: ' + id);
  return results;
}

// An effect is storable when it normalizes and its emitters only use materials it carries.
function checked(input) {
  const asset = normalizeAsset(input), materials = byId(asset.materials);
  for (const e of asset.emitters) {
    if (e.render.material && !materials.has(e.render.material)) throw new RangeError(`Emitter ${e.id} uses a missing material: ${e.render.material}.`);
  }
  return asset;
}

// Stored text -> state. Bad entries are kept in `unreadable` so a later save never deletes them.
function parseLibrary(raw) {
  const state = { effects: new Map(), favourites: new Set(), unreadable: [], diagnostics: [], damaged: false, newer: false };
  if (!raw) return state;
  let data;
  try { data = JSON.parse(raw); } catch { /* reported below */ }
  if (Array.isArray(data)) data = { schema: LIBRARY_SCHEMA, version: 0, effects: data.map(asset => ({ asset })) }; // version 0: a bare list of effects
  if (data?.schema !== LIBRARY_SCHEMA || !Array.isArray(data.effects)) {
    state.damaged = true;
    state.diagnostics.push(issue('storage-corrupt', 'The saved effect library could not be read. A copy is kept when you save again.'));
    return state;
  }
  if (!(data.version <= LIBRARY_VERSION)) {
    state.newer = true;
    state.diagnostics.push(issue('storage-newer', 'The saved effect library was made by a newer Sculta.'));
    return state;
  }
  data.effects.forEach((row, i) => {
    try {
      const asset = checked(row.asset), revision = Number.isInteger(row.revision) && row.revision > 0 ? row.revision : 1;
      if (state.effects.has(asset.id)) throw new RangeError(`Effect id ${asset.id} is stored twice.`);
      const history = (Array.isArray(row.history) ? row.history : []).filter(h => {
        try { const a = checked(h.asset); dependencies(a, h.sheets ?? []); return Number.isInteger(h.revision) && h.revision < revision; } catch { return false; }
      });
      state.effects.set(asset.id, { revision, asset, history, sheets: dependencies(asset, row.sheets ?? []) });
    } catch (e) {
      state.unreadable.push(row);
      state.diagnostics.push(issue('effect-invalid', e.message, `effects[${i}]`));
    }
  });
  for (const id of Array.isArray(data.favourites) ? data.favourites : []) if (typeof id === 'string') state.favourites.add(id);
  return state;
}

export function createVfxLibrary({ storage, presets = ALL_EFFECTS } = {}) {
  const builtin = byId(presets);
  let cachedRaw, cached;
  // Always start from storage, so two open libraries do not overwrite each other.
  function read() {
    const raw = storage.getItem(LIBRARY_KEY) ?? '';
    if (raw !== cachedRaw) { cached = parseLibrary(raw); cachedRaw = raw; }
    return cached;
  }
  function change(edit) {
    const old = read();
    if (old.newer) throw new Error('This effect library was made by a newer Sculta. Update the app to change it.');
    const next = { ...old, effects: new Map(old.effects), favourites: new Set(old.favourites) };
    const result = edit(next);
    if (next.effects.size > MAX_EFFECTS) throw new RangeError(`The library holds ${MAX_EFFECTS} effects. Remove one first.`);
    if (old.damaged) storage.setItem(LIBRARY_KEY + '.damaged', cachedRaw);
    storage.setItem(LIBRARY_KEY, JSON.stringify({ schema: LIBRARY_SCHEMA, version: LIBRARY_VERSION,
      favourites: [...next.favourites], effects: [...next.effects.values(), ...next.unreadable] }));
    return result;
  }
  const assetOf = (state, id) => {
    const found = builtin.get(id) ?? state.effects.get(id)?.asset;
    if (!found) throw new RangeError(`No effect called ${id}.`);
    return found;
  };
  const userOnly = id => { if (builtin.has(id)) throw new Error(`${id} is a built-in effect. Save a copy under another id.`); };
  const summary = (state, asset) => ({ id: asset.id, name: asset.name, tags: [...new Set(asset.tags.map(t => t.toLowerCase()))],
    source: builtin.has(asset.id) ? 'builtin' : 'user', revision: state.effects.get(asset.id)?.revision ?? 1, favourite: state.favourites.has(asset.id) });
  function put(state, asset, sheets = []) {
    userOnly(asset.id);
    const old = state.effects.get(asset.id);
    if (old && JSON.stringify(old.asset) === JSON.stringify(asset) && JSON.stringify(old.sheets) === JSON.stringify(sheets)) return summary(state, asset);
    state.effects.set(asset.id, { revision: (old?.revision ?? 0) + 1, asset, sheets,
      history: old ? [{ revision: old.revision, asset: old.asset, sheets: old.sheets }, ...old.history].slice(0, KEEP_REVISIONS) : [] });
    return summary(state, asset);
  }

  const library = {
    diagnostics: () => structuredClone(read().diagnostics),
    // Every word of `text` must appear in the id, name or tags; every entry of `tags` must match a tag.
    search({ text = '', tags = [], favourites = false, source } = {}) {
      const state = read(), words = text.toLowerCase().split(/\s+/).filter(Boolean), wanted = tags.map(t => t.toLowerCase());
      return [...builtin.values(), ...[...state.effects.values()].map(e => e.asset).filter(a => !builtin.has(a.id))]
        .map(a => summary(state, a))
        .filter(e => {
          const hay = [e.id, e.name, ...e.tags].join(' ').toLowerCase();
          return words.every(w => hay.includes(w)) && wanted.every(t => e.tags.includes(t)) && (!favourites || e.favourite) && (!source || e.source === source);
        });
    },
    tags: () => [...new Set(library.search().flatMap(e => e.tags))].sort(),
    get: id => structuredClone(assetOf(read(), id)),
    sheetRecords: id => { const state = read(); assetOf(state, id); return structuredClone(state.effects.get(id)?.sheets ?? []); },
    save(input, options = {}) {
      const asset = checked(input);
      return change(state => put(state, asset, dependencies(asset, options.sheets ?? state.effects.get(asset.id)?.sheets ?? [], Object.hasOwn(options, 'sheets'))));
    },
    remove(id) {
      userOnly(id);
      change(state => {
        assetOf(state, id);
        state.effects.delete(id);
        state.favourites.delete(id);
      });
    },
    setFavourite(id, on) {
      change(state => {
        assetOf(state, id);
        state.favourites[on ? 'add' : 'delete'](id);
      });
    },
    revisions(id) {
      const state = read(), e = state.effects.get(id);
      if (!e) { assetOf(state, id); return []; }
      return [e, ...e.history].map(r => ({ revision: r.revision, name: r.asset.name }));
    },
    restore(id, revision) {
      return change(state => {
        const old = state.effects.get(id)?.history.find(h => h.revision === revision);
        if (!old) throw new RangeError(`Revision ${revision} of ${id} is not stored.`);
        return put(state, checked(old.asset), old.sheets ?? []);
      });
    },
    thumbnail: id => vfxThumbnail(assetOf(read(), id)),

    // textures: {id: PNG data URL} for materials that use an imported sprite sheet (texture {type: 'sheet', sheet: id}). Everything else already travels inside the effect.
    exportPackage(ids, { textures = {} } = {}) {
      const state = read(), effects = ids.map(id => assetOf(state, id));
      const entries = effects.map(asset => ({ effect: asset.id, sheets: state.effects.get(asset.id)?.sheets ?? [] }));
      const needed = [...new Set(effects.flatMap((asset, i) => texturesOf(asset).filter(id => !entries[i].sheets.some(r => r.options.id === id))))];
      for (const id of needed) if (!Object.hasOwn(textures, id) || !PNG.test(textures[id])) throw new Error(`Texture ${id} is missing or is not a PNG.`);
      const text = JSON.stringify({ schema: PACKAGE_SCHEMA, version: PACKAGE_VERSION, effects,
        dependencies: { textures: needed.map(id => ({ id, data: textures[id] })), sheets: entries.filter(e => e.sheets.length) } });
      if (text.length > MAX_PACKAGE) throw new RangeError('This package is larger than 16 MiB. Export fewer effects.');
      return { text, name: `${ids.length === 1 ? ids[0] : 'effects'}.sculta-vfx.json` };
    },
    // Accepts package text or an object, or a single bare effect. Bad effects are reported and skipped; the rest import.
    // The caller stores the returned textures. Storage errors (a full device) throw and change nothing.
    importPackage(input, { onConflict = 'rename', hasTexture = () => false } = {}) {
      const out = { imported: [], textures: {}, diagnostics: [] };
      const stop = (code, message) => { out.diagnostics.push(issue(code, message)); return out; };
      let pkg = input;
      if (typeof input === 'string') {
        if (input.length > MAX_PACKAGE) return stop('package-size', 'This package is larger than 16 MiB.');
        try { pkg = JSON.parse(input); } catch (e) { return stop('package-json', `This file is not valid JSON: ${e.message}`); }
      }
      if (pkg?.schema === VFX_SCHEMA || (pkg && !pkg.schema && Array.isArray(pkg.emitters))) pkg = { schema: PACKAGE_SCHEMA, version: 0, effects: [pkg] };
      if (pkg?.schema !== PACKAGE_SCHEMA) return stop('package-schema', 'This is not a Sculta effect package.');
      if (!(pkg.version <= PACKAGE_VERSION)) return stop('package-newer', 'This package was made by a newer Sculta.');
      if (!Array.isArray(pkg.effects) || !pkg.effects.length || pkg.effects.length > MAX_EFFECTS) return stop('package-invalid', `A package holds 1 to ${MAX_EFFECTS} effects.`);

      const carried = new Map(), rows = pkg.dependencies?.textures;
      (Array.isArray(rows) ? rows : []).forEach((t, i) => {
        if (typeof t?.id === 'string' && typeof t.data === 'string' && PNG.test(t.data)) carried.set(t.id, t.data);
        else out.diagnostics.push(issue('texture-invalid', 'Textures must be PNG images stored in the package.', `dependencies.textures[${i}]`));
      });
      const packedSheets = new Map();
      for (const row of Array.isArray(pkg.dependencies?.sheets) ? pkg.dependencies.sheets : []) {
        try {
          if (typeof row?.effect !== 'string' || !Array.isArray(row.sheets) || packedSheets.has(row.effect)) throw new RangeError('Invalid sheet bundle.');
          packedSheets.set(row.effect, row.sheets.map(checkedSheet));
        } catch(e) { out.diagnostics.push(issue('texture-invalid', e.message, 'dependencies.sheets')); }
      }
      const ready = [];
      pkg.effects.forEach((row, i) => {
        const path = `effects[${i}]`;
        try {
          const asset = checked(row), sheets = dependencies(asset, packedSheets.get(asset.id) ?? []);
          for (const id of texturesOf(asset)) {
            if (!carried.has(id) || sheets.some(r => r.options.id === id)) continue;
            const m = asset.materials.find(m => m.texture?.sheet === id), f = m?.flipbook ?? {};
            const legacy = { data: carried.get(id), options: { id, name: id, cols: f.cols ?? 1, rows: f.rows ?? 1, frames: f.frames ?? 1, fps: f.fps ?? 24, colorSpace: 'srgb', blend: m?.blend ?? 'alpha', alpha: m?.texture?.premultiplied ? 'premultiplied' : 'straight', order: 'row', licence: '' } };
            try { sheets.push(checkedSheet(legacy)); } catch { /* historical package API returned these separately; keep compatibility */ }
          }
          const missing = texturesOf(asset).filter(t => !sheets.some(r => r.options.id === t) && !carried.has(t) && !hasTexture(t));
          if (missing.length) out.diagnostics.push(issue('dependency-missing', `${asset.name} needs missing textures: ${missing.join(', ')}.`, path));
          else ready.push({ asset, path, sheets });
        } catch (e) { out.diagnostics.push(issue('effect-invalid', e.message, path)); }
      });
      if (!ready.length) return out;
      change(state => {
        const taken = id => builtin.has(id) || state.effects.has(id);
        for (const { asset, path, sheets } of ready) {
          const from = asset.id;
          if (taken(from) && onConflict === 'skip') { out.diagnostics.push(issue('effect-skipped', `${from} is already in the library.`, path)); continue; }
          if (taken(from) && (onConflict !== 'replace' || builtin.has(from))) {
            for (let n = 2; taken(asset.id); n++) asset.id = from.slice(0, 47 - String(n).length) + '-' + n;
          }
          put(state, asset, sheets);
          out.imported.push({ from, id: asset.id });
          for (const t of texturesOf(asset)) if (carried.has(t)) out.textures[t] = carried.get(t);
        }
      });
      return out;
    }
  };
  return library;
}

// A drawn swatch, not a render: a few particles per emitter placed by a rough ballistic guess, seen three-quarter on, as an SVG data URL.
// shortcut: ignores noise, vortex, collisions and linked bursts; replace with a renderer capture if users need a true preview.
export function vfxThumbnail(input) {
  const asset = normalizeAsset(input), marks = [], c = [0, 0, 0], view = ([x, y, z]) => [x * .8 + z * .6, y - z * .15 + x * .1];
  const shown = asset.emitters.filter(e => e.enabled && (e.spawn.rate || e.spawn.perMetre || e.spawn.bursts.length));
  const share = Math.max(6, Math.floor(110 / (shown.length || 1)));
  for (const v of asset.volumes) {
    if (![v.position, v.size].every(a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite))) continue;
    marks.push({ at: view(v.position), rx: v.size[0] / 2, ry: v.size[1] / 2, c: v.type === 'fire' || v.type === 'explosion' ? [1, .3, .05] : [.4, .42, .46], a: .3 });
  }
  for (const e of shown) {
    const rand = rng(e.seed), mix = r => r[0] + (r[1] - r[0]) * rand(), { shape, init, over } = e, tris = shape.points.length / 9;
    const len = Math.hypot(...shape.direction), dir = shape.direction.map(n => n / len);
    const sum = (type, k) => e.forces.reduce((n, f) => n + (f.type === type ? f.vector[k] * f.strength : 0), 0);
    const push = [0, 1, 2].map(k => sum('gravity', k)), drift = [0, 1, 2].map(k => sum('wind', k));
    const slow = e.forces.reduce((n, f) => n + (f.type === 'drag' ? Math.max(0, f.strength) : 0), 0);
    const ball = () => { const y = rand() * 2 - 1, a = rand() * Math.PI * 2, r = Math.sqrt(1 - y * y); return [r * Math.cos(a), y, r * Math.sin(a)]; };
    // No more marks than the effect has particles, or a faint veil of a dozen sprites becomes a solid disc.
    const live = e.spawn.rate * e.init.lifetime[1] + e.spawn.bursts.reduce((n, b) => n + b.count, 0), n = e.spawn.perMetre ? share : Math.min(share, Math.ceil(live));
    for (let i = 0; i < n; i++) {
      const u = (i + .5) / n, t = u * mix(init.lifetime), gone = slow ? (1 - Math.exp(-slow * t)) / slow : t, speed = mix(init.speed), any = ball();
      let from = [0, 0, 0], out = dir.map((n, k) => n + any[k] * Math.min(1.5, shape.angle));
      if (tris) {
        const k = Math.floor(rand() * tris) * 9, w = [rand(), rand(), rand() + 1e-6], total = w[0] + w[1] + w[2];
        from = from.map((_, j) => w.reduce((n, q, v) => n + shape.points[k + v * 3 + j] * q / total, 0));
      } else if (shape.type === 'box') from = shape.extent.map(x => (rand() * 2 - 1) * x);
      else if (shape.type === 'sphere') { out = any; from = any.map(n => n * shape.radius * Math.cbrt(rand())); }
      else if (shape.type === 'cone') { const flat = dir.reduce((n, d, k) => n + d * any[k], 0); from = any.map((n, k) => (n - dir[k] * flat) * shape.radius); }
      const scale = Math.hypot(...out) || 1, at = view(from.map((n, k) => n + out[k] / scale * speed * gone + push[k] * gone * gone / 2 + drift[k] * t + e.transform.position[k]));
      const r = mix(init.size) * sampleCurve(over.size, u) / 2, glow = 1 + Math.min(1, e.render.emissive / 6);
      sampleGradient(over.color, u, c);
      marks.push({ at, rx: r, ry: r, c: c.map((n, k) => n * init.color[k] * glow), a: init.alpha * sampleCurve(over.alpha, u), beam: e.render.mode === 'beam' && view(e.transform.position) });
    }
  }
  // Frame the middle 90 % so a few stray sparks do not shrink the effect.
  const span = k => { const v = marks.flatMap(m => (m.beam ? [m.at[k], m.beam[k]] : [m.at[k]])).sort((a, b) => a - b), cut = Math.floor(v.length * .05); return v.length ? [v[cut], v[v.length - 1 - cut]] : [0, 1]; };
  const box = [span(0), span(1)], scale = 70 / Math.max(box[0][1] - box[0][0], box[1][1] - box[1][0], .05);
  const srgb = n => Math.round(255 * Math.min(1, Math.max(0, n)) ** (1 / 2.2)), f = n => +n.toFixed(1), size = (n, most) => f(Math.min(most, Math.max(.8, n * scale)));
  const point = p => [f(48 + (p[0] - (box[0][0] + box[0][1]) / 2) * scale), f(48 - (p[1] - (box[1][0] + box[1][1]) / 2) * scale)];
  const body = marks.filter(m => m.a > .02).map(m => {
    const [x, y] = point(m.at), paint = `rgb(${m.c.map(srgb)})`;
    if (m.beam) { const [x1, y1] = point(m.beam); return `<line x1="${x1}" y1="${y1}" x2="${x}" y2="${y}" stroke="${paint}" stroke-width="1" stroke-opacity="${+(m.a / 4).toFixed(2)}"/>`; }
    return `<ellipse cx="${x}" cy="${y}" rx="${size(m.rx, 40)}" ry="${size(m.ry, 40)}" fill="${paint}" fill-opacity="${+Math.min(m.a, m.rx * scale > 12 ? .1 : 1).toFixed(3)}"/>`;
  });
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="#20292b"/>${body.join('')}</svg>`);
}
