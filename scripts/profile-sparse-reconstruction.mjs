// Reference closed hollow cube: outer 6³ minus inner 2³. Optional OBJ for
// independent inspection in a DCC: node scripts/profile-sparse-reconstruction.mjs example.obj
import {writeFile} from 'node:fs/promises';
import {voxelizeSparseMesh} from '../app/src/main/assets/js/sparse-mesh-field.mjs';
import {reconstructSparseSurface} from '../app/src/main/assets/js/sparse-sculpt-surface.mjs';

const unit=[-1,-1,-1,1,-1,-1,1,1,-1,-1,1,-1,-1,-1,1,1,-1,1,1,1,1,-1,1,1];
const shell=[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5];
const positions=Float32Array.from([...unit.map(x=>x*3),...unit]),indices=Array.from(shell);
for(let i=0;i<shell.length;i+=3)indices.push(8+shell[i],8+shell[i+2],8+shell[i+1]);
const source={positions,indices:Uint32Array.from(indices)};

const start=performance.now();
const band=voxelizeSparseMesh(source,{band:2});
const sampled=performance.now();
const mesh=reconstructSparseSurface(band.field,band);
console.log(JSON.stringify({...band.field.stats,vertices:mesh.positions.length/3,triangles:mesh.indices.length/3,
 mixedCells:mesh.mixedCells,fieldMs:+(sampled-start).toFixed(1),surfaceMs:+(performance.now()-sampled).toFixed(1)}));
if(process.argv[2]){
 const lines=['o SparseHollowCube'];
 for(let i=0;i<mesh.positions.length;i+=3)lines.push('v '+mesh.positions.subarray(i,i+3).join(' '));
 for(let i=0;i<mesh.indices.length;i+=3)lines.push('f '+Array.from(mesh.indices.subarray(i,i+3),v=>v+1).join(' '));
 await writeFile(process.argv[2],lines.join('\n')+'\n');
}
