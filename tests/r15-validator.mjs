// After r15-touch.py pass a temporary npm prefix with gltf-validator installed.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const load=createRequire(resolve(process.argv[2],'package.json'));
const result=await load('gltf-validator').validateBytes(readFileSync('/tmp/Harbor37.glb'));
const {numErrors,numWarnings,numInfos,messages}=result.issues;
console.log({numErrors,numWarnings,numInfos,codes:[...new Set(messages.map(m=>m.code))]});
assert.equal(numErrors+numWarnings,0);
