import {BASE_LAYER,buildHuman} from './human.mjs';
import {humanHair} from './human-hair.mjs';
import {copySpec} from './character-recipe.mjs';
import { skinMaterial, hexToLinearRgb } from './character-materials.mjs';
import { HUMANOID, validateSkeleton } from './autorig.mjs';
import { createRig } from './rigging-core.mjs';
import { createClip, createEditableTrack, sampleClip, setKeyCurve } from './animation-editor.mjs';
import { createProject, packProject, unpackProject } from './project-core.mjs';
import { exportAsciiFbx } from './fbx-export-core.mjs';

const FORMAT = 'sculta-character', VERSION = 1;
const DEFAULT_HAIR = { strands:80, length:.12, seed:1, curl:0, color:'#6f583e' };

// ---- create ---------------------------------------------------------------------------------------------------

function characterSurfaces(spec) {
  const skin = skinMaterial({ tone: spec.skinTone });
  // Vertex colors can only darken, so the skin material is bright enough for both the tone and the painted base layer.
  const tone = hexToLinearRgb(skin.color), cloth = hexToLinearRgb(spec.baseLayer ?? BASE_LAYER);
  const painted = (name, roughness) => ({ name, attachment: 'head', material: { name, color: [1, 1, 1], roughness, metallic: 0 } });
  return { materials: { skin }, parts: [
    { name: 'Body', material: { name: 'Skin', color: tone.map((v, i) => Math.max(v, cloth[i])), roughness: skin.roughness, metallic: 0 } },
    { name: 'Hair', material: { name: 'Hair', color: [1, 1, 1], roughness: .55, metallic: 0 } },
    painted('Eyes', .22), painted('Teeth', .45), painted('Lashes', .8)
  ] };
}

// A person from the sculpted base in human.mjs. `loadHuman()` must have finished.
export function createCharacter(spec = {}) {
  spec=copySpec(spec);
  const s = { name: 'Character', bodyType: 'average', heightMeters: 1.75, proportions: {}, face: {}, skinTone: 'medium', irisColor: '#4a7a8c', ...spec, base: 'human', hair: { ...DEFAULT_HAIR, ...spec.hair } };
  if (typeof s.name !== 'string' || !s.name.trim()) throw new TypeError('A character needs a name.');
  if (!/^#[0-9a-f]{6}$/i.test(s.hair.color)) throw new RangeError('Hair color must be a #rrggbb color.');
  if (!(s.heightMeters > .5 && s.heightMeters < 2.6)) throw new RangeError('Height must be from 0.5 to 2.6 metres.');
  const { materials, parts } = characterSurfaces(s);
  const human = buildHuman({ ...s, skinColor: materials.skin.color, skinMaterial: parts[0].material.color });
  const { group, mesh: hair } = humanHair(human.head, s.hair);
  return {
    // Saved geometry, not the recipe, remains authoritative on reopen.
    spec: s, marks: human.marks, materials, groom: group, facePoints: human.facePoints,
    fitted: { joints: human.joints, influences: human.influences },
    meshes: [human.body, hair, human.eyes, human.teeth, human.lashes].map((mesh, i) => ({ ...parts[i], ...mesh }))
  };
}

// ---- rig --------------------------------------------------------------------------------------------------------

// The base brings its own joints and artist-painted weights; a moved joint keeps the weights.
export function rigCharacter(character, { joints } = {}) {
  const fit = structuredClone(joints ?? character.fitted.joints), bad = validateSkeleton(fit, character.meshes[0].positions);
  if (bad.length) throw new RangeError(`Rigging stopped: ${bad[0]}`);
  const rig = createRig(HUMANOID.map(([id, parentId]) => ({ id, name: id, parentId, position: fit[id].map((v, i) => v - (parentId ? fit[parentId][i] : 0)) })));
  return { ...character, rig, joints: fit, influences: character.fitted.influences };
}

// ---- animate ----------------------------------------------------------------------------------------------------

const rot = (axis, angle) => [axis[0] * Math.sin(angle / 2), axis[1] * Math.sin(angle / 2), axis[2] * Math.sin(angle / 2), Math.cos(angle / 2)];

// A two second wave: the left arm lifts and the forearm swings. Bone ids come from the rig, not from a fixed list.
export function animateCharacter(character,{name,duration,preset='wave'}={}){
  if (!character.rig) throw new Error('Rig the character before animating it.');
  if(!['wave','breathing-idle'].includes(preset))throw Error('Unknown sample motion.');
  if(duration===undefined)duration=preset==='breathing-idle'?3.6:2;
  if(!Number.isFinite(duration)||duration<=0)throw new RangeError('Duration must be positive.');
  name??=preset==='breathing-idle'?'breathing idle':'wave';
  const rest = (id) => character.rig.bones[character.rig.boneIndexById.get(id)].restTransform;
  if(preset==='breathing-idle'){
    // Keep pelvis and legs in their bind pose. A slower exhale and small
    // delayed neck/head counter-motion make this a continuous idle loop.
    const motion=(id,axis,samples)=>{
      const base=rest(id);
      const keys=samples.map(([fraction,angle,scale=1])=>({
        time:fraction*duration,transform:{position:base.position,quaternion:rot(axis,angle),
          scale:base.scale.map(v=>v*scale)}
      }));
      return keys.slice(0,-1).reduce((track,key)=>setKeyCurve(track,key.time,'easeInOut'),createEditableTrack(id,keys));
    };
    const tracks=[
      motion('chest',[1,0,0],[[0,0],[.16,-.014,1.004],[.4,-.035,1.012],[.5,-.033,1.011],[.76,-.011,1.004],[1,0]]),
      motion('neck',[1,0,0],[[0,0],[.24,.006],[.48,.022],[.74,.013],[1,0]]),
      motion('head',[0,1,0],[[0,0],[.24,-.008],[.49,-.014],[.73,.008],[1,0]])
    ];
    return {...character,clip:createClip(name,tracks)};
  }
  const key = (id, time, angle, axis = [0, 0, 1]) => ({ time, transform: { position: rest(id).position, quaternion: rot(axis, angle), scale: [1, 1, 1] } });
  const lift = createEditableTrack('shoulder.L', [key('shoulder.L', 0, 0), key('shoulder.L', duration * .25, 1.1), key('shoulder.L', duration * .75, 1.1), key('shoulder.L', duration, 0)]);
  const swing = createEditableTrack('elbow.L', [key('elbow.L', 0, 0), key('elbow.L', duration * .4, .5), key('elbow.L', duration * .6, -.5), key('elbow.L', duration, 0)]);
  const easedLift = [0, duration * .75].reduce((t, time) => setKeyCurve(t, time, 'easeInOut'), lift);
  return { ...character, clip: createClip(name, [easedLift, swing]) };
}

export function poseAt(character, time) {
  if (!Number.isFinite(time)) throw new TypeError('Rig playback time must be finite.');
  const pose = sampleClip(character.clip, time);
  return character.rig.bones.map((bone) => ({
    boneId: bone.id,
    transform: pose[bone.id] ?? structuredClone(bone.restTransform)
  }));
}

// ---- save and reopen --------------------------------------------------------------------------------------------

function glb(meshes, extras) {
  const chunks = [], views = [], accessors = [];
  let offset = 0;
  const push = (bytes) => { chunks.push(bytes); const v = { buffer: 0, byteOffset: offset, byteLength: bytes.byteLength }; offset += bytes.byteLength; views.push(v); return views.length - 1; };
  const primitives = meshes.map((m) => {
    const pos = Float32Array.from(m.positions), idx = Uint32Array.from(m.indices), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], pos[i + a]); hi[a] = Math.max(hi[a], pos[i + a]); }
    accessors.push({ bufferView: push(new Uint8Array(pos.buffer)), componentType: 5126, count: pos.length / 3, type: 'VEC3', min: lo, max: hi });
    accessors.push({ bufferView: push(new Uint8Array(idx.buffer)), componentType: 5125, count: idx.length, type: 'SCALAR' });
    const primitive={attributes:{POSITION:accessors.length-2},indices:accessors.length-1};
    if(m.colors){
      const colors=Float32Array.from(m.colors);
      primitive.attributes.COLOR_0=accessors.length;
      accessors.push({bufferView:push(new Uint8Array(colors.buffer)),componentType:5126,count:colors.length/3,type:'VEC3'});
    }
    if(m.uvs){
      const uv=Float32Array.from(m.uvs);
      primitive.attributes.TEXCOORD_0=accessors.length;
      accessors.push({bufferView:push(new Uint8Array(uv.buffer)),componentType:5126,count:uv.length/2,type:'VEC2'});
    }
    return primitive;
  });
  const bin = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) { bin.set(c, at); at += c.byteLength; }
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'Sculta Mobile', extras },
    scene: 0, scenes: [{ nodes: meshes.map((_, i) => i) }], nodes: meshes.map((m, i) => ({ name: m.name, mesh: i })),
    meshes: meshes.map((m, i) => ({ name: m.name, primitives: [primitives[i]] })), accessors, bufferViews: views, buffers: [{ byteLength: bin.length }]
  });
  const text = new TextEncoder().encode(json), jsonLen = Math.ceil(text.length / 4) * 4, binLen = Math.ceil(bin.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + jsonLen + 8 + binLen).fill(0x20), view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLen, true); view.setUint32(16, 0x4e4f534a, true); out.set(text, 20);
  view.setUint32(20 + jsonLen, binLen, true); view.setUint32(24 + jsonLen, 0x004e4942, true);
  out.fill(0, 28 + jsonLen); out.set(bin, 28 + jsonLen);
  return out;
}

function readGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 28 || view.getUint32(0, true) !== 0x46546c67) throw new Error('Character scene is not a GLB.');
  const jsonLen = view.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  const bin = bytes.subarray(28 + jsonLen);
  function attribute(index, type, layout, ArrayType) {
    const a = json.accessors[index], v = json.bufferViews[a.bufferView];
    const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const length = a.count * (layout === 'VEC3' ? 3 : layout === 'VEC2' ? 2 : 1) * ArrayType.BYTES_PER_ELEMENT;
    if (a.componentType !== type || a.type !== layout || v.buffer !== 0 || v.byteStride ||
        !Number.isSafeInteger(length) || length < 0 || start < 0 || start + length > bin.length ||
        length > v.byteLength - (a.byteOffset ?? 0)) throw new Error('Saved character geometry is invalid.');
    return new ArrayType(bin.slice(start, start + length).buffer);
  }
  function geometry(meshIndex) {
    const primitive = json.meshes[meshIndex].primitives[0];
    const positions = attribute(primitive.attributes.POSITION, 5126, 'VEC3', Float32Array);
    const indices = attribute(primitive.indices, 5125, 'SCALAR', Uint32Array);
    if (!positions.length || !indices.length || indices.length % 3 ||
        positions.some(v => !Number.isFinite(v)) || indices.some(i => i >= positions.length / 3)) {
      throw new Error('Saved character geometry is invalid.');
    }
    const uvIndex=primitive.attributes.TEXCOORD_0;
    const uvs=uvIndex==null?null:attribute(uvIndex,5126,'VEC2',Float32Array);
    if(uvs&&(uvs.length!==positions.length/3*2||uvs.some(v=>!Number.isFinite(v))))throw new Error('Saved hair UVs are invalid.');
    const colorIndex=primitive.attributes.COLOR_0;
    const colors=colorIndex==null?null:attribute(colorIndex,5126,'VEC3',Float32Array);
    if(colors&&(colors.length!==positions.length||colors.some(v=>!Number.isFinite(v)||v<0||v>1)))throw new Error('Saved skin vertex colors are invalid.');
    return {positions,indices,...(uvs?{uvs}:{}),...(colors?{colors}:{})};
  }
  return { json, geometry };
}

export function saveCharacter(character) {
  if (!character.rig || !character.clip) throw new Error('Rig and animate the character before saving.');
  const doc = {
    format: FORMAT, version: VERSION, spec: character.spec, joints: character.joints, influences: character.influences,
    facePoints:character.facePoints,
    marks:character.marks,
    clip: { name: character.clip.name, tracks: character.clip.tracks.map((t) => ({ track: t.track, curves: t.curves })) }
  };
  const project = createProject({
    name: character.spec.name, script: `// ${character.spec.name}: generated by the character workflow`, sceneSnapshot: null,
    rigs: [{ meshObjectId: 'Body', bones: character.rig.bones, tracks: character.clip.tracks.map((t) => t.track) }]
  });
  return packProject(project, glb(character.meshes, doc));
}

export function openCharacter(file) {
  const { project, bytes } = unpackProject(file);
  if (!bytes) throw new Error('This project has no character scene.');
  const { json, geometry } = readGlb(bytes), doc = json.asset?.extras;
  if (doc?.format !== FORMAT) throw new TypeError('This project was not made by the character workflow.');
  if (doc.version !== VERSION) throw new RangeError(`Unsupported character version: ${doc.version}.`);
  const spec = doc.spec;
  const { materials, parts } = characterSurfaces(spec);
  if (parts.length !== json.meshes.length || parts.some((part, i) => part.name !== json.meshes[i].name)) {
    throw new Error('The saved mesh does not match its description.');
  }
  const meshes = parts.map((part, i) => ({ ...part, ...geometry(i) }));
  const tracks = doc.clip.tracks.map((t) => createEditableTrack(t.track.objectId, t.track.keyframes, t.curves));
  const bones = project.rigs.find((entry) => entry.meshObjectId === 'Body')?.bones;
  const rig = createRig(bones);
  if (!Array.isArray(doc.influences) || doc.influences.length !== meshes[0].positions.length / 3) {
    throw new Error('Saved skin weights do not fit this mesh.');
  }
  return { spec, marks: doc.marks, materials, meshes, rig, facePoints:doc.facePoints, influences: doc.influences, joints: doc.joints, clip: createClip(doc.clip.name, tracks), project };
}

// ---- export -----------------------------------------------------------------------------------------------------

// Mesh and materials as ASCII FBX. Bone animation is not written here: the app's binary FBX path needs the live scene.
export function exportCharacterFbx(character) {
  return exportAsciiFbx(character.meshes, { name: character.spec.name });
}

export { sampleClip };
