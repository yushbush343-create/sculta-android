import {Vector3} from '../vendor/three/build/three.module.js';
import {auditClosedSource} from './guided.mjs';
import {inspect,quadPanels} from './retopo.mjs';
import {voxelizeSparseMesh} from './sparse-mesh-field.mjs';
import {AmbiguousVoxelQuadCellError,reconstructSparseQuads} from './sparse-sculpt-surface.mjs';
import {validateSurfaceDeviation,createSurfaceProjection,nearestSurfacePlane} from './region-transfer.mjs';
import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {SparseCapacityError} from './sparse-sculpt-volume.mjs';

const reflected=(p,axis,shift=0)=>p.map((value,k)=>k===axis?-value-shift:value);
function alignMirrorField(field,axes){
  // Check both sides of each plane before averaging harmless numeric noise.
  for(const axis of axes){
    const pairs=[];
    for(const [x,y,z,d] of field.samples()){
      const p=[x,y,z],mirror=reflected(p,axis),mate=field.get(...mirror);
      if(mate===undefined||Math.abs(d-mate)>.0025)
        throw Error('Source is not symmetric about local '+'XYZ'[axis]+'=0 at this voxel density.');
      if(p[axis]>0&&d!==mate)pairs.push({p,mirror,d:(d+mate)*.5});
    }
    for(const {p,mirror,d} of pairs){field.set(...p,d);field.set(...mirror,d);}
  }
}

function alignMirrorCage(cage,cells,voxelSize,axes){
  const ids=new Map(cells.map((p,i)=>[p.join(','),i]));
  const identity=face=>face.slice().sort((a,b)=>a-b).join(',');
  const keys=new Set(cage.faces.map(identity));
  for(const axis of axes){
    const mirrored=cells.map(p=>ids.get(reflected(p,axis,1).join(',')));
    if(mirrored.some(id=>id===undefined)||cage.faces.some(f=>!keys.has(identity(f.map(i=>mirrored[i])))))
      throw Error('The voxel cage could not keep symmetric face pairs.');
    for(const [i,j] of mirrored.entries()){
      if(j<=i)continue;
      const a=cage.points[i],b=reflected(cage.points[j],axis);
      if(Math.hypot(...a.map((v,k)=>v-b[k]))>voxelSize*.001)
        throw Error('The voxel cage could not keep symmetric points.');
      const center=a.map((v,k)=>(v+b[k])*.5);
      cage.points[i]=center;cage.points[j]=reflected(center,axis);
    }
  }
}

function relativeEdgeVariance(points,lines){
  let sum=0,squares=0;
  for(const [a,b] of lines){
    const length=Math.hypot(...points[a].map((v,i)=>v-points[b][i]));
    sum+=length;squares+=length*length;
  }
  return lines.length*squares/(sum*sum)-1;
}

function regularizeVoxelCage(cage,topology,source,owners,origin,voxelSize,axes,rawError){
  const indices=Uint32Array.from(quadPanels(cage)),raw=cage.points;
  const normal=(points,i,n)=>n.crossVectors(
    new Vector3(...points[indices[i+1]]).sub(new Vector3(...points[indices[i]])),
    new Vector3(...points[indices[i+2]]).sub(new Vector3(...points[indices[i]])));
  const initial=relativeEdgeVariance(raw,topology.lines),baseNormal=new Vector3(),nextNormal=new Vector3();
  let points=raw,best=initial;
  for(let step=0;step<2;step++){
    const next=points.map((p,id)=>{
      const neighbors=topology.neighbors[id],offset=[0,0,0];
      if(!neighbors.size)return p;
      for(const neighbor of neighbors)for(let k=0;k<3;k++)offset[k]+=points[neighbor][k]-p[k];
      for(let k=0;k<3;k++)offset[k]/=neighbors.size;
      const amount=Math.min(.42,voxelSize*.25/(Math.hypot(...offset)||1));
      return p.map((v,k)=>{
        const lo=origin[k]+voxelSize*owners[id][k],pad=voxelSize*.001;
        return Math.max(lo+pad,Math.min(lo+voxelSize-pad,v+amount*offset[k]));
      });
    });
    const trial={...cage,points:next};
    try{
      if(axes.length)alignMirrorCage(trial,owners,voxelSize,axes);
      const quality=relativeEdgeVariance(next,topology.lines);
      if(!(quality<best*.995))break;
      let safe=true;
      for(let i=0;i<indices.length;i+=3){
        const a=normal(raw,i,baseNormal),b=normal(next,i,nextNormal);
        if(a.dot(b)<=0||b.lengthSq()<a.lengthSq()*.0625){safe=false;break;}
      }
      if(!safe)break;
      const positions=Float32Array.from(next.flat());
      if(buildSculptConnectivity(positions,indices).boundaryCount)break;
      validateSurfaceDeviation(source,{positions,indices},Math.min(voxelSize*.95,rawError+voxelSize*.14));
      best=quality;points=next;
    }catch{break;}
  }
  return {...cage,points,relaxed:points!==raw};
}

function solveFeatureDelta(planes,p){
  const a=[[.04,0,0,0],[0,.04,0,0],[0,0,.04,0]];
  for(const {normal:n,point:q} of planes){
    const d=n.reduce((sum,v,i)=>sum+v*(q[i]-p[i]),0);
    for(let i=0;i<3;i++){
      for(let j=0;j<3;j++)a[i][j]+=n[i]*n[j];
      a[i][3]+=n[i]*d;
    }
  }
  // The positive regularizer keeps this 3×3 system definite.
  for(let i=0;i<3;i++){
    const pivot=a[i][i];
    for(let j=i;j<4;j++)a[i][j]/=pivot;
    for(let k=0;k<3;k++)if(k!==i){
      const factor=a[k][i];
      for(let j=i;j<4;j++)a[k][j]-=factor*a[i][j];
    }
  }
  return a.map(row=>row[3]);
}

function fitVoxelCageFeatures(cage,source,owners,origin,voxelSize,axes){
  const context=createSurfaceProjection([source],1200000);
  const raw=cage.points,indices=Uint32Array.from(quadPanels(cage));
  const points=raw.slice(),adjacent=raw.map(()=>[]),proposals=[];
  const u=new Vector3(),v=new Vector3(),anchor=new Vector3(),nextNormal=new Vector3();
  const faceNormal=(positions,i,out)=>{
    anchor.fromArray(positions[indices[i]]);
    return out.crossVectors(u.fromArray(positions[indices[i+1]]).sub(anchor),v.fromArray(positions[indices[i+2]]).sub(anchor));
  };
  const normals=[];
  for(let i=0;i<indices.length;i+=3){
    normals.push(faceNormal(raw,i,new Vector3()));
    for(let k=0;k<3;k++)adjacent[indices[i+k]].push(i);
  }
  raw.forEach((p,id)=>{
    const planes=[];
    const add=plane=>{
      if(plane&&!planes.some(({point:q,normal:n})=>{
        const b=plane.normal,r=plane.point;
        return n[0]*b[0]+n[1]*b[1]+n[2]*b[2]>.999&&Math.abs(n[0]*(q[0]-r[0])+n[1]*(q[1]-r[1])+n[2]*(q[2]-r[2]))<voxelSize*.015;
      }))planes.push(plane);
    };
    for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
      const probe=p.map((v,k)=>k===axis?v+voxelSize*sign*.42:v);
      const plane=nearestSurfacePlane(context,probe,voxelSize*.84);
      add(plane);
    }
    const compares=(condition)=>planes.some(({normal:a},i)=>planes.slice(i+1).some(({normal:b})=>
      condition(a[0]*b[0]+a[1]*b[1]+a[2]*b[2])));
    if(planes.length<2||!compares(alignment=>Math.abs(alignment)<.75))return;
    // A corner can hide its third supporting plane from axial probes.
    // Try diagonal probes only in cells already shown to contain a hard turn.
    for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]){
      const probe=[x,y,z].map((sign,k)=>p[k]+sign*voxelSize*.60);
      const plane=nearestSurfacePlane(context,probe,voxelSize);
      add(plane);
    }
    if(compares(alignment=>alignment<-.85))return; // Nearby opposite wall, not one crease.
    const delta=solveFeatureDelta(planes,p);
    const next=p.map((v,k)=>{
      const low=origin[k]+voxelSize*owners[id][k],pad=voxelSize*.004;
      return Math.max(low+pad,Math.min(low+voxelSize-pad,v+delta[k]));
    });
    const residual=q=>planes.reduce((sum,{normal:n,point:a})=>
      sum+(n[0]*(q[0]-a[0])+n[1]*(q[1]-a[1])+n[2]*(q[2]-a[2]))**2,0);
    const before=residual(p),after=residual(next);
    if(after<before*.9)proposals.push({next,id,gain:before-after});
  });
  proposals.sort((a,b)=>b.gain-a.gain||a.id-b.id);
  const oriented=i=>{
    const before=normals[i/3],after=faceNormal(points,i,nextNormal);
    return before.dot(after)>0&&after.lengthSq()>=before.lengthSq()*.0625;
  };
  let fittedFeatures=0;
  for(const {id,next} of proposals){
    points[id]=next;
    if(adjacent[id].every(oriented))fittedFeatures++;
    else points[id]=raw[id];
  }
  if(!fittedFeatures)return {...cage,fittedFeatures:0};
  const result={...cage,points,fittedFeatures};
  try{
    if(axes.length)alignMirrorCage(result,owners,voxelSize,axes);
    for(let i=0;i<indices.length;i+=3)if(!oriented(i))return {...cage,fittedFeatures:0};
    const positions=Float32Array.from(points.flat());
    if(buildSculptConnectivity(positions,indices).boundaryCount)return {...cage,fittedFeatures:0};
    validateSurfaceDeviation(source,{positions,indices},voxelSize*.95);
  }catch{return {...cage,fittedFeatures:0};}
  return result;
}

function fitVoxelSurface(cage,source,owners,origin,voxelSize,axes,rawError){
  const context=createSurfaceProjection([source]),raw=cage.points,indices=Uint32Array.from(quadPanels(cage));
  const projected=raw.map((p,id)=>{
    const hit=nearestSurfacePlane(context,p,voxelSize*.35);
    if(!hit)return p;
    return hit.point.map((v,k)=>{
      const lo=origin[k]+owners[id][k]*voxelSize,pad=voxelSize*.001;
      return Math.max(lo+pad,Math.min(lo+voxelSize-pad,v));
    });
  });
  const normal=(points,i)=>new Vector3(...points[indices[i+1]]).sub(new Vector3(...points[indices[i]]))
    .cross(new Vector3(...points[indices[i+2]]).sub(new Vector3(...points[indices[i]])));
  const initial=Array.from({length:indices.length/3},(_,i)=>normal(raw,i*3));
  for(const strength of [1,.5]){
    const points=raw.map((p,i)=>p.map((v,k)=>v+(projected[i][k]-v)*strength)),trial={...cage,points};
    try{
      if(axes.length)alignMirrorCage(trial,owners,voxelSize,axes);
      if(initial.some((n,i)=>{const next=normal(points,i*3);return n.dot(next)<=0||next.lengthSq()<n.lengthSq()*.0625;}))continue;
      const positions=Float32Array.from(points.flat());
      if(buildSculptConnectivity(positions,indices).boundaryCount)continue;
      const deviation=validateSurfaceDeviation(source,{positions,indices},voxelSize*.95);
      if(deviation<rawError*.995)return {...trial,surfaceFitted:true};
    }catch{/* Retain the validated raw cage if the fitting trial is unsafe. */}
  }
  return {...cage,surfaceFitted:false};
}

function buildVoxelQuadGrid(source,cells,axes,relax,featureFit,surfaceFit){
  const voxelSize=1/cells,shifts=[[.21,.29,.37],[.05,.07,.11],[.25,.5,.75]];
  // Late, near-face origins help thin branches fall between cell corners
  // without widening the voxel resolution, quad budget or deviation limit.
  if(cells===64)shifts.push([.48,.21,.69],[.67,.41,.17],[.15,.65,.55],[.77,.17,.53],[.5,.88,.5],[.5,.88,.88]);
  let cage,owners,gridOrigin,topo,rawError,lastError;
  for(const shift of shifts){
    const origin=shift.map((n,i)=>axes.includes(i)?0:n*voxelSize);
    const {field}=voxelizeSparseMesh(source,{origin,voxelSize,signMode:'scanline'});
    const occupied=[];
    if(axes.length)alignMirrorField(field,axes);
    try{
      const candidate=reconstructSparseQuads(field,{origin,voxelSize,maxQuads:2500,onCell:(axes.length||relax||featureFit||surfaceFit)?p=>occupied.push(p):undefined});
      if(axes.length)alignMirrorCage(candidate,occupied,voxelSize,axes);
      const stats=inspect(candidate),connected=new Set([0]),queue=[0];
      for(let i=0;i<queue.length;i++)for(const neighbor of stats.neighbors[queue[i]])if(!connected.has(neighbor)){
        connected.add(neighbor);queue.push(neighbor);
      }
      if(connected.size!==candidate.points.length||stats.winding||stats.pinched.length||
         candidate.points.length-stats.links.size+candidate.faces.length!==source.euler)
        throw new AmbiguousVoxelQuadCellError('Voxel quads changed the source topology. Use Pair existing triangles.');
      rawError=validateSurfaceDeviation(source,{positions:Float32Array.from(candidate.points.flat()),indices:Uint32Array.from(quadPanels(candidate))},voxelSize*.95);
      cage=candidate;topo=stats;owners=occupied;gridOrigin=origin;break;
    }catch(error){
      if(!(error instanceof AmbiguousVoxelQuadCellError)&&
         !(error instanceof SparseCapacityError&&error.message.includes('deviation exceeds the detail tolerance')))throw error;
      lastError=error;
      if(axes.length===3)break; // All mirror axes fix the grid origin.
    }
  }
  if(!cage)throw lastError??new AmbiguousVoxelQuadCellError('Ambiguous voxel cells remain. Try a different grid density.');
  if(featureFit)cage=fitVoxelCageFeatures(cage,source,owners,gridOrigin,voxelSize,axes);
  if(relax)cage=regularizeVoxelCage(cage,topo,source,owners,gridOrigin,voxelSize,axes,rawError);
  if(surfaceFit)cage=fitVoxelSurface(cage,source,owners,gridOrigin,voxelSize,axes,rawError);
  return cage;
}

// Generate a new quad cage rather than pairing the existing triangles.
// Basic Surface Nets reference: https://merl.com/publications/TR99-24
export function voxelQuadCage(geometry,{cells=16,maxFaces=2500,mirrorX=false,mirrorAxes=[],relax=false,featureFit=false,surfaceFit=false,onProgress}={}){
  const auto=cells==='auto';
  if(!Number.isInteger(maxFaces)||maxFaces<1||maxFaces>2500)throw Error('Choose a whole quad budget from 1 to 2,500.');
  if(!auto&&![12,16,24,36,64].includes(cells))throw Error('Choose 12, 16, 24, 36 or 64 cells for voxel quads, or Auto.');
  if(!Array.isArray(mirrorAxes)||mirrorAxes.length>3||!Array.from(mirrorAxes).every(axis=>['x','y','z'].includes(axis)))
    throw Error('Invalid voxel mirror axis.');
  if(relax&&featureFit)throw Error('Choose either sharp features or voxel relaxation.');
  if(surfaceFit&&(relax||featureFit))throw Error('Choose Fit to surface on its own.');
  const axes=[...new Set([...(mirrorX?['x']:[]),...mirrorAxes])].sort().map(axis=>'xyz'.indexOf(axis));
  const {index,attributes:{position}}=geometry,count=index?.count??position.count;
  if(count>30000||position.count>30000)throw Error('Voxel quads support a source with up to 10,000 triangles.');
  geometry.computeBoundingBox();
  const box=geometry.boundingBox,size=box.getSize(new Vector3()).toArray(),span=Math.max(...size);
  if(!(Math.min(...size)>0))throw Error('Voxel quads need one closed solid.');
  const center=box.getCenter(new Vector3());
  for(const axis of axes){
    const name='XYZ'[axis];
    if(Math.abs(center.getComponent(axis))>span*1e-7)throw Error('Mirror '+name+' needs a source centered on local '+name+'=0.');
    center.setComponent(axis,0);
  }
  const source=auditClosedSource(position,index,count,center,span,{ignoreExactCoincidentCorners:true});
  const start=center.toArray(),densityAttempts=[],densities=auto?[64,36,24,16,12]:[cells];
  let lastError;
  for(const density of densities){
    densityAttempts.push(density);
    if(auto)onProgress?.({stage:'voxel-grid',cells:density,attempt:densityAttempts.length,total:densities.length});
    try{
      const cage=buildVoxelQuadGrid(source,density,axes,relax,featureFit,surfaceFit);
      if(cage.faces.length>maxFaces)throw new SparseCapacityError('Voxel quad budget exceeded. Increase the limit or choose a coarser grid.');
      cage.points=cage.points.map(p=>p.map((v,i)=>start[i]+v*span));
      return auto?{...cage,voxelDensity:density,densityAttempts}:cage;
    }catch(error){
      if(!auto||!(error instanceof AmbiguousVoxelQuadCellError||error instanceof SparseCapacityError))throw error;
      lastError=error;
    }
  }
  throw Error('Auto found no safe voxel detail. '+lastError.message);
}
