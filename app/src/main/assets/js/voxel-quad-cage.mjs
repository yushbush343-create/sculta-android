import {Vector3} from '../vendor/three/build/three.module.js';
import {auditClosedSource} from './guided.mjs';
import {inspect,quadPanels} from './retopo.mjs';
import {voxelizeSparseMesh} from './sparse-mesh-field.mjs';
import {AmbiguousVoxelQuadCellError,reconstructSparseQuads} from './sparse-sculpt-surface.mjs';
import {validateSurfaceDeviation} from './region-transfer.mjs';

function alignMirrorField(field){
  // Never reflect one half over an asymmetric source. Verify both sides
  // before averaging harmless numeric noise on corresponding samples.
  const pairs=[];
  for(const [x,y,z,d] of field.samples()){
    const mate=field.get(-x,y,z);
    if(mate===undefined||Math.abs(d-mate)>.0025)
      throw Error('Source is not symmetric about local X=0 at this voxel density.');
    if(x>0&&d!==mate)pairs.push([x,y,z,(d+mate)*.5]);
  }
  for(const [x,y,z,d] of pairs){field.set(x,y,z,d);field.set(-x,y,z,d);}
}

function alignMirrorCage(cage,cells,voxelSize){
  const ids=new Map(cells.map((p,i)=>[p.join(','),i]));
  const mirrored=cells.map(([x,y,z])=>ids.get([-x-1,y,z].join(',')));
  const keys=new Set(cage.faces.map(f=>[...f].sort((a,b)=>a-b).join(',')));
  if(mirrored.some(id=>id===undefined)||
     cage.faces.some(f=>!keys.has(f.map(i=>mirrored[i]).sort((a,b)=>a-b).join(','))))
    throw Error('The voxel cage could not keep symmetric face pairs.');
  for(const [i,j] of mirrored.entries()){
    if(j<=i)continue;
    const [ax,ay,az]=cage.points[i],[bx,by,bz]=cage.points[j];
    if(Math.hypot(ax+bx,ay-by,az-bz)>voxelSize*.001)
      throw Error('The voxel cage could not keep symmetric points.');
    const x=(ax-bx)*.5,y=(ay+by)*.5,z=(az+bz)*.5;
    cage.points[i]=[x,y,z];cage.points[j]=[-x,y,z];
  }
}

// Generate a new quad cage rather than pairing the existing triangles.
// Basic Surface Nets reference: https://merl.com/publications/TR99-24
export function voxelQuadCage(geometry,{cells=16,mirrorX=false}={}){
  if(![12,16,24].includes(cells))throw Error('Choose 12, 16 or 24 cells for voxel quads.');
  const {index,attributes:{position}}=geometry,count=index?.count??position.count;
  if(count>30000||position.count>30000)throw Error('Voxel quads support a source with up to 10,000 triangles.');
  geometry.computeBoundingBox();
  const box=geometry.boundingBox,size=box.getSize(new Vector3()).toArray(),span=Math.max(...size);
  if(!(Math.min(...size)>0))throw Error('Voxel quads need one closed solid.');
  const center=box.getCenter(new Vector3());
  if(mirrorX&&Math.abs(center.x)>span*1e-7)throw Error('Mirror X needs a source centered on local X=0.');
  if(mirrorX)center.x=0;
  const source=auditClosedSource(position,index,count,center,span);
  const voxelSize=1/cells,shifts=[[.21,.29,.37],[.05,.07,.11],[.25,.5,.75]];
  let cage;
  for(const shift of shifts){
    const origin=shift.map((n,i)=>mirrorX&&i===0?0:n*voxelSize);
    const {field}=voxelizeSparseMesh(source,{origin,voxelSize,signMode:'scanline'});
    const occupied=[];
    if(mirrorX)alignMirrorField(field);
    try{
      cage=reconstructSparseQuads(field,{origin,voxelSize,maxQuads:2500,onCell:mirrorX?p=>occupied.push(p):undefined});
      if(mirrorX)alignMirrorCage(cage,occupied,voxelSize);
      break;
    }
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
