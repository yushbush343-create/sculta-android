import {Vector3} from '../vendor/three/build/three.module.js';
import {auditClosedSource} from './guided.mjs';
import {inspect,quadPanels} from './retopo.mjs';
import {voxelizeSparseMesh} from './sparse-mesh-field.mjs';
import {AmbiguousVoxelQuadCellError,reconstructSparseQuads} from './sparse-sculpt-surface.mjs';
import {validateSurfaceDeviation} from './region-transfer.mjs';

// Generate a new quad cage rather than pairing the existing triangles.
// Basic Surface Nets reference: https://merl.com/publications/TR99-24
export function voxelQuadCage(geometry,{cells=16}={}){
  if(![12,16,24].includes(cells))throw Error('Choose 12, 16 or 24 cells for voxel quads.');
  const {index,attributes:{position}}=geometry,count=index?.count??position.count;
  if(count>30000||position.count>30000)throw Error('Voxel quads support a source with up to 10,000 triangles.');
  geometry.computeBoundingBox();
  const box=geometry.boundingBox,size=box.getSize(new Vector3()).toArray(),span=Math.max(...size);
  if(!(Math.min(...size)>0))throw Error('Voxel quads need one closed solid.');
  const center=box.getCenter(new Vector3()),source=auditClosedSource(position,index,count,center,span);
  const voxelSize=1/cells,shifts=[[.21,.29,.37],[.05,.07,.11],[.25,.5,.75]];
  let cage;
  for(const shift of shifts){
    const origin=shift.map(n=>n*voxelSize);
    const {field}=voxelizeSparseMesh(source,{origin,voxelSize,signMode:'scanline'});
    try{cage=reconstructSparseQuads(field,{origin,voxelSize,maxQuads:2500});break;}
    catch(error){if(!(error instanceof AmbiguousVoxelQuadCellError))throw error;}
  }
  if(!cage)throw new AmbiguousVoxelQuadCellError('Ambiguous voxel cells remain. Try a different grid density.');
  const topo=inspect(cage);
  const connected=new Set([0]),queue=[0];
  for(let i=0;i<queue.length;i++)for(const neighbor of topo.neighbors[queue[i]])if(!connected.has(neighbor)){
    connected.add(neighbor);queue.push(neighbor);
  }
  if(connected.size!==cage.points.length||topo.winding||topo.pinched.length||
     cage.points.length-topo.links.size+cage.faces.length!==source.euler)
    throw Error('Voxel quads changed the source topology. Use Pair existing triangles.');
  validateSurfaceDeviation(source,{positions:Float32Array.from(cage.points.flat()),indices:Uint32Array.from(quadPanels(cage))},voxelSize*.95);
  const start=center.toArray();
  cage.points=cage.points.map(p=>p.map((v,i)=>start[i]+v*span));
  return cage;
}
