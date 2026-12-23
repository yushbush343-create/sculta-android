// Helper for bake-human.py: reduce one half of the symmetric body to a triangle budget, keeping original vertices.
import {readFileSync,writeFileSync} from 'node:fs';
import {MeshoptSimplifier as M} from '../app/src/main/assets/vendor/modifiers/meshopt_simplifier.module.js';
const {indices,positions,attributes,weights,lock,targets}=JSON.parse(readFileSync(process.argv[2]));
await M.ready;
const out=targets.map(n=>Array.from(M.simplifyWithAttributes(Uint32Array.from(indices),Float32Array.from(positions),3,
  Float32Array.from(attributes),weights.length,weights,Uint8Array.from(lock),n*3,1,['LockBorder'])[0]));
writeFileSync(process.argv[3],JSON.stringify(out));
