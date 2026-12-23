import {BASE_LAYER,boneNames,buildHuman,buildOf,checkRig,hairGround,humanRig,shapePoints} from './human.mjs';
import {bodyMuscles,muscleBulk,paintMuscles} from './muscles.mjs';
import {humanHair} from './human-hair.mjs';
import {dressHuman,pressHair,tear} from './human-wear.mjs';
import {growHair,growsHair,hairParts} from './strands.mjs';
import {looseParts} from './chains.mjs';
import {personWalk} from './gait.mjs';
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
  const painted = (name, roughness, more = {}) => ({ name, attachment: 'head', material: { name, color: [1, 1, 1], roughness, metallic: 0, ...more } });
  // With skin maps on, colour and roughness come from the textures in human-skin.mjs.
  if (spec.surface) return { materials: { skin }, parts: [
    { name: 'Body', material: { name: 'Skin', color: [1, 1, 1], roughness: 1, metallic: 0 } },
    { name: 'Hair', material: { name: 'Hair', color: [1, 1, 1], roughness: .6, metallic: 0 } },
    painted('Eyes', .12), painted('Teeth', .3), painted('Lashes', .75, { blend: true })
  ] };
  return { materials: { skin }, parts: [
    { name: 'Body', material: { name: 'Skin', color: tone.map((v, i) => Math.max(v, cloth[i])), roughness: skin.roughness, metallic: 0 } },
    { name: 'Hair', material: { name: 'Hair', color: [1, 1, 1], roughness: .55, metallic: 0 } },
    painted('Eyes', .22), painted('Teeth', .45), painted('Lashes', .8)
  ] };
}

// A person from the sculpted base in human.mjs. `prepareHuman(spec)` must have finished.
export function createCharacter(spec = {}) {
  spec=copySpec(spec);
  const s = { name: 'Character', bodyType: 'average', heightMeters: 1.75, proportions: {}, face: {}, skinTone: 'medium', irisColor: '#4a7a8c', ...spec, base: 'human', hair: { ...DEFAULT_HAIR, ...spec.hair } };
  if (s.surface !== undefined && ![0, 512, 1024].includes(s.surface)) throw new RangeError('Skin maps are 512 or 1024 pixels, or 0 for vertex colors.');
  // Grown hair is painted on cards. Without pictures the sculpted locks stand in.
  if (!s.surface && s.hair.id === 'strands') s.hair = { ...s.hair, id: undefined };
  if (typeof s.name !== 'string' || !s.name.trim()) throw new TypeError('A character needs a name.');
  if (!/^#[0-9a-f]{6}$/i.test(s.hair.color)) throw new RangeError('Hair color must be a #rrggbb color.');
  if (!(s.heightMeters > .5 && s.heightMeters < 2.6)) throw new RangeError('Height must be from 0.5 to 2.6 metres.');
  checkRig(s);
  const { materials, parts } = characterSurfaces(s), shape = shapePoints(s);
  const human = buildHuman({ ...s, skinColor: materials.skin.color, skinMaterial: parts[0].material.color }, shape);
  const { group, mesh: locks } = s.hair.id ? { group: null } : humanHair(human.head, s.hair);
  const { parts: worn, hidden, cover } = dressHuman(s, shape, human.body, human.head.center);
  // Grown hair rests on the skin and on whatever is worn over it.
  let strands = null, grown = [];
  if (s.surface && growsHair(s)) {
    strands = growHair(s, hairGround(shape), { center: human.head.center, headH: human.head.headH, covered: cover, cloth: worn.filter(p => !['hair', 'hat'].includes(p.kind)).map(p => ({ points: p.positions.subarray(0, 3 * p.outer), normals: p.normals })) });
    const hat = worn.find(p => p.kind === 'hat');
    if (hat) strands.press = top => pressHair(top, { positions: hat.positions, indices: hat.indices, faces: hat.outerIndices.length / 3 }, human.head.center);
    grown = hairParts(strands, s);
  }
  const own = s.hair.id === 'strands', hair = locks ?? (own ? grown.find(p => p.name === 'Hair') : worn.shift());
  if (own) grown = grown.filter(p => p.name !== 'Hair');
  if (!locks) parts[1].material = { ...parts[1].material, cutout: .35 };
  // Moving muscles hold the skin and everything worn over it.
  let muscles = [];
  if (s.muscles !== undefined && !(s.muscles >= 0 && s.muscles <= 2)) throw new RangeError('Moving muscles must be from 0 to 2.');
  if (s.muscles && human.bones) {
    muscles = bodyMuscles(human.bones, { ...human.body, influences: human.influences }, boneNames('full'), muscleBulk(buildOf(s), s.muscles));
    human.influences = paintMuscles({ ...human.body, influences: human.influences }, muscles);
    for (const part of [...worn, ...grown.filter(p => p.name === 'Body_hair')]) part.influences = paintMuscles(part, muscles);
  }
  // Long hair and skirts hang on bones of their own.
  let loose = [];
  if (s.swing !== undefined && !(s.swing >= 0 && s.swing <= 1)) throw new RangeError('Swing must be from 0 to 1.');
  if (s.swing) loose = looseParts({ hair, guides: own && hair ? strands.strands.filter(g => g.region === 'scalp' && g.index < 120).flatMap(g => [...g.points]) : null, worn, head: human.head, joints: human.joints, swing: s.swing, first: boneNames(s.rig ?? 'light').length + muscles.length });
  const cloth = worn.map(part => ({ ...part, material: { name: part.name, color: [1, 1, 1], roughness: part.kind === 'shoes' ? .5 : .86, metallic: 0, ...(part.item.damage ? { cutout: .5 } : {}) },
    texture: { ...part.texture, ...(part.item.damage || part.item.dirt ? { finish: (map, width) => tear(map, width, { damage: part.item.damage, dirt: part.item.dirt, seed: s.hair.seed }) } : {}) } }));
  return {
    // Saved geometry, not the recipe, remains authoritative on reopen.
    spec: s, marks: human.marks, materials, groom: group, ...(strands ? { strands } : {}), facePoints: human.facePoints,
    fitted: { joints: human.joints, influences: human.influences, ...(human.bones ? { bones: human.bones } : {}), ...(muscles.length ? { muscles: muscles.map(({ def, place }) => ({ ...def, rest: place.map((v, c) => v - human.bones[def.parent][c]) })) } : {}), ...(loose.length ? { loose } : {}) },
    meshes: [{ ...human.body, hidden }, hair, human.eyes, human.teeth, human.lashes].map((mesh, i) => mesh && { ...mesh, ...parts[i] }).filter(Boolean).concat(grown, cloth)
  };
}

// ---- rig --------------------------------------------------------------------------------------------------------

// The base brings its own joints and artist-painted weights; a moved joint keeps the weights.
export function rigCharacter(character, { joints } = {}) {
  const fit = structuredClone(joints ?? character.fitted.joints), bad = validateSkeleton(fit, character.meshes[0].positions), full = character.fitted.bones;
  if (bad.length) throw new RangeError(`Rigging stopped: ${bad[0]}`);
  let at = fit, bones = HUMANOID, extra = {};
  if (full) {
    // Fingers, toes, jaw and the bones that follow others move with the main joint that owns them.
    const { bones: list, followers } = humanRig(), shift = Object.fromEntries(Object.keys(fit).map(id => [id, fit[id].map((v, c) => v - character.fitted.joints[id][c])]));
    at = {}; bones = list;
    for (const [id, , owner] of list) at[id] = full[id].map((v, c) => v + shift[owner][c]);
    extra = { followers: followers.map(({ at: spot, ...def }) => {
      const here = typeof spot === 'string' ? at[spot] : at[spot[0]].map((v, c) => v + (at[spot[1]][c] - v) * spot[2]);
      return { ...def, rest: here.map((v, c) => v - at[def.parent][c]) };
    }).concat(character.fitted.muscles ?? []) };
  }
  const { loose } = character.fitted, home = full ?? character.fitted.joints;
  if (loose) extra.springs = loose.map(({ name, parent, joints: p, swing, gravity, next }) => {
    const step = p.slice(1).map((v, i) => v.map((x, c) => x - p[i][c]));
    return { ids: step.map((_, i) => `${name}_${i + 1}`), parent, rest: [p[0].map((v, c) => v - home[parent][c]), ...step.slice(0, -1)], tip: step.at(-1), swing, gravity, ...(next === undefined ? {} : { next }) };
  });
  const rig = createRig(bones.map(([id, parentId]) => ({ id, name: id, parentId, position: at[id].map((v, i) => v - (parentId ? at[parentId][i] : 0)) })));
  return { ...character, rig, ...extra, joints: fit, influences: character.fitted.influences };
}

// ---- animate ----------------------------------------------------------------------------------------------------

const rot = (axis, angle) => [axis[0] * Math.sin(angle / 2), axis[1] * Math.sin(angle / 2), axis[2] * Math.sin(angle / 2), Math.cos(angle / 2)];

// A two second wave: the left arm lifts and the forearm swings. Bone ids come from the rig, not from a fixed list.
export function animateCharacter(character,{name,duration,preset='wave'}={}){
  if (!character.rig) throw new Error('Rig the character before animating it.');
  if(!['wave','breathing-idle','walk'].includes(preset))throw Error('Unknown sample motion.');
  if(preset==='walk') return walking(character,name??'walk');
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
  const high = character.followers ? .85 : 1.1; // the collarbone adds its own share
  const lift = createEditableTrack('shoulder.L', [key('shoulder.L', 0, 0), key('shoulder.L', duration * .25, high), key('shoulder.L', duration * .75, high), key('shoulder.L', duration, 0)]);
  const swing = createEditableTrack('elbow.L', [key('elbow.L', 0, 0), key('elbow.L', duration * .4, .5), key('elbow.L', duration * .6, -.5), key('elbow.L', duration, 0)]);
  const easedLift = [0, duration * .75].reduce((t, time) => setKeyCurve(t, time, 'easeInOut'), lift);
  return { ...character, clip: createClip(name, [easedLift, swing]) };
}

// A walk in place. The feet move back at motion.speed metres per second while they stand.
function walking(character,name){
  const {positions:p}=character.meshes[0],H=character.marks.height,at={},joints=character.rig.bones.map(b=>{const up=b.parentId?at[b.parentId]:[0,0,0];at[b.id]=b.restTransform.position.map((v,c)=>v+up[c]);return [b.id,b.parentId,at[b.id]];});
  let heel=null,toe=null;
  for(let i=0;i<p.length;i+=3) if(p[i]>0&&p[i+1]<.012*H){if(!heel||p[i+2]<heel[2]) heel=[p[i],p[i+1],p[i+2]];if(!toe||p[i+2]>toe[2]) toe=[p[i],p[i+1],p[i+2]];}
  const made=personWalk(joints,{heel,toe},H),rest=id=>character.rig.bones[character.rig.boneIndexById.get(id)].restTransform,root=joints[0][0];
  const tracks=joints.map(([id])=>id).filter(id=>made.turns.has(id)||id===root).map(id=>createEditableTrack(id,made.times.map((time,k)=>({time,transform:{position:id===root?made.places[k].toArray():rest(id).position,quaternion:(made.turns.get(id)?.[k].toArray())??[0,0,0,1],scale:rest(id).scale}}))));
  return {...character,clip:createClip(name,tracks),motion:{speed:made.speed}};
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
    ...(character.followers ? { followers: character.followers } : {}), ...(character.springs ? { springs: character.springs } : {}),
    parts: character.meshes.map(({ name, attachment, material, influences }) => ({ name, attachment, material, influences })),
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
  const { materials, parts: listed } = characterSurfaces(spec), parts = Array.isArray(doc.parts) ? doc.parts : listed;
  if (parts.length !== json.meshes.length || parts.some((part, i) => part.name !== json.meshes[i].name)) {
    throw new Error('The saved mesh does not match its description.');
  }
  const meshes = parts.map((part, i) => ({ ...part, ...geometry(i) }));
  for (const m of meshes) if (!m.influences) delete m.influences;
  const tracks = doc.clip.tracks.map((t) => createEditableTrack(t.track.objectId, t.track.keyframes, t.curves));
  const bones = project.rigs.find((entry) => entry.meshObjectId === 'Body')?.bones;
  const rig = createRig(bones);
  if (!Array.isArray(doc.influences) || doc.influences.length !== meshes[0].positions.length / 3) {
    throw new Error('Saved skin weights do not fit this mesh.');
  }
  return { spec, marks: doc.marks, materials, meshes, rig, ...(doc.followers ? { followers: doc.followers } : {}), ...(doc.springs ? { springs: doc.springs } : {}), facePoints:doc.facePoints, influences: doc.influences, joints: doc.joints, clip: createClip(doc.clip.name, tracks), project };
}

// ---- export -----------------------------------------------------------------------------------------------------

// Mesh and materials as ASCII FBX. Bone animation is not written here: the app's binary FBX path needs the live scene.
export function exportCharacterFbx(character) {
  return exportAsciiFbx(character.meshes, { name: character.spec.name });
}

export { sampleClip };
