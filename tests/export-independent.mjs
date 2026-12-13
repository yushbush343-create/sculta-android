// Install three@0.180.0 and gltf-validator into a temporary prefix.
// node tests/export-independent.mjs <fixture directory> <prefix>
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [directory,prefix]=process.argv.slice(2);
const load=createRequire(resolve(prefix,'package.json'));
const {FBXLoader}=await import(pathToFileURL(load.resolve('three/examples/jsm/loaders/FBXLoader.js')));
const data=readFileSync(resolve(directory,'StudioFixture.fbx'));
const root=new FBXLoader().parse(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
const mesh=root.getObjectByProperty('isMesh',true);
const {position,normal,uv}=mesh.geometry.attributes;
assert.equal(position.count,3720);
assert.equal(position.count,normal.count);
assert.equal(position.count,uv.count);
for(const attr of [position,normal,uv]) assert.ok(attr.array.every(Number.isFinite));
const result=await load('gltf-validator').validateBytes(new Uint8Array(readFileSync(resolve(directory,'StudioFixture.glb'))));
console.log('FBX corners',position.count,'GLB issues',result.issues);
assert.equal(result.issues.numErrors+result.issues.numWarnings,0);
