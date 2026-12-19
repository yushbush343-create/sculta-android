import {transferRegions} from './region-transfer.mjs';
// Keep the mobile grid bounded well below the engine's 128-cell maximum.
export function planRemesh(parts, resolution, budget, {estimateScanlines=true}={}) {
  if (![16,24,40].includes(resolution)) throw Error('Choose a supported resolution.');
  if (!Number.isInteger(budget) || budget < 1000 || budget > 40000)
    throw Error('Triangle budget must be a whole number from 1,000 to 40,000.');
  if (!parts.length || parts.length > 8) throw Error('Choose one to eight closed meshes.');
  const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
  let triangles = 0, vertices = 0;
  for (const {positions,indices} of parts) {
    triangles += indices.length / 3;
    vertices += positions.length / 3;
    if (triangles > 40000 || vertices > 120000) throw Error('Input exceeds the mobile mesh limit.');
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
      if (visits > 3000000) throw Error('Scanline memory estimate too high. Try a coarser grid or fewer parts.');
    }
  }
  const [x,y,z] = size.map(v => v/voxel);
  return {center:min.map((v,i) => v+size[i]/2), span, voxel, vertices, triangles,
    estimate:Math.ceil(4*(x*y+y*z+z*x))};
}

// OBJ keeps the local axes intact. Normalize around the bounds to avoid
// fixed precision loss in the engine's text exporter on very small models.
function encode(part, plan) {
  const lines = [];
  const {positions:p,indices:t} = part;
  for (let i=0;i<p.length;i+=3) {
    const xyz = plan.center.map((c,j) => (p[i+j]-c)*2/plan.span);
    lines.push('v '+xyz.join(' '));
  }
  for (let i=0;i<t.length;i+=3) lines.push(`f ${t[i]+1} ${t[i+1]+1} ${t[i+2]+1}`);
  return new TextEncoder().encode(lines.join('\n')+'\n');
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

export function runRemesh(engine, parts, resolution, budget, preserve=false) {
  const plan = planRemesh(parts,resolution,budget);
  const session = engine.createSession();
  try {
    let expression = '';
    parts.forEach((part,i) => {
      const path = 'part'+i+'.obj';
      session.insertAsset(path,encode(part,plan));
      const load = 'load("'+path+'")';
      expression += i ? ' | union('+load+')' : load;
    });
    const source = session.eval('body = '+expression,{strict:true}).parts.body;
    if (!source.watertight || source.components !== 1 || !(source.volume>0))
      throw Error('Use closed, overlapping solids that form one connected part.');
    const stats = session.eval('body = body | remesh(voxel_size='+(2/resolution)+')',{strict:true}).parts.body;
    if (!stats.watertight || stats.components !== 1 || !stats.consistent_winding ||
        stats.non_manifold_edges || stats.non_manifold_verts || stats.degenerate_faces ||
        !stats.tris || !(stats.volume>0)) throw Error('Invalid surface. Try another density.');
    if (stats.tris > budget) throw Error(stats.tris+' triangles exceed the budget. Choose a coarser grid.');
    const scale = plan.span/2 * (preserve ? Math.cbrt(source.volume/stats.volume) : 1);
    const output=decode(session.exportSceneBytes('obj'),plan,scale,stats.tris);
    transferRegions(parts,output);
    return {...output,
      volume:stats.volume*scale**3, originalVolume:source.volume*(plan.span/2)**3};
  } finally {
    session.free();
  }
}
