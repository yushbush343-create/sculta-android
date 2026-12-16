// After binary-fbx-touch.py, pass a temporary npm prefix containing three@0.180.0.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const load=createRequire(resolve(process.argv[2],'package.json'));
const {FBXLoader}=await import(pathToFileURL(load.resolve('three/examples/jsm/loaders/FBXLoader.js')));
const data=readFileSync('/tmp/Rowan36.fbx');
const root=new FBXLoader().parse(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
const mesh=root.getObjectByProperty('isSkinnedMesh',true);
assert.equal(mesh.skeleton.bones.length,18);
assert.equal(mesh.geometry.attributes.position.count,9912*3);
assert.equal(root.animations.length,1);
const [clip]=root.animations;
assert.equal(clip.name,'Look');
assert.equal(clip.tracks.length,3);
for(const track of clip.tracks) assert.ok(track.values.every(Number.isFinite));
console.log('PASS binary FBX rig, geometry and animation channels');
