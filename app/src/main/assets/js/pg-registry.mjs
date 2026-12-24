import {geometryNodes} from './pg-geometry-nodes.mjs';
import {architectureNodes} from './pg-architecture.mjs';
import {terrainNodes} from './pg-terrain-nodes.mjs';
import {foliageNodes} from './pg-foliage.mjs';
import {legacyRegistry} from './pg-legacy.mjs';
const entries=[geometryNodes,architectureNodes,terrainNodes,foliageNodes,legacyRegistry];
const table=Object.create(null);
for(const nodes of entries)for(const [name,def] of Object.entries(nodes)){
 if(Object.hasOwn(table,name))throw Error('Duplicate procedural node '+name);
 table[name]=def;
}
export const registry=Object.freeze(table);
