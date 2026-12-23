// Helper for scripts/human/wear.py: reduce cloth or hair to a triangle budget, keeping original vertices.
import {readFileSync,writeFileSync} from 'node:fs';
import {MeshoptSimplifier as M} from '../app/src/main/assets/vendor/modifiers/meshopt_simplifier.module.js';
const {indices,positions,attributes,weights,target,lock}=JSON.parse(readFileSync(process.argv[2]));
await M.ready;
writeFileSync(process.argv[3],JSON.stringify(Array.from(M.simplifyWithAttributes(Uint32Array.from(indices),Float32Array.from(positions),3,
  Float32Array.from(attributes),weights.length,weights,lock?Uint8Array.from(lock):null,target*3,1,[])[0])));
