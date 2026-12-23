// The project's effect and the MCP commands on it. No DOM or THREE, so it runs under node --test.
import { normalizeAsset as normalizeEffect } from './vfx-contract.mjs';
import { normalizeTimeline } from './vfx-timeline.mjs';
import { VFX_PRESETS, getPreset } from './vfx-presets.mjs';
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
        case 'sculta_vfx_presets': return { presets: VFX_PRESETS.map(p => ({ id: p.id, name: p.name, tags: p.tags })) };
        case 'sculta_vfx_get': return { effect: asset };
        case 'sculta_vfx_add_preset': store.set(getPreset(args.id)); return { success: true, id: asset.id };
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
