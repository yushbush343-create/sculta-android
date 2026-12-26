// Bridge between the VFX modules and the app: panel, viewport playback, project save and MCP tools.
import * as THREE from '../vendor/three/build/three.module.js';
import { mountVfxEditor } from './vfx-editor.mjs';
import { NODE_TYPES, validateGraph } from './vfx-graph.mjs';
import { GRAPH_EXAMPLES } from './vfx-graph-examples.mjs';
import { ALL_EFFECTS, getEffect } from './vfx-catalogue.mjs';
import { packVfx, unpackVfxPackage } from './vfx-roblox.mjs';
import { createRuntime, effectBounds, glowLight } from './vfx-runtime.mjs';
import { visibleBounds } from './visible-bounds.mjs';
import { createVfxLibrary } from './vfx-library.mjs';
import { mountLibrary } from './vfx-library-panel.mjs';
import { renderVfxThumbnail } from './vfx-library-thumbnail.mjs';
import { createVfxStore } from './vfx-store.mjs';
import { applyProfile, createPacer, readQuality, writeQuality } from './vfx-quality.mjs';
import { mountQuality, mountTransport } from './vfx-transport.mjs';
import { createSfxAudio } from './vfx-sfx-audio.mjs';
import { synthesizeSound, encodeWav } from './vfx-sfx-synth.mjs';
import { mountAudioWorkspace } from './vfx-audio-workspace.mjs';
import {mountCharacterAudioPanel} from './vfx-character-audio.mjs';
import { mountAudioEventPanel } from './vfx-audio-event-panel.mjs';
import {encodeAudioExport} from './vfx-audio-codecs.mjs';
import {audioEnabledTransitions,createAudioEventRouter} from './vfx-audio-events.mjs';
import {createAudioSync} from './vfx-audio-sync.mjs';
import { renderAudioQuality } from './vfx-audio-quality.mjs';
import { renderAudioDocument, encodeAudioWav, importAudioSample } from './vfx-audio-document.mjs';

const store = createVfxStore();
let reviewedEditor=null;
export const vfxReviewedEditor=()=>reviewedEditor?.();
// Reframe when the parts of the effect change, not on every value edit. A replaced effect keeps its id.
const frameKey = a => [...a.emitters, ...a.volumes].map(x => x.id).join(' ');
export const vfxAsset = () => store.asset;
export const vfxSheets = () => store.sheetRecords();
export const loadVfx = (input, sheets) => { store.load(input); return store.loadSheets(sheets); };
let showAt = null;
export const runVfxMcpTool = (name, args) => name === 'sculta_vfx_show' ? (showAt ?? (() => { throw new Error('The effect panel is not ready.'); }))(args) : store.run(name, args);

export function bindVfxPanel(getViewport, onChanged, save) {
  const panel = document.getElementById('vfx');
  if (!panel) return null;
  const el = id => document.getElementById(`vfx-${id}`);
  const status = text => { el('status').textContent = text; };
  let runtime = null, preview = null, editor = null, library = null, raf = 0, transport = null, scaled = null, glow = null, baking = null, soundStudio = null, eventPanel = null, characterPanel=null;
  let choice = readQuality(localStorage);
  const audio = createSfxAudio();
  let codecAbort=null;
  let audioRequested = false, soundRequest = 0, disposed = false;
  const soundToggle = el('sound-toggle'), soundVolume = el('sound-volume'), soundStatus = el('sound-status');
  // Audio is opt-in, and pending unlocks cannot revive a closed/paused panel.
  let reactivePass=null,syncPcm=null;
  const modelSync=createAudioSync({start:(pcm,offset)=>audio.playSamples(pcm.samples,pcm.sampleRate,offset,{id:'model-sync',priority:100}),stop:()=>audio.stopVoice('model-sync'),time:()=>audio.currentTime});
  const modelInfo=()=>{const v=getViewport(),clip=v?.importedClips?.[v.importedClip];return {duration:v?.describeAnimation?.().duration??0,time:v?.animationCurrentTime??0,clip:clip?.name??'',playing:!!v?.animationPlaying,loop:!!v?.animationLoop};};
  const stopSound=()=>{reactivePass=null;modelSync.reset();audio.stop();};
  const silence = () => { soundRequest++; stopSound(); };
  const blocked = () => disposed || !panel.open || document.visibilityState === 'hidden' || window.scultaNativePaused === true || pacer.paused;
  function showAudio(text = '') {
    if (!soundToggle) return;
    soundToggle.textContent = audioRequested ? 'Mute sound' : 'Enable sound';
    soundToggle.setAttribute('aria-pressed', String(audioRequested));
    soundStatus.textContent = text;
  }
  async function unlockAudio() {
    const request = ++soundRequest;
    const ok = await audio.unlock();
    if (request !== soundRequest || blocked()) return false;
    audioRequested = ok;
    showAudio(ok ? 'Sound preview on.' : 'Sound unavailable; tap to retry.');
    return ok;
  }
  if (soundToggle) soundToggle.onclick = () => {
    if (audioRequested) { audioRequested = false; silence(); showAudio('Sound muted.'); }
    else void unlockAudio();
  };
  if (soundVolume) soundVolume.oninput = () => audio.setVolume(Number(soundVolume.value));
  const background = () => { if (document.visibilityState === 'hidden') silence(); };
  document.addEventListener('visibilitychange', background);
  window.addEventListener('sculta-native-pause', silence);
  const playSound = cue => { if (audioRequested && !blocked()) audio.play(cue); };
  async function audition(cue) {
    if (blocked()) return;
    if (!audio.enabled || !audioRequested) { if (!await unlockAudio()) return; }
    if (!blocked() && audioRequested) { audio.stop(); audio.play({ ...cue, enabled:true }); }
  }

  const pacer = createPacer(document, { start: choice.profile, auto: choice.auto, frameCap: choice.frameCap, onProfile: () => start(true), onPause: silence });

  // Point the camera at a newly chosen effect and the model it belongs to, and give the user's view back when the panel closes.
  let framed = null, saved = null;
  function frameEffect(view, asset) {
    const key = frameKey(asset);
    if (framed === key) return;
    framed = key;
    const { camera, controls } = view, effect = effectBounds(asset, view.scene);
    const area = new THREE.Sphere(new THREE.Vector3(...effect.center), effect.radius), model = view.modelRoot && visibleBounds(view.modelRoot);
    if (model && !model.isEmpty()) area.union(model.getBoundingSphere(new THREE.Sphere()));
    const { center, radius } = area;
    saved ??= { view, position: camera.position.clone(), target: controls.target.clone(), maxDistance: controls.maxDistance, far: camera.far };
    const distance = radius / Math.sin(camera.fov * Math.PI / 360) / Math.min(1, camera.aspect) * .9;
    const direction = camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(center);
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    controls.maxDistance = Math.max(controls.maxDistance, distance * 4);
    camera.far = Math.max(camera.far, distance * 20);
    camera.updateProjectionMatrix();
    controls.update();
  }
  function unframe() {
    if (saved && getViewport() === saved.view) {
      const { camera, controls } = saved.view;
      camera.position.copy(saved.position); controls.target.copy(saved.target);
      controls.maxDistance = saved.maxDistance; camera.far = saved.far;
      camera.updateProjectionMatrix(); controls.update();
    }
    saved = framed = null;
  }

  function stop() {
    silence();
    cancelAnimationFrame(raf);
    raf = 0;
    pacer.resetClock();
    runtime?.dispose();
    runtime = null;
    glow?.removeFromParent();
    glow = null;
    scaled?.();
    scaled = null;
  }
  // The viewport's own performance mode manages the pixel ratio itself, so leave it alone there.
  function scale(view, factor) {
    if (view.performanceProfile || factor === 1) return;
    const { renderer } = view, before = renderer.getPixelRatio();
    renderer.setPixelRatio(before * factor);
    scaled = () => { if (!view.disposed) renderer.setPixelRatio(before); };
  }
  // keep: carry the play position over, for an edit or a quality change.
  function start(keep = false) {
    const view = getViewport(), asset = preview ?? store.asset;
    // A different effect starts from the beginning, or a one-shot would open already finished.
    const old = keep && runtime && asset && frameKey(asset) === frameKey(runtime.asset) ? { time: runtime.player.time, playing: runtime.player.playing } : null;
    stop();syncPcm=null;
    if (!panel.open || !asset) return;
    if (!view) { status('Open the 3D viewport to preview.'); return; }
    try {
      if(asset.audioEvents?.syncAudio&&asset.audio)syncPcm=renderAudioDocument(asset.audio);
      runtime = createRuntime({ THREE, scene: view.scene, camera: view.camera, renderer: view.renderer, asset, quality: pacer.profile, backend:choice.backend, model: view, sheets: store.sheets, onSfx: playSound, onSfxStop: stopSound,onSfxSpatial:resolve=>audio.updateSpatial(resolve),
      onReactiveAudio(pcm,time,loop) {
        if(!audioRequested||blocked()||syncPcm)return;
        const duration=pcm.samples.length/pcm.sampleRate,pass=loop?Math.floor(time/duration):0,offset=loop?time%duration:time;
        if(offset>=duration||reactivePass===pass)return;
        if(audio.playSamples(pcm.samples,pcm.sampleRate,offset))reactivePass=pass;
      } });
      if (old) {
        const p = runtime.player;
        p.seek(Math.min(old.time,600));
        if (!old.playing) p.pause();
      }
      scale(view, applyProfile(asset, pacer.profile).settings.renderScale);
      frameEffect(view, asset);
      // Always in the scene while playing: adding or hiding a light rebuilds every material's shader.
      view.scene.add(glow = new THREE.PointLight(0xffffff, 0));
      status('');
    } catch (error) { status(error.message); return; }
    let lastDiagnostic = -Infinity;
    const tick = now => {
      raf = requestAnimationFrame(tick);
      if (view.disposed || getViewport() !== view) { start(); return; }
      try {
        if (!pacer.shouldFrame(now)) return;
        const dt = pacer.begin(now);
        if (pacer.paused) return;
        transport.refresh();
        runtime.frame(dt);
        const light = glowLight(runtime.sim);
        glow.position.set(...light.position); glow.color.setRGB(...light.color); glow.intensity = light.intensity;
        if(syncPcm){const info=modelInfo();modelSync.update({playing:info.playing&&audioRequested&&!blocked(),position:info.time,duration:info.duration,clip:info.clip,pcm:syncPcm,now,loop:info.loop});}
        pacer.end();
        if (now - lastDiagnostic >= 750) {
          lastDiagnostic = now;
          if(el('character-audio')?.open)characterPanel?.refresh();
          const info = runtime.stats(), d = pacer.diagnostics();
          const kind = (info.kind ?? 'cpu').toUpperCase();
          const fmt = q => q.samples ? `${q.median.toFixed(1)}/${q.p95.toFixed(1)} ms` : 'collecting';
          quality.show(pacer.profile, `Particle simulation: ${kind}. ${info.reason ?? 'No WebGL2 backend available.'} VFX JS work p50/p95 ${fmt(d.work)}; display RAF gap ${fmt(d.display)}; preview update gap ${fmt(d.preview)}.`);
        }
      } catch (error) { status(error.message); stop(); }
    };
    raf = requestAnimationFrame(tick);
  }
  store.onChange(source => {
    preview = null;
    if (source === 'load') { saved = null; framed = store.asset && frameKey(store.asset); } // a project brings its own camera
    if (source !== 'load') onChanged();
    if (source !== 'editor') editor?.refresh();
    library?.refresh();
    soundStudio?.refresh(); eventPanel?.refresh(); characterPanel?.refresh();
    start(source === 'editor' || source === 'timeline');
  });
  panel.addEventListener('toggle', () => {
    if (!panel.open) { stop(); unframe(); return; }
    library ??= mountLibrary(el('library-root'), {
      library: createVfxLibrary({ storage: localStorage }), getAsset: () => store.asset, setAsset: asset => store.set(asset, 'library'), save,
      getSheetRecords: () => store.sheetRecords(), setSheetRecords: records => store.mergeSheets(records),
      renderThumbnail: (asset, records, { signal }) => renderVfxThumbnail({ THREE, asset, records, signal })
    });
    transport ??= mountTransport(el('transport'), { getPlayer: () => runtime?.player ?? null, getAsset: () => preview ?? store.asset,
      setAsset: asset => store.set(asset, 'timeline'), getModel: getViewport });
    editor ??= mountVfxEditor(el('root'), {
      getAsset: () => store.asset,
      setAsset: (asset,label) => {
        const before=store.asset,playing=runtime?.player.playing,time=runtime?.player.time??0;
        const events=playing&&/^Turn emitter (on|off)$/.test(label??'')?audioEnabledTransitions(before,asset,time):[];
        store.set(asset,'editor');
        if(events.length&&asset.audioEvents)for(const cue of createAudioEventRouter(asset.audioEvents).ingest(events))playSound(cue);
      },
      NODE_TYPES, validate: validateGraph,
      onPreview: asset => { preview = asset; start(true); },
      listPresets: () => [...ALL_EFFECTS.map(p => ({ id: p.id, name: p.name, group: p.tags.includes('open source') ? 'Open source effects' : 'Sculta effects' })), ...GRAPH_EXAMPLES.map(p => ({ id: p.id, name: p.name, group: 'Node graphs' }))],
      getPreset: id => structuredClone(GRAPH_EXAMPLES.find(p => p.id === id)) ?? getEffect(id),
      getSheets: () => store.sheets, addSheet: (sheet, record) => store.addSheet(sheet, record),
      onAudition: audition,
      onExportSound(cue) { save(cue.sound + '.wav', 'audio/wav', encodeWav(synthesizeSound(cue.sound), 22050)); },
      inspect(id) {
        const e = runtime?.sim.emitters.find(x => x.def.id === id);
        return e?.plan && e.pool.count ? e.plan.inspect(e.pool, 0, 1 / 60, runtime.sim.time) : null;
      }
    });
    const studioPanel=el('audio-workspace');
    if(studioPanel && !studioPanel.dataset.bound){
      studioPanel.dataset.bound='1';
      studioPanel.addEventListener('toggle',()=>{
        if(!studioPanel.open){audio.stop();return;}
        soundStudio??=mountAudioWorkspace(el('audio-root'),{
          getAsset:()=>store.asset,setAsset:asset=>store.set(asset,'editor'),
          getWaveform:renderAudioDocument,getModelInfo:modelInfo,onSeekModel(t){const v=getViewport();v?.stopAnimation();v?.seekAnimation(t);modelSync.reset();},
          async onPreview(doc,{time=0,quality='original',tail=0}={}) {
            if(!audio.enabled||!audioRequested){if(!await unlockAudio())return;}
            if(blocked()||!studioPanel.open)return;
            runtime?.player.pause();audio.stop();const r=quality==='original'&&!tail?renderAudioDocument(doc):renderAudioQuality(doc,{quality:quality==='original'?'high':quality,tail});
            if(!audio.playSamples(r.samples,r.sampleRate,time))throw Error('No audio after cursor.');
          },
          onStop:()=>audio.stop(),
          onSave(doc){const r=renderAudioDocument(doc);save('Sculta-Sound.wav','audio/wav',encodeAudioWav(r.samples,r.sampleRate));},
          async onSaveOgg(doc) {
            if(codecAbort){codecAbort.abort();return;}
            const r=renderAudioDocument(doc),controller=new AbortController();codecAbort=controller;
            try {const out=await encodeAudioExport(r.samples,r.sampleRate,{format:'ogg',signal:controller.signal});save('Sculta-Sound.'+out.extension,out.mime,out.bytes);status(out.reason??'Audio export complete.');}
            finally {codecAbort=null;}
          },
          async onImportSample(file){return importAudioSample(new Uint8Array(await file.arrayBuffer()),file.name);}
        });
      });
    }
    const eventDetails=el('audio-events');
    if(eventDetails && !eventDetails.dataset.bound){
      eventDetails.dataset.bound='1';
      eventDetails.addEventListener('toggle',()=>{if(eventDetails.open)eventPanel??=mountAudioEventPanel(el('audio-events-root'),{getAsset:()=>store.asset,setAsset:asset=>store.set(asset,'editor')});});
    }
    const characterDetails=el('character-audio');
    if(characterDetails&&!characterDetails.dataset.bound){characterDetails.dataset.bound='1';
      characterDetails.addEventListener('toggle',()=>{if(characterDetails.open){characterPanel??=mountCharacterAudioPanel(el('character-audio-root'),{
        getAsset:()=>store.asset,setAsset:asset=>store.set(asset,'editor'),
        getClips(){const view=getViewport(),clips=view?.importedClips??[];return clips.map(c=>({name:c.name??'',duration:c.duration}));}
      });characterPanel.refresh();}});
    }
    start();
  });
  const quality = mountQuality(el('quality'), { value: choice, onChange(next) {
    choice = writeQuality(localStorage, next);
    pacer.auto = choice.auto;
    pacer.frameCap = choice.frameCap;
    pacer.set(choice.profile);
    start(true);
  } });
  // A second press cancels. The preview keeps running; baking draws on its own renderer.
  el('roblox').onclick = async () => {
    if (baking) { baking.abort(); return; }
    if (!store.asset) { status('Add an effect first.'); return; }
    const { id } = store.asset;
    baking = new AbortController();
    el('roblox').textContent = 'Cancel export';
    status('Baking images for Roblox…');
    try {
      const { bakeRobloxPackage } = await import('./vfx-bake.mjs');
      const { bytes, report } = await bakeRobloxPackage({ THREE, asset: store.asset, like: getViewport()?.renderer, signal: baking.signal, sheets: store.sheets, sheetRecords: store.sheetRecords() });
      save(`${id}.zip`, 'application/zip', bytes);
      status(`Roblox package saved. Not checked in Studio. ${report.counts.lost} features lost, ${report.counts.approximate} approximate.`);
    } catch (error) { status(baking.signal.aborted ? 'Export cancelled.' : error.message); }
    finally { baking = null; el('roblox').textContent = 'Export for Roblox'; }
  };
  el('save').onclick = () => {
    if (!store.asset) { status('Add an effect first.'); return; }
    try { save(`${store.asset.id}.sculta-vfx`, 'application/octet-stream', packVfx(store.asset, store.sheetRecords())); } catch (error) { status(error.message); }
  };
  el('open').onchange = async () => {
    const [file] = el('open').files;
    el('open').value = '';
    if (!file) return;
    try {
      if (file.size > 25 * 1024 * 1024) throw new RangeError('That effect file is too large.');
      const { asset, sheetRecords } = unpackVfxPackage(new Uint8Array(await file.arrayBuffer()));
      await store.mergeSheets(sheetRecords);
      store.set(asset, 'import');
    } catch (error) { status(error.message); }
  };
  // Lets an AI look at one moment: opens the panel, stops there and waits until it is drawn, so the next picture shows it.
  showAt = async ({ time, play = false }) => {
    const asset = store.asset;
    if (!asset) throw new Error('Add an effect first.');
    if (!panel.open) { panel.open = true; await new Promise(done => panel.addEventListener('toggle', done, { once: true })); }
    if (!runtime) start();
    if (!runtime) throw new Error(el('status').textContent || 'The effect could not be drawn.');
    const { player } = runtime;
    if (time != null) player.seek(time);
    if (play) player.play(); else player.pause();
    // A hidden app draws nothing, so do not wait for ever.
    await Promise.race([new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))), new Promise(done => setTimeout(done, 1500))]);
    if (store.asset !== asset || !runtime) throw new Error('The effect changed. Try again.');
    return { time: runtime.player.time, playing: runtime.player.playing, duration: asset.duration, particles: runtime.sim.emitters.map(e => ({ emitter: e.def.id, alive: e.pool.count })) };
  };
  reviewedEditor=()=>!disposed&&panel.open&&editor&&!baking&&!runtime?.player.playing?{getAsset:()=>store.asset,commit:(next,label)=>editor.commitReviewed(next,label)}:null;
  return { dispose() { reviewedEditor=null;showAt=null;disposed = true; codecAbort?.abort(); stop(); audio.dispose(); document.removeEventListener('visibilitychange', background); window.removeEventListener('sculta-native-pause', silence); baking?.abort(); pacer.dispose(); transport?.dispose(); quality.dispose(); editor?.dispose(); library?.dispose(); soundStudio?.dispose(); eventPanel?.dispose(); characterPanel?.dispose(); } };
}
