// The project's effect and the MCP commands on it. No DOM or THREE, so it runs under node --test.
import { normalizeAsset as normalizeEffect } from './vfx-contract.mjs';
import { normalizeTimeline } from './vfx-timeline.mjs';
import { ALL_EFFECTS, getEffect } from './vfx-catalogue.mjs';
import { duplicateEmitter, removeEmitter } from './vfx-editor-state.mjs';
import { addEffect, patchEmitter, searchEffects, tuneEffect, varyEffect } from './vfx-tune.mjs';
import { exportRoblox } from './vfx-roblox.mjs';
import { AUDIO_PRESETS,getAudioPreset } from './vfx-audio-library.mjs';
import {createAudioDocument,normalizeAudioDocument,renderAudioDocument} from './vfx-audio-document.mjs';
import {measureAudio} from './vfx-audio-clip.mjs';
import { restoreSheet } from './vfx-assets.mjs';

// The contract leaves the timeline to its own module; check it before it is stored.
const normalizeAsset = input => { const a = normalizeEffect(input); return { ...a, timeline: normalizeTimeline(a.timeline, a) }; };

export function createVfxStore() {
  let asset = null, sheets = {}, records = {}, loading = 0, listener = () => {};
  const change = (next, source) => { asset = next; listener(source); };
  const need = () => { if (!asset) throw new Error('Add an effect first.'); return asset; };
  const find = id => { if (!need().emitters.some(e => e.id === id)) throw new RangeError(`No emitter called ${id}.`); };
  const names = () => asset.emitters.map(e => ({ id: e.id, name: e.name, enabled: e.enabled, max: e.max }));
  const store = {
    get asset() { return asset; },
    get sheets() { return sheets; },
    addSheet(sheet, record) { sheets = { ...sheets, [sheet.id]: sheet }; records = { ...records, [sheet.id]: record }; },
    // Only the sheets this effect uses are saved. Undo can bring others back until the project closes.
    sheetRecords() { return (asset?.materials ?? []).flatMap(m => m.texture?.type === 'sheet' && records[m.texture.sheet] ? [records[m.texture.sheet]] : []).filter((r, i, all) => all.indexOf(r) === i); },
    // Stage decode and validation before replacing any live dependency. A
    // newer project load or library apply invalidates an outstanding decode.
    async mergeSheets(list = [], tools) {
      const mine = ++loading, next = {}, original = {};
      for (const record of list) {
        const { ok, sheet, diagnostics } = await restoreSheet(record, tools);
        if (mine !== loading) throw new Error('Sprite sheet restore was superseded.');
        if (!ok) throw new Error('Sprite sheet restore failed: ' + diagnostics.map(d => d.message).join(' '));
        next[sheet.id] = sheet; original[sheet.id] = structuredClone(record);
      }
      sheets = { ...sheets, ...next }; records = { ...records, ...original };
    },
    async loadSheets(list = []) {
      const mine = ++loading;
      sheets = {}; records = {};
      for (const record of list) {
        const { ok, sheet } = await restoreSheet(record);
        if (mine !== loading) return; // another project was opened meanwhile
        if (ok) store.addSheet(sheet, record);
      }
      if (list.length) listener('load');
    },
    onChange(fn) { listener = fn; },
    set(input, source = 'mcp') { change(normalizeAsset(input), source); },
    load(input) { change(input == null ? null : normalizeAsset(input), 'load'); },
    run(name, args = {}) {
      switch (name) {
        case 'sculta_vfx_audio_presets': return {presets:AUDIO_PRESETS.map(p=>({id:p.id,name:p.name,category:p.category,duration:p.duration}))};
        case 'sculta_vfx_audio_get': return {audio:structuredClone(asset?.audio??null),events:structuredClone(asset?.audioEvents??null)};
        case 'sculta_vfx_audio_preset': {
          const audio={...createAudioDocument(),preset:getAudioPreset(args.id)};
          store.set({...asset??{id:'audio-effect'},audio});return {success:true,id:audio.preset.id};
        }
        case 'sculta_vfx_audio_set': {
          if(typeof args.audio!=='string'||args.audio.length>262144)throw RangeError('Send sound recipe JSON up to 256 KB.');
          const audio=normalizeAudioDocument(JSON.parse(args.audio));store.set({...asset??{id:'audio-effect'},audio});return {success:true};
        }
        case 'sculta_vfx_audio_measure': {
          if(!asset?.audio)throw Error('Create a sound document first.');
          const {samples,sampleRate}=renderAudioDocument(asset.audio);return {sampleRate,duration:samples.length/sampleRate,...measureAudio(samples)};
        }
        case 'sculta_vfx_presets': return { presets: ALL_EFFECTS.map(p => ({ id: p.id, name: p.name, tags: p.tags })) };
        case 'sculta_vfx_get': return { effect: asset };
        case 'sculta_vfx_add_preset': store.set(getEffect(args.id)); return { success: true, id: asset.id };
        case 'sculta_vfx_search': {
          const found = searchEffects(args), from = args.offset ?? 0;
          return { total: found.length, effects: found.slice(from, from + 25).map(p => ({ id: p.id, name: p.name, tags: p.tags, particles: p.emitters.reduce((n, e) => n + e.max, 0) })), tags: [...new Set(ALL_EFFECTS.flatMap(e => e.tags))].sort() };
        }
        case 'sculta_vfx_mix': { const added = addEffect(asset, args.id); store.set(added.asset); return { success: true, firstNewEmitter: added.id, emitters: names() }; }
        case 'sculta_vfx_tune': { const { emitter, previewOnly, ...change } = args; store.set(tuneEffect(need(), change, emitter)); return { success: true, emitters: names() }; }
        case 'sculta_vfx_vary': store.set(varyEffect(need(), args.seed, args.strength)); return { success: true, emitters: names() };
        case 'sculta_vfx_emitters': return { effect: need().id, duration: asset.duration, loop: asset.loop, emitters: asset.emitters.map(({ graph, shape: { points, ...shape }, ...e }) => ({ ...e, shape: { ...shape, triangles: points.length / 9 }, hasGraph: !!graph })) };
        case 'sculta_vfx_emitter_update': store.set(patchEmitter(need(), args.id, JSON.parse(args.settings))); return { success: true, emitters: names() };
        case 'sculta_vfx_emitter_duplicate': { find(args.id); const made = duplicateEmitter(asset, args.id); store.set(made.asset); return { success: true, id: made.id, emitters: names() }; }
        case 'sculta_vfx_emitter_remove': find(args.id); store.set(removeEmitter(asset, args.id)); return { success: true, emitters: names() };
        case 'sculta_vfx_set': {
          if (typeof args.effect !== 'string' || args.effect.length > 262144) throw new RangeError('Send the effect as JSON text up to 256 KB.');
          store.set(JSON.parse(args.effect));
          return { success: true, id: asset.id };
        }
        case 'sculta_vfx_roblox': {
          if (!asset) throw new Error('There is no effect in this project.');
          return exportRoblox(asset);
        }
        default: throw new Error(`Unknown VFX tool: ${name}`);
      }
    }
  };
  return store;
}
