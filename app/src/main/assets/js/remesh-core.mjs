import {fitSparseTriangleBudget} from './sparse-adaptive-density.mjs';
import {closeSurface} from './remesh-close.mjs';
import {createSurfaceProjection,nearestSurfacePlane,transferRegions} from './region-transfer.mjs';

// Standard remeshing runs in the engine, so it can go finer than the pure-JS sparse preview.
export const REMESH_CELLS=[16,24,40,64,96,128],RAW_TRIANGLES=200000,REMESH_LIMITS={triangles:80000,vertices:120000};
// Keep the mobile grid bounded well below the engine's 128-cell maximum.
export function planRemesh(parts, resolution, budget, {estimateScanlines=true}={}) {
  const limit=estimateScanlines?REMESH_LIMITS.triangles:40000;
  if (!(estimateScanlines?REMESH_CELLS:[16,24,40]).includes(resolution)) throw Error('Choose a supported resolution.');
  if (!Number.isInteger(budget) || budget < 1000 || budget > limit)
    throw Error(`Triangle budget must be a whole number from 1,000 to ${limit.toLocaleString('en')}.`);
  if (!parts.length || parts.length > 8) throw Error('Choose one to eight closed meshes.');
  const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
  let triangles = 0, vertices = 0;
  for (const {positions,indices} of parts) {
    triangles += indices.length / 3;
    vertices += positions.length / 3;
    if (triangles > limit || vertices > 120000) throw Error('Input exceeds the mobile mesh limit.');
    if (!positions.length || positions.length % 3 || !indices.length || indices.length % 3 ||
        !indices.every(i => Number.isInteger(i) && i >= 0 && i < positions.length / 3))
      throw Error('Invalid triangle data.');
    positions.forEach((value,i) => {
      if (!Number.isFinite(value)) throw Error('Invalid mesh coordinates.');
      min[i%3] = Math.min(min[i%3],value);
      max[i%3] = Math.max(max[i%3],value);
    });
  }
  const size = max.map((v,i) => v-min[i]);
  const span = Math.max(...size);
  if (!span || Math.min(...size) <= 0) throw Error('Select a solid with nonzero thickness.');
  const voxel = span/resolution;
  // Bound projected scanline visits on all three axes, including the
  // floor/ceil padding used by the Rust rasterizer. This is a workload
  // guard, not a measurement of Android process memory.
  let visits = 0;
  for (const {positions,indices} of estimateScanlines?parts:[]) {
    const widths = [0,0,0];
    for (let i=0;i<indices.length;i+=3) {
      for (let axis=0;axis<3;axis++) {
        const a = positions[3*indices[i]+axis];
        const b = positions[3*indices[i+1]+axis];
        const c = positions[3*indices[i+2]+axis];
        widths[axis] = Math.ceil((Math.max(a,b,c)-Math.min(a,b,c))/voxel)+2;
      }
      const [w,h,d] = widths;
      visits += w*h + h*d + d*w;
      if (visits > 12000000) throw Error('Scanline memory estimate too high. Try a coarser grid or fewer parts.');
    }
  }
  const [x,y,z] = size.map(v => v/voxel);
  return {center:min.map((v,i) => v+size[i]/2), span, voxel, vertices, triangles,
    estimate:Math.ceil(4*(x*y+y*z+z*x))};
}

// OBJ keeps the local axes intact. Normalize around the bounds to avoid
// fixed precision loss in the engine's text exporter on very small models.
function encodeObj(part, plan) {
  const lines = [];
  const {positions:p,indices:t} = part;
  for (let i=0;i<p.length;i+=3) {
    const xyz = plan.center.map((c,j) => (p[i+j]-c)*2/plan.span);
    lines.push('v '+xyz.join(' '));
  }
  for (let i=0;i<t.length;i+=3) lines.push(`f ${t[i]+1} ${t[i+1]+1} ${t[i+2]+1}`);
  return new TextEncoder().encode(lines.join('\n')+'\n');
}

// Position/index-only GLB crosses the JS/WASM boundary without decimal
// conversion or triangle soup duplication; source material/mask/UV state is
// still reprojected from the original mesh by the existing region transfer.
export function encodeRemeshAsset(part,plan,transport){
  if(transport==='obj')return encodeObj(part,plan);
  if(transport!=='glb')throw Error('Unsupported remesh transport.');
  const {positions:p,indices:t}=part,positions=new Float32Array(p.length),maxIndex=t.reduce((m,v)=>Math.max(m,v),0);
  const Index=maxIndex<65536?Uint16Array:Uint32Array,indices=Index.from(t);
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let k=0;k<p.length;k+=3){
    const x=(p[k]-plan.center[0])*2/plan.span,y=(p[k+1]-plan.center[1])*2/plan.span,z=(p[k+2]-plan.center[2])*2/plan.span;
    // Engine GLB importer converts Y-up to the native OBJ Z-up convention.
    // Pre-rotate inverse so existing authored local XYZ coordinates survive.
    positions.set([x,z,-y],k);
    for(let j=0;j<3;j++){min[j]=Math.min(positions[k+j],min[j]);max[j]=Math.max(positions[k+j],max[j]);}
  }
  const json={asset:{version:'2.0'},buffers:[{byteLength:positions.byteLength+indices.byteLength}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:positions.byteLength,target:34962},{buffer:0,byteOffset:positions.byteLength,byteLength:indices.byteLength,target:34963}],
    accessors:[{bufferView:0,componentType:5126,count:positions.length/3,type:'VEC3',min,max},{bufferView:1,componentType:Index===Uint16Array?5123:5125,count:indices.length,type:'SCALAR'}],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};
  const enc=new TextEncoder().encode(JSON.stringify(json)),jsonLength=(enc.length+3)&~3;
  const binLength=(positions.byteLength+indices.byteLength+3)&~3,bytes=new Uint8Array(28+jsonLength+binLength),view=new DataView(bytes.buffer);
  view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true);view.setUint32(8,bytes.length,true);
  view.setUint32(12,jsonLength,true);view.setUint32(16,0x4e4f534a,true);
  bytes.fill(32,20,20+jsonLength);bytes.set(enc,20);
  view.setUint32(20+jsonLength,binLength,true);view.setUint32(24+jsonLength,0x004e4942,true);
  let offset=28+jsonLength;
  for(const value of positions){view.setFloat32(offset,value,true);offset+=4;}
  for(const value of indices){if(Index===Uint16Array)view.setUint16(offset,value,true);else view.setUint32(offset,value,true);offset+=Index.BYTES_PER_ELEMENT;}
  return bytes;
}
function meshVolume({positions:p,indices:t}){
  let sum=0;
  for(let i=0;i<t.length;i+=3){const [a,b,c]=[t[i]*3,t[i+1]*3,t[i+2]*3];sum+=p[a]*(p[b+1]*p[c+2]-p[b+2]*p[c+1])+p[a+1]*(p[b+2]*p[c]-p[b]*p[c+2])+p[a+2]*(p[b]*p[c+1]-p[b+1]*p[c]);}
  return Math.abs(sum)/6;
}
function decode(bytes, plan, scale, count) {
  const positions = [], indices = [];
  for (const line of new TextDecoder().decode(bytes).split('\n')) {
    if (line.startsWith('v ')) {
      const xyz = line.trim().split(/\s+/).slice(1).map(Number);
      positions.push(...plan.center.map((c,i) => c+xyz[i]*scale));
    } else if (line.startsWith('f ')) {
      const ids = line.trim().split(/\s+/).slice(1).map(s => Number(s.split('/')[0])-1);
      for (let i=2;i<ids.length;i++) indices.push(ids[0],ids[i-1],ids[i]);
    }
  }
  const p = new Float32Array(positions);
  if (!p.every(Number.isFinite) || indices.length !== 3*count ||
      !indices.every(i => Number.isInteger(i) && i>=0 && i<p.length/3)) throw Error('Invalid remesh output.');
  // Validate the actual triangle buffer after text conversion and rounding.
  const edges = new Set(), n = p.length/3;
  for (let i=0;i<indices.length;i+=3) {
    const a=indices[i], b=indices[i+1], c=indices[i+2];
    const u=[0,1,2].map(j => p[3*b+j]-p[3*a+j]);
    const v=[0,1,2].map(j => p[3*c+j]-p[3*a+j]);
    if (!Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]))
      throw Error('Collapsed triangle. Try another density.');
    for (const key of [a*n+b,b*n+c,c*n+a]) {
      if (edges.has(key)) throw Error('Non-manifold output.');
      edges.add(key);
    }
  }
  for (const key of edges) if (!edges.has((key%n)*n+Math.floor(key/n))) throw Error('Open surface.');
  return {positions:p,indices:new Uint32Array(indices)};
}

// Voxel surfaces round off edges. Slide each vertex back to the original surface, at most
// `reach`, and undo any move that would fold or collapse a triangle.
export function restoreDetail(parts,output,reach,keep=()=>false){
  const {positions:p,indices:t}=output,from=p.slice(),context=createSurfaceProjection(parts);
  const normal=(q,i)=>{const [a,b,c]=[t[i]*3,t[i+1]*3,t[i+2]*3],u=[0,1,2].map(k=>q[b+k]-q[a+k]),v=[0,1,2].map(k=>q[c+k]-q[a+k]);return [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];};
  for(let i=0;i<p.length;i+=3){
    if(keep(from[i],from[i+1],from[i+2]))continue;
    const hit=nearestSurfacePlane(context,from.subarray(i,i+3),reach);
    if(hit)p.set(hit.point,i);
  }
  for(let round=0;round<8;round++){
    let folded=0;
    for(let i=0;i<t.length;i+=3){
      const a=normal(from,i),b=normal(p,i),la=Math.hypot(...a),lb=Math.hypot(...b);
      if(lb>la*.05&&a[0]*b[0]+a[1]*b[1]+a[2]*b[2]>.3*la*lb)continue;
      folded++;
      // Half way back each round, then all the way: the voxel surface itself is known to be good.
      for(let k=0;k<3;k++)for(let j=0;j<3;j++){const v=3*t[i+k]+j;p[v]=round<5?(p[v]+from[v])/2:from[v];}
    }
    if(!folded)return output;
  }
  p.set(from);
  return output;
}

export function runRemesh(engine, parts, resolution, budget, preserve=false, {transport='auto',detail=false,raw=false}={}) {
  const plan=planRemesh(parts,resolution,budget),options={transport,detail,raw};
  try{return remeshSolid(engine,parts,resolution,budget,preserve,options,plan);}
  catch(error){
    // Results that only miss the budget are fine as they are. Everything else gets one try as a rebuilt solid.
    if(error.budget)throw error;
    let closed=closeSurface(parts,plan);
    // The engine reads at most 200,000 triangles, so close on a slightly wider grid when needed.
    const count=closed.indices.length/3;
    if(count>190000)closed=closeSurface(parts,{...plan,voxel:plan.voxel*Math.sqrt(count/175000)});
    return {...remeshSolid(engine,[closed],resolution,budget,false,options,plan,{parts,slab:closed.slab}),closed:true};
  }
}
function remeshSolid(engine,parts,resolution,budget,preserve,{transport,detail,raw},plan,open=null){
  if(!['auto','glb','obj'].includes(transport))throw Error('Unsupported remesh transport.');
  // Auto preserves the older text semantics on geometry where normalization
  // needs Float64 precision (thin, off-centre or arbitrarily scaled meshes).
  const exact=parts.every(({positions})=>positions.every((v,k)=>{
    const x=(v-plan.center[k%3])*2/plan.span;
    return Math.fround(x)===x;
  }));
  const selected=transport==='auto'?(exact?'glb':'obj'):transport,session = engine.createSession();
  let sourceLoaded=false;
  try {
    let expression = '';
    const boundary={transport:selected,inputBytes:0,encodeMs:0,insertMs:0,sourceEvalMs:0,remeshEvalMs:0,outputBytes:0,decodeMs:0};

    parts.forEach((part,i) => {
      const path='part'+i+'.'+selected;
      let start=performance.now();const asset=encodeRemeshAsset(part,plan,selected);
      boundary.encodeMs+=performance.now()-start;boundary.inputBytes+=asset.byteLength;
      start=performance.now();session.insertAsset(path,asset);boundary.insertMs+=performance.now()-start;
      const load = 'load("'+path+'")';
      expression += i ? ' | union('+load+')' : load;
    });
    let start=performance.now();
    // A rebuilt solid is closed; strict loading would still refuse separate pieces whose boxes overlap.
    const source = session.eval('body = '+expression,{strict:!open}).parts.body;
    boundary.sourceEvalMs=performance.now()-start;sourceLoaded=true;
    if (!source.watertight || source.components !== 1 && (!open||open.parts.length>1) || !(source.volume>0))
      throw Error('Use closed, overlapping solids that form one connected part.');
    start=performance.now();
    const stats = session.eval('body = body | remesh(voxel_size='+(2/resolution)+')',{strict:!open}).parts.body;
    boundary.remeshEvalMs=performance.now()-start;
    if (!stats.watertight || stats.components !== 1 && (!open||open.parts.length>1) || !stats.consistent_winding ||
        stats.non_manifold_edges || stats.non_manifold_verts || stats.degenerate_faces ||
        !stats.tris || !(stats.volume>0)) throw Error('Invalid surface. Try another density.');
    if (stats.tris > (raw?RAW_TRIANGLES:budget)) throw Object.assign(Error(stats.tris+' triangles exceed the budget. Choose a coarser grid.'),{budget:true});
    const scale = plan.span/2 * (preserve ? Math.cbrt(source.volume/stats.volume) : 1);
    start=performance.now();const outBytes=session.exportSceneBytes('obj');boundary.outputBytes=outBytes.byteLength;
    const output=decode(outBytes,plan,scale,stats.tris);boundary.decodeMs=performance.now()-start;
    let volume=stats.volume*scale**3;
    if(detail){restoreDetail(open?.parts??parts,output,plan.voxel*1.5,open?.slab);volume=meshVolume(output);}
    if(!raw)transferRegions(open?.parts??parts,output);
    return {...output,
      volume, originalVolume:open?volume:source.volume*(plan.span/2)**3,boundary};
  } catch(error) {
    // Auto transport safely retries legacy OBJ in a new isolated session.
    // Existing topology and budget errors remain governed by identical checks.
    if(transport==='auto'&&selected==='glb'&&!sourceLoaded)return remeshSolid(engine,parts,resolution,budget,preserve,{transport:'obj',detail,raw},plan,open);
    throw error;
  } finally {
    session.free();
  }
}

/** Remesh at full density, then thin out flat areas when the result is over the triangle budget. */
export async function runFittedRemesh(engine,parts,resolution,budget,preserve=false,{detail=false}={}){
  const full=runRemesh(engine,parts,resolution,budget,preserve,{detail,raw:true}),count=full.indices.length/3;
  let output=full;
  if(count>budget){
    try{output=await fitSparseTriangleBudget({positions:full.positions,indices:full.indices},budget,planRemesh(parts,resolution,budget).voxel,25000000);}
    catch{throw Error(`${count.toLocaleString('en')} triangles cannot shrink to ${budget.toLocaleString('en')} without losing detail. Raise the budget or choose a coarser grid.`);}
  }
  transferRegions(parts,output);
  return {...full,...output,volume:count>budget?meshVolume(output):full.volume,...(count>budget?{rawTriangles:count}:{})};
}
