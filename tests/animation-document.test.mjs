import test from 'node:test';
import assert from 'node:assert/strict';
import {createAnimationDocument, serializeAnimationDocument, parseAnimationDocument}
  from '../app/src/main/assets/js/animation-document.mjs';
import {createAnimationTrack} from '../app/src/main/assets/js/animation-core.mjs';

const pose = x => ({position:[x,0,0], quaternion:[0,0,0,1], scale:[1,1,1]});
const track = createAnimationTrack('actor', [{time:0, transform:pose(1), ease:[0,0,1,1]}], true);
const bone = {objectId:'actor', boneId:'arm', parentId:null, bind:pose(1), rest:pose(2)};
function fixture() {
  return createAnimationDocument({
    metersPerUnit:0.01, animationTracks:[track], bones:[bone],
    boneTracks:[{...track, boneId:'arm'}],
    morphTracks:[{objectId:'actor', morphId:'smile', keyframes:[{time:0.25,value:-0.2},{time:0,value:0}]}]
  });
}

test('legacy tracks preserve easing and step without guessing scale', () => {
  const doc = parseAnimationDocument(JSON.stringify([track]));
  assert.deepEqual(doc.animationTracks,[track]);
  assert.equal(doc.metersPerUnit,null);
  assert.deepEqual(parseAnimationDocument(serializeAnimationDocument(doc)),doc);
});

test('v1 round trip retains local bind, rest, stable IDs and sorted morph keys', () => {
  const doc = fixture();
  assert.equal(doc.version,1);
  assert.equal(doc.timeUnit,'seconds');
  assert.equal(doc.quaternionOrder,'xyzw');
  assert.deepEqual(doc.bones,[bone]);
  assert.deepEqual(doc.boneTracks,[{...track,boneId:'arm'}]);
  assert.equal(doc.morphTracks[0].keyframes[1].value,-0.2);
  assert.deepEqual(parseAnimationDocument(serializeAnimationDocument(doc)),doc);
  doc.bones[0].rest.position[0] = 3;
  assert.equal(bone.rest.position[0],2);
});

test('bone parents resolve independent of order and stay scoped to one object', () => {
  const child = {...bone,boneId:'hand',parentId:'arm'};
  const other = {...bone,objectId:'other'};
  assert.equal(createAnimationDocument({bones:[child,other,bone]}).bones.length,3);
  assert.throws(()=>createAnimationDocument({bones:[child,other]}),/parent/i);
  assert.throws(()=>createAnimationDocument({bones:[child,{...bone,parentId:'hand'}]}),/cycle/i);
});

test('reject incompatible metadata, bad transforms, aliases and malformed channels', () => {
  for (const mutate of [
    d=>d.version++, d=>delete d.version, d=>d.timeUnit='frames', d=>d.metersPerUnit=0,
    d=>d.quaternionOrder='wxyz', d=>delete d.bones[0].bind,
    d=>d.bones[0].rest.position[0]=null, d=>d.boneTracks[0].boneId='missing',
    d=>d.bones.push(bone), d=>d.animationTracks.push(track),
    d=>d.morphTracks.push(d.morphTracks[0]), d=>d.morphTracks[0].keyframes[0].value=null,
    d=>d.morphTracks[0].keyframes[0].time=0.25
  ]) {
    const doc = fixture();
    mutate(doc);
    assert.throws(()=>parseAnimationDocument(JSON.stringify(doc)),String(mutate));
  }
});

test('bound the total key count across channel types', () => {
  const doc = fixture();
  doc.morphTracks[0].keyframes = Array.from({length:10000},(_,i)=>({time:i/10,value:0}));
  assert.throws(()=>serializeAnimationDocument(doc),/limit/i);
});

test('project v3 object tracks survive document serialization and project v5 reopen', async () => {
  const {createProject, parseProject, updateProject, serializeProject} =
    await import('../app/src/main/assets/js/project-core.mjs');
  const source = createProject({name:'Actor', script:'box(1,1,1)', animationTracks:[track]});
  const old = parseProject(JSON.stringify({...source, version:3}));
  const doc = parseAnimationDocument(JSON.stringify(old.animationTracks));
  const restored = parseAnimationDocument(serializeAnimationDocument(doc));
  const reopened = parseProject(serializeProject(updateProject(old, {animationTracks:restored.animationTracks})));
  assert.equal(reopened.version,5);
  assert.deepEqual(reopened.animationTracks,[track]);
});
