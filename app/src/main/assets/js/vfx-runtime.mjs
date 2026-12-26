// One playing effect: simulation, graph hooks, collisions, volumes and drawing. THREE is injected.
import { createSimulation } from './vfx-sim.mjs';
import { createSurfaceReader } from './vfx-sim-surface.mjs';
import { createColliders, interact, sceneCollider } from './vfx-collide.mjs';
import { compileGraph } from './vfx-graph.mjs';
import { createVfxRenderer, createSceneDepth, createSceneColor } from './vfx-render.mjs';
import { createMaterialTextures, VFX_MATERIAL_GLSL } from './vfx-materials.mjs';
import { dispatchVolumeEvents } from './vfx-volume.mjs';
import { createWorkerVolume } from './vfx-volume-client.mjs';
import { simulationFactory } from './vfx-gpu.mjs';
import { createVolumeRenderer } from './vfx-volume-render.mjs';
import { createModelFollower, createScrubber, createSimulationCache, createTimelinePlayer } from './vfx-timeline.mjs';
import { audioFrameCues, createAudioEventRouter, spatialAudio, AUDIO_EVENT_LIMITS } from './vfx-audio-events.mjs';
import {createAudioReaction} from './vfx-audio-reactive.mjs';
import {renderAudioDocument} from './vfx-audio-document.mjs';
import { applyProfile } from './vfx-quality.mjs';
import { sampleCurve, sampleGradient } from './vfx-contract.mjs';

export const simOptions = asset => ({ collide: createColliders(asset.colliders).collide, interact, compile: compileGraph });

// Feeds emitters that follow a scene mesh. Call before each step; a missing mesh leaves the authored triangles.
export function createSurfaceFollower(sim, scene) {
  const following = sim.emitters.filter(e => e.def.shape.follow && ['surface', 'mesh'].includes(e.def.shape.type)).map(emitter => ({ emitter, mesh: null, geometry: null, read: null }));
  return () => {
    for (const f of following) {
      let mesh = null;
      scene.traverse(o => { if (!mesh && o.isMesh && o.name === f.emitter.def.shape.follow) mesh = o; });
      if (mesh !== f.mesh || mesh?.geometry !== f.geometry) {
        f.mesh = mesh; f.geometry = mesh?.geometry; f.read = mesh && createSurfaceReader(mesh);
        if (!mesh) f.emitter.setSurface(null);
      }
      if (f.read) f.emitter.setSurface(f.read(), { world: true });
    }
  };
}

// Where an effect happens, in metres, so the camera can be pointed at it. Sculpted models are often a few
// centimetres across while effects are metres. A short dry run; stray sparks are left out by the percentiles.
export function effectBounds(source, scene) {
  const { asset } = applyProfile(source, 'low');
  const sim = createSimulation(asset, simOptions(asset)), seen = [[], [], []];
  if (scene) createSurfaceFollower(sim, scene)();
  for (let i = 1; i <= 90; i++) {
    sim.step(1 / 30);
    if (i % 15) continue;
    for (const { pool } of sim.emitters) for (let p = 0; p < pool.count; p++) for (let k = 0; k < 3; k++) seen[k].push(pool.position[p * 3 + k]);
  }
  sim.dispose();
  const low = [], high = [];
  for (let k = 0; k < 3; k++) {
    seen[k].sort((a, b) => a - b);
    const at = q => (seen[k].length ? seen[k][Math.floor(q * (seen[k].length - 1))] : 0);
    low[k] = at(.05); high[k] = at(.95);
    for (const v of asset.volumes) {
      const c = v.position?.[k] ?? 0, half = (v.size?.[k] ?? 0) / 2;
      low[k] = Math.min(low[k], c - half); high[k] = Math.max(high[k], c + half);
    }
  }
  const radius = Math.max(.1, Math.hypot(...high.map((v, k) => v - low[k])) / 2);
  // Weather and sparks are tiny specks seen from far enough to fit them all, so stand closer.
  return { center: low.map((v, k) => (v + high[k]) / 2), radius: asset.volumes.length ? radius : Math.min(radius, 3.5) };
}

// Lifts a flame above the bright studio lights; the cap keeps an explosion from whiting out the view.
const GLOW_GAIN = 16;
// The one point light that stands in for every glowing particle. Brightness grows with the glowing area, so it
// suits a candle as well as an explosion, and flickers because the particles do.
// shortcut: effects simulated on the GPU (over 4096 particles) cast no light, add a readback if one needs it.
export function glowLight({ emitters }) {
  const position = [0, 0, 0], color = [0, 0, 0], rgb = [0, 0, 0];
  let total = 0;
  for (const { def: { render, over }, pool, gpu } of emitters) {
    if (gpu || !render.emissive || render.lit || render.blend === 'alpha') continue;
    const count = pool.count, stride = Math.max(1, Math.ceil(count / 128));
    for (let i = 0; i < count; i += stride) {
      const age = Math.min(1, Math.max(0, pool.age[i] / pool.life[i] || 0)), size = pool.size[i] * sampleCurve(over.size, age);
      const area = stride * render.emissive * size * size * pool.color[i * 4 + 3] * sampleCurve(over.alpha, age);
      sampleGradient(over.color, age, rgb);
      let power = 0;
      for (let k = 0; k < 3; k++) { const c = area * rgb[k] * pool.color[i * 4 + k]; color[k] += c; power += c; }
      for (let k = 0; k < 3; k++) position[k] += pool.position[i * 3 + k] * power;
      total += power;
    }
  }
  const peak = Math.max(...color);
  if (!(peak > 0)) return { position, color: [1, 1, 1], intensity: 0 };
  return { position: position.map(v => v / total), color: color.map(v => v / peak), intensity: Math.min(30, peak * GLOW_GAIN) };
}

// Draw-time values are sampled from the live graph even when scrubbing a recorded pool.
export function materialView(view, sim, time) {
  const byId = new Map(sim.emitters.map(e => [e.def.id, e]));
  return { time: view.time, emitters: view.emitters.map(e => ({
    def: e.def, pool: e.pool, get gpu() { return e.gpu ?? null; }, origin: e.origin ?? byId.get(e.def.id)?.origin,
    materialDriver: byId.get(e.def.id)?.plan?.material?.(time, 1 / 60) ?? null
  })) };
}

// model: the viewport, for bursts tied to the model's animation.
export function createRuntime({ THREE, scene, camera, renderer, asset: source, quality = 'medium', model = null, sheets = {}, backend = 'auto', onSfx = null, onSfxStop = () => {}, onSfxSpatial = null, onReactiveAudio = null }) {
  const { asset } = applyProfile(source, quality);
  const volumes = asset.volumes.map(v => createWorkerVolume(v));
  const options = simOptions(asset);
  // Particles that collide also hit the sculpted model.
  if (model?.modelRoot && asset.emitters.some(e => e.collision.enabled)) {
    const { collide } = createColliders([...asset.colliders, sceneCollider(model.modelRoot)]);
    options.collide = collide;
  }
  // Three can retain a deleted program as CURRENT_PROGRAM after a runtime is
  // disposed. Reset its binding caches before raw WebGL capability probing.
  renderer.resetState?.();
  const gl = renderer.getContext?.();
  const sceneAudio = source.audioEvents, bindings = sceneAudio?.bindings?.filter(b=>b.enabled) ?? [];
  // Native GPU simulation does not provide birth/death/collision events.
  const needCpuEvents = Boolean(sceneAudio?.reactive?.length) || bindings.some(b=>['birth','death','collision','graphEvent'].includes(b.event));
  const make = gl ? simulationFactory({ gl, createSimulation, preferred:needCpuEvents?'cpu':backend }) : createSimulation;
  const router=onSfx && bindings.length ? createAudioEventRouter(sceneAudio):null;
  const markers=[];
  // Listener and source snapshots at 20Hz prevent unbounded ray queries.
  let lastSpatialTime=-Infinity,lastListener=null,lastSources=new Map(),spatialStates=new Map(),listenerState=null;
  const cameraAt=()=>camera.position.toArray();
  const resetSpatial=()=>{lastSpatialTime=-Infinity;lastListener=null;lastSources.clear();spatialStates.clear();listenerState=null;};
  const refreshSpatial=(time,force=false)=>{
    if(!sceneAudio?.spatial?.enabled||(!force&&time-lastSpatialTime<.05&&time>=lastSpatialTime))return;
    const dt=time-lastSpatialTime,at=cameraAt(),velocity=lastListener&&dt>0&&dt<.5?at.map((x,i)=>(x-lastListener[i])/dt):[0,0,0];
    listenerState={position:at,velocity,forward:camera.getWorldDirection(new THREE.Vector3()).toArray(),up:camera.up.toArray()};
    const next=new Map();
    for(const e of sim.emitters){const position=e.origin??e.def.transform.position,previous=lastSources.get(e.def.id);next.set(e.def.id,{position,velocity:previous&&dt>0&&dt<.5?position.map((x,i)=>(x-previous.position[i])/dt):[0,0,0]});}
    lastSources=next;lastListener=at;lastSpatialTime=time;spatialStates.clear();
  };
  const resolveSpatial=voice=>{
    if(!listenerState)return null;
    const cfg=sceneAudio.spatial;
    const moving=cfg.follow!==false&&voice.emitter?lastSources.get(voice.emitter):null,position=moving?.position??voice.position;
    if(!position)return {gain:1,pan:0,pitch:1,occlusion:0,reverb:0};
    const key=position.join(',')+'|'+(voice.emitter??'');if(spatialStates.has(key))return spatialStates.get(key);
    const state={...spatialAudio({position,velocity:moving?.velocity},listenerState,cfg),position,occlusion:0,reverb:0};
    const dist=Math.hypot(...position.map((n,i)=>n-listenerState.position[i]));
    // Only the actual sculpt/model root can obstruct sound; avoid self-hit at either endpoint.
    if(cfg.occlusion&&model?.modelRoot&&THREE.Raycaster&&dist>.1&&spatialStates.size<8){
      const origin=new THREE.Vector3(...listenerState.position),direction=new THREE.Vector3(...position).sub(origin).normalize();
      const ray=new THREE.Raycaster(origin,direction,.05,dist-.05);
      if(ray.intersectObject(model.modelRoot,true).some(hit=>hit.object.visible!==false&&hit.object.material?.visible!==false))state.occlusion=1;
    }
    // A bounded listener-centered reverb zone captures nearby events; user controls amount/radius.
    state.reverb=(cfg.reverb??0)*Math.max(0,1-dist/(cfg.zoneRadius??5));
    spatialStates.set(key,state);return state;
  };
  const cancelSfx=()=>{markers.length=0;router?.reset();resetSpatial();onSfxStop();};
  const reactivePcm = source.audio && sceneAudio?.reactive?.length ? renderAudioDocument(source.audio) : null;
  const reaction = reactivePcm ? createAudioReaction({...reactivePcm,scene:sceneAudio,parameters:asset.parameters,loop:asset.loop}) : null;
  const updateReaction=(s,values)=>{for(const [id,v] of Object.entries(values))s.setParameter(id,v);};
  const reactiveHooks = reaction?.active ? {beforeStep:(s,t)=>updateReaction(s,reaction.sample(t)),onRewind:s=>updateReaction(s,reaction.restore())}: {};
  const play = (extra = {}) => createTimelinePlayer(asset, { createSimulation: make, simOptions: options, ...reactiveHooks, ...extra });
  const timeline = play({ volumes, onSfx, onSfxStop:cancelSfx, onMarker:router?e=>{if(markers.length<256)markers.push(e)}:null,onTrigger:router?e=>{if(markers.length<256)markers.push(e)}:null, onVolumeTick: dispatchVolumeEvents, onSeekFrame: (s, t) => draw.sync(materialView(s, s, t), camera, t) }), sim = timeline.sim;
  const follow = createSurfaceFollower(sim, scene);
  const player = createScrubber(timeline, volumes.length || reaction?.active ? null : () => createSimulationCache(createTimelinePlayer(asset, { createSimulation, simOptions: options }), asset));
  const follower = model && createModelFollower(timeline, model);
  const textures = new Map();
  const materials = { glsl: VFX_MATERIAL_GLSL, get(id) {
    if (!textures.has(id)) {
      const def = asset.materials.find(m => m.id === id);
      let made = null;
      // A material that cannot be built (for example a missing sprite sheet) draws as the renderer's soft dot.
      try { made = def ? createMaterialTextures(THREE, def, sheets) : null; } catch { made = null; }
      textures.set(id, made);
    }
    return textures.get(id);
  } };
  const draw = createVfxRenderer({ THREE, scene, materials });
  const volumeDraw = volumes.length ? createVolumeRenderer({ THREE, scene }) : null;
  const size = new THREE.Vector2();
  let depth = null, sceneColor = null, width = 0, height = 0;
  const onContextLost = () => {
    cancelSfx();
    // Release renderer-owned GL resources while the old context is lost. Keep
    // Three objects, particle histories and worker fields: their CPU data is
    // still authoritative and Three recreates their GL backing on the next draw.
    draw.releaseNative();
    const geometry = new Set(), materials = new Set(), maps = new Set();
    for (const root of [draw.root, ...(volumeDraw?.objects() ?? [])]) root.traverse(object => {
      if (object.geometry) geometry.add(object.geometry);
      for (const material of [object.material].flat()) if (material) {
        materials.add(material);
        for (const uniform of Object.values(material.uniforms ?? {})) if (uniform.value?.isTexture) maps.add(uniform.value);
      }
    });
    depth?.dispose(); depth = null;
    sceneColor?.dispose(); sceneColor = null;
    draw.setDepthTexture(null); draw.setSceneColor(null); volumeDraw?.setDepthTexture(null);
    for (const g of geometry) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of maps) t.dispose();
    // Re-establish render-target dimensions and uniforms once the context returns.
    width = height = 0;
  };
  gl?.canvas?.addEventListener?.('webglcontextlost', onContextLost);
  return {
    asset, sim, player,
    // dt in seconds; 0 redraws without advancing. A paused player ignores it.
    frame(dt) {
      if (gl?.isContextLost()) return;
      renderer.getDrawingBufferSize(size);
      if (size.x !== width || size.y !== height) {
        ({ x: width, y: height } = size);
        draw.setSize(width, height);
        volumeDraw?.setSize(width, height);
        depth?.setSize(width, height);
        sceneColor?.setSize(width, height);
      }
      // Hold the effect while a volume worker is starting or far behind, so particles and gas stay together.
      let previousTime=player.time;
      if (!volumes.some(v => v.behind > .15)) {
        const replayed=follower?.update();
        if(replayed)sim.drainEvents();
        previousTime=player.time;
        follow();
        player.step(Math.min(dt, .1));
        // Worker volumes are stepped by the player but answer later, so their events are handed on here.
        for (const volume of volumes) dispatchVolumeEvents(volume, sim);
      }
      if (!player.playing) player.bake(4);
      if(reactivePcm&&player.playing&&player.time>previousTime&&onReactiveAudio) onReactiveAudio(reactivePcm,previousTime,asset.loop);
      refreshSpatial(player.time);
      const events=sim.drainEvents(); // linked emitters already reacted; keep the queue empty
      // Only react to actual advancing playback, never scrub/replay/bake.
      if(router && player.playing && player.time>previousTime && player.time-previousTime<=.26){
        const authored=audioFrameCues(asset,previousTime,player.time,bindings.map(b=>b.event),true).slice(0,AUDIO_EVENT_LIMITS.batch);
        const liveEvents=events.filter(e=>Math.round(e.time*60)>=Math.round(previousTime*60)&&Math.round(e.time*60)<Math.round(player.time*60));
        for(const cue of router.ingest([...markers.splice(0),...authored,...liveEvents].slice(0,AUDIO_EVENT_LIMITS.batch))){
          if(sceneAudio.spatial?.enabled&&(cue.position||cue.emitter)){
            const voice={...cue,spatial:true,position:cue.position??lastSources.get(cue.emitter)?.position};
            onSfx({...voice,spatialState:resolveSpatial(voice)},cue.time);
          }else onSfx(cue,cue.time);
        }
      }
      if(sceneAudio?.spatial?.enabled&&onSfxSpatial)onSfxSpatial(resolveSpatial);
      camera.updateMatrixWorld();
      // A volume needs depth on its first visible draw, not only the next frame.
      if (volumeDraw && !depth) {
        depth = createSceneDepth({ THREE, renderer, width, height });
        draw.setDepthTexture(depth.texture);
        volumeDraw.setDepthTexture(depth.texture);
      }
      draw.sync(materialView(player.view, sim, player.time), camera, player.time);
      volumeDraw?.sync(volumes, camera);
      if (draw.stats().needsDepth || volumeDraw?.stats().visible) {
        depth ??= createSceneDepth({ THREE, renderer, width, height });
        draw.setDepthTexture(depth.texture);
        volumeDraw?.setDepthTexture(depth.texture);
        depth.render(scene, camera, [draw.root]);
      }
      if (draw.stats().needsSceneColor) {
        sceneColor ??= createSceneColor({ THREE, renderer, width, height });
        sceneColor.render(scene, camera, [draw.root, ...(volumeDraw?.objects?.() ?? [])]);
        draw.setSceneColor(sceneColor.texture);
      } else if (sceneColor) {
        draw.setSceneColor(null);
        sceneColor.dispose();
        sceneColor = null;
      }
    },
    stats: () => ({ ...sim.stats(), ...draw.stats() }),
    dispose() {
      gl?.canvas?.removeEventListener?.('webglcontextlost', onContextLost);
      draw.dispose();
      volumeDraw?.dispose();
      depth?.dispose();
      sceneColor?.dispose();
      for (const v of volumes) v.dispose();
      for (const t of textures.values()) t?.dispose();
      player.dispose();
    }
  };
}
