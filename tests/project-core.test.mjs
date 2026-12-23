import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, parseProject, serializeProject, updateProject } from '../app/src/main/assets/js/project-core.mjs';

test('creates a named version-5 project with an optional scene snapshot', () => {
  const project = createProject(
    { name: 'Gear Pair', script: 'units("mm")\nbox(2, 2, 2)', sceneSnapshot: { format: 'glb', data: 'AAECAw==' } },
    { now: '2026-12-11T00:00:00.000Z', id: 'project-1' }
  );
  assert.deepEqual(project, {
    format: 'sculta-project',
    version: 5,
    id: 'project-1',
    name: 'Gear Pair',
    script: 'units("mm")\nbox(2, 2, 2)',
    sceneSnapshot: { format: 'glb', data: 'AAECAw==' },
    animationTracks: [],
    importedClip: 0,
    animationTime: 0,
    rigs: [],
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z'
  });
});

test('updates project content while preserving identity, creation time, and an unchanged scene snapshot', () => {
  const original = createProject(
    { name: 'Draft', script: 'box(1,1,1)', sceneSnapshot: { format: 'glb', data: 'AAECAw==' } },
    { now: '2026-12-01T00:00:00.000Z', id: 'p1' }
  );
  const updated = updateProject(original, { name: 'Final', script: 'box(2,2,2)' }, { now: '2026-12-11T00:00:00.000Z' });
  assert.equal(updated.id, 'p1');
  assert.equal(updated.createdAt, original.createdAt);
  assert.equal(updated.updatedAt, '2026-12-11T00:00:00.000Z');
  assert.equal(updated.name, 'Final');
  assert.equal(updated.script, 'box(2,2,2)');
  assert.deepEqual(updated.sceneSnapshot, original.sceneSnapshot);
});

test('serializes and parses a project without losing its script or scene snapshot', () => {
  const project = createProject(
    { name: '  My Model  ', script: 'units("mm")\nbox(5, 6, 7)', sceneSnapshot: { format: 'glb', data: 'AAECAw==' } },
    { now: '2026-12-11T00:00:00.000Z', id: 'p2' }
  );
  const restored = parseProject(serializeProject(project));
  assert.deepEqual(restored, project);
  assert.equal(restored.name, 'My Model');
});

test('migrates version-1 script-only projects to version 5 without losing content', () => {
  const legacy = {
    format: 'sculta-project', version: 1, id: 'legacy-1', name: 'Legacy',
    script: 'box(1,1,1)', createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z'
  };
  const migrated = parseProject(legacy);
  assert.equal(migrated.version, 5);
  assert.equal(migrated.name, 'Legacy');
  assert.equal(migrated.script, 'box(1,1,1)');
  assert.equal(migrated.sceneSnapshot, null);
});

test('rejects invalid project names, empty scripts, unsupported versions, and malformed files', () => {
  assert.throws(() => createProject({ name: '  ', script: 'box(1,1,1)' }), /name/i);
  assert.throws(() => createProject({ name: 'Good', script: '   ' }), /script/i);
  assert.throws(() => parseProject('{broken'), /project file/i);
  assert.throws(() => parseProject({ format: 'sculta-project', version: 99 }), /version/i);
});

test('rejects invalid or oversized scene snapshots', () => {
  assert.throws(() => createProject({ name: 'Good', script: 'box(1,1,1)', sceneSnapshot: { format: 'obj', data: 'AAECAw==' } }), /snapshot|format/i);
  assert.throws(() => createProject({ name: 'Good', script: 'box(1,1,1)', sceneSnapshot: { format: 'glb', data: 'not-base64!' } }), /base64/i);
  assert.throws(() => createProject({ name: 'Good', script: 'box(1,1,1)', sceneSnapshot: { format: 'glb', data: 'A'.repeat(16 * 1024 * 1024 + 4) } }), /size|large|limit/i);
});

test('round-trips the largest supported embedded scene without exhausting the stack', () => {
  const data = 'A'.repeat(16 * 1024 * 1024 - 2) + '==';
  const sceneSnapshot = { format: 'glb', data };
  const project = createProject({ name: 'Textured character', script: 'box(1,1,1)', sceneSnapshot });
  assert.equal(parseProject(serializeProject(project)).sceneSnapshot.data, data);
});

test('embedded scenes reject invalid alphabet, internal padding and trailing whitespace', () => {
  for (const data of ['AA-A', 'AA_A', 'AA==AAAA', 'A===', 'AAAA\nAAA', 'AAAAAAA\n']) {
    assert.throws(() => createProject({
      name: 'Character', script: 'box(1,1,1)', sceneSnapshot: { format: 'glb', data }
    }), /valid base64/);
  }
});

test('rejects oversized project names and scripts', () => {
  assert.throws(() => createProject({ name: 'x'.repeat(121), script: 'box(1,1,1)' }), /name/i);
  assert.throws(() => createProject({ name: 'Good', script: 'x'.repeat(1_000_001) }), /script/i);
});


test('stores and restores validated animation tracks in version-5 projects', () => {
  const animationTracks = [{
    objectId: 'anim-object-1',
    keyframes: [
      { time: 0, transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { time: 2.5, transform: { position: [5, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
    ]
  }];
  const project = createProject({ name: 'Animated', script: 'box(1,1,1)', animationTracks, animationTime: 1.25 }, { now: '2026-12-11T00:00:00.000Z', id: 'anim-1' });
  assert.equal(project.version, 5);
  assert.deepEqual(project.animationTracks, animationTracks);
  assert.equal(project.animationTime, 1.25);
  assert.deepEqual(parseProject(serializeProject(project)), project);
});

test('defaults missing animation data for older projects and rejects malformed tracks', () => {
  const legacy = {
    format: 'sculta-project', version: 2, id: 'v2', name: 'Old',
    script: 'box(1,1,1)', sceneSnapshot: null,
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z'
  };
  const migrated = parseProject(legacy);
  assert.equal(migrated.version, 5);
  assert.deepEqual(migrated.animationTracks, []);
  assert.equal(migrated.animationTime, 0);
  assert.throws(() => createProject({
    name: 'Bad', script: 'box(1,1,1)',
    animationTracks: [{ objectId: '', keyframes: [] }]
  }), /target|object|id/i);
});


test('stores skeletal rig definitions and bone animation tracks in version-5 projects', () => {
  const rigs = [{
    meshObjectId: 'mesh-stable-1',
    bones: [
      { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, -1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'tip', name: 'Tip', parentId: 'root', restTransform: { position: [0, 2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
    ],
    tracks: [{
      objectId: 'tip',
      keyframes: [
        { time: 0, transform: { position: [0, 2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { time: 1, transform: { position: [0, 2, 0], quaternion: [0, 0.5, 0, 0.8660254], scale: [1, 1, 1] } }
      ]
    }]
  }];
  const project = createProject({ name: 'Rigged', script: 'box(1,1,1)', rigs, animationTime: 0.5 }, { id: 'rigged-1', now: '2026-12-11T00:00:00.000Z' });
  assert.equal(project.version, 5);
  assert.deepEqual(project.rigs, rigs);
  assert.deepEqual(parseProject(serializeProject(project)), project);
});

test('rejects invalid skeletal rig references, duplicate mesh IDs, and unknown bone tracks', () => {
  const bone = { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } };
  const validRig = { meshObjectId: 'mesh-1', bones: [bone], tracks: [] };
  assert.throws(() => createProject({ name: 'Bad', script: 'box(1,1,1)', rigs: [{ ...validRig, meshObjectId: '' }] }), /mesh|ID/i);
  assert.throws(() => createProject({ name: 'Bad', script: 'box(1,1,1)', rigs: [validRig, validRig] }), /unique|duplicate/i);
  assert.throws(() => createProject({ name: 'Bad', script: 'box(1,1,1)', rigs: [{ ...validRig, tracks: [{ objectId: 'missing-bone', keyframes: [] }] }] }), /bone|target/i);
});

test('migrates version-3 projects to version 5 with no skeletal rig metadata', () => {
  const legacy = {
    format: 'sculta-project', version: 3, id: 'v3', name: 'Old', script: 'box(1,1,1)',
    sceneSnapshot: null, animationTracks: [], animationTime: 0,
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z'
  };
  const migrated = parseProject(legacy);
  assert.equal(migrated.version, 5);
  assert.deepEqual(migrated.rigs, []);
});

test('migrates version-4 projects to version 5 preserving rigs without extensions', () => {
  const legacyV4 = {
    format: 'sculta-project', version: 4, id: 'v4', name: 'V4 Rig', script: 'box(1,1,1)',
    sceneSnapshot: null, animationTracks: [], animationTime: 0,
    rigs: [{
      meshObjectId: 'mesh-v4',
      bones: [{ id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }],
      tracks: []
    }],
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z'
  };
  const migrated = parseProject(legacyV4);
  assert.equal(migrated.version, 5);
  assert.equal(migrated.rigs.length, 1);
  assert.equal(migrated.rigs[0].meshObjectId, 'mesh-v4');
  assert.equal('extension' in migrated.rigs[0], false);
});

test('preserves validated rig extensions through version-5 save and reopen', () => {
  const extension = {
    schema: 'sculta.rig-ext',
    version: 1,
    boneMeta: { tip: { side: 'C', tags: ['end'], length: 2 } },
    constraints: [{ id: 'c1', type: 'hinge', boneId: 'tip', params: { axis: [1, 0, 0], min: 0, max: 2.2 }, enabled: true, influence: 1 }],
    controls: [],
    landmarks: {},
    faceRig: null,
    correctives: [],
    retargetMaps: [],
    targetProfile: 'roblox'
  };
  const rigs = [{
    meshObjectId: 'mesh-ext-1',
    bones: [
      { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'tip', name: 'Tip', parentId: 'root', restTransform: { position: [0, 2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
    ],
    tracks: [],
    extension
  }];
  const project = createProject({ name: 'Ext Rig', script: 'box(1,1,1)', rigs }, { id: 'ext-1', now: '2026-12-22T00:00:00.000Z' });
  const restored = parseProject(serializeProject(project));
  assert.equal(restored.version, 5);
  assert.deepEqual(restored.rigs[0].extension, extension);
  assert.throws(() => createProject({
    name: 'Bad Ext', script: 'box(1,1,1)',
    rigs: [{ ...rigs[0], extension: { ...extension, constraints: [{ id: 'bad', type: 'hinge', boneId: 'missing', params: {} }] } }]
  }), /unknown boneId/i);
});

test('imported clip selection survives edits and defaults safely for legacy data', () => {
  const project = createProject({ name: 'First', script: 'box(1,1,1)', importedClip: 2 });
  assert.equal(parseProject(serializeProject(updateProject(project, { name: 'Take' }))).importedClip, 2);
  assert.equal(updateProject(project, { importedClip: 0 }).importedClip, 0);
  for (const importedClip of [undefined, -1, 0.2, '3', null]) {
    assert.equal(parseProject({ ...project, importedClip }).importedClip, 0);
  }
});

test('camera round-trip and invalid camera rejection', () => {
  const workspace = {position:[3,4,5], target:[0,0,0]};
  const project = createProject({name:'View',script:'a = box(2,2,2)',workspace});
  assert.deepEqual(parseProject(serializeProject(project)).workspace, workspace);
  assert.throws(() => parseProject({...project, workspace:{...workspace,target:workspace.position}}), /camera/);
});

test('large project package keeps raw scene bytes and rejects truncation and excess size', async () => {
  const {packProject, unpackProject} = await import('../app/src/main/assets/js/project-core.mjs');
  const project = createProject({name:'Large',script:'a = box(1,1,1)'});
  const scene = new Uint8Array(12*1024*1024+1);
  scene.set([103,108,84,70]);
  scene[scene.length-1] = 42;
  const file = packProject(project,scene);
  const restored = unpackProject(file);
  assert.equal(restored.project.name,'Large');
  assert.deepEqual(restored.bytes,scene);
  assert.throws(()=>unpackProject(file.subarray(0,file.length-1)),/damaged/);
  assert.throws(()=>packProject(project,new Uint8Array(25*1024*1024)),/25 MiB/);
});

test('binary size check includes header and UTF-8 metadata at the exact limit', async () => {
  const {packageSize, FILE_LIMIT, packProject} = await import('../app/src/main/assets/js/project-core.mjs');
  const project=createProject({name:'模型',script:'a = box(1,1,1)'});
  const overhead=packProject(project,new Uint8Array()).length;
  assert.equal(packageSize(project,FILE_LIMIT-overhead),FILE_LIMIT);
  assert.throws(()=>packageSize(project,FILE_LIMIT-overhead+1),/25 MiB/);
});

test('strip drafts survive round trips without modifying legacy project layout', () => {
  const stripDraft={name:'Take 1',items:[{
    label:'Cubic wave',source:'imported',duration:1.75,maskTrack:3,
    start:0.25,speed:1,repeat:1.5,blendIn:0,blendOut:0.25,weight:null
  }]};
  const project=createProject({name:'Strips',script:'box(1,1,1)',stripDraft});
  assert.deepEqual(parseProject(serializeProject(project)).stripDraft,stripDraft);
  assert.deepEqual(updateProject(project,{name:'Renamed'}).stripDraft,stripDraft);
  assert.equal(updateProject(project,{stripDraft:null}).stripDraft,undefined);
  assert.throws(()=>updateProject(project,{stripDraft:{...stripDraft,items:[{...stripDraft.items[0],speed:0}]}}),/Invalid saved strip timing/);
});

test('an explicitly carried custom brush round-trips without carrying the rest of the local library',()=>{
 const recipe={name:'Project grooves',settings:{brush:'rake',radius:.75,strength:.45,falloff:'linear',
  alpha:'stamp',curve:'soft',spacing:.14,rotation:-1},stamp:Array.from({length:1024},(_,i)=>i===12?255:0)};
 const project=createProject({name:'Sculpt study',script:'box(1,1,1)',sculptBrush:recipe,customBrushes:[{name:'Private draft'}]});
 assert.deepEqual(project.sculptBrush,recipe);
 assert.ok(!('customBrushes' in project));
 assert.deepEqual(parseProject(serializeProject(project)).sculptBrush,recipe);
 assert.deepEqual(updateProject(project,{name:'Study copy'}).sculptBrush,recipe);
 assert.ok(!('sculptBrush' in updateProject(project,{sculptBrush:null})));
 assert.throws(()=>parseProject({...project,sculptBrush:{...recipe,stamp:[500]}}),/brush stamp/i);
 recipe.stamp[12]=0;
 assert.equal(project.sculptBrush.stamp[12],255);
});
