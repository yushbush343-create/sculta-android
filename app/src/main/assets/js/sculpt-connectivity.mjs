import { buildMeshTopology } from './mesh-edit-core.mjs';

// Strict connectivity for topology-changing sculpt operations. Boundary meshes are allowed.
export function buildSculptConnectivity(positions, indices) {
  const topology = buildMeshTopology(positions, indices);
  const twin = new Int32Array(indices.length).fill(-1);
  const next = new Int32Array(indices.length);
  const origin = Uint32Array.from(indices);
  const vertexFaces = Array.from({length: topology.vertexCount}, () => []);
  const outgoing = Array.from({length: topology.vertexCount}, () => []);
  const directed = new Map(), seenFaces = new Set();
  for (const edge of topology.edges) if (edge.faces.length > 2) throw new Error('Non-manifold edge.');
  for (let f=0; f<topology.faceCount; f++) {
    const [a,b,c] = topology.faces[f];
    const key = [a,b,c].sort((x,y)=>x-y).join(':');
    if (seenFaces.has(key)) throw new Error('Duplicate face.');
    seenFaces.add(key);
    const u=[0,1,2].map(k=>positions[3*b+k]-positions[3*a+k]);
    const v=[0,1,2].map(k=>positions[3*c+k]-positions[3*a+k]);
    const cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const area=Math.hypot(...cross);
    if (!Number.isFinite(area) || area===0) throw new Error('Triangle has zero or invalid area.');
    for (let k=0;k<3;k++) {
      const h=3*f+k, n=3*f+(k+1)%3, x=origin[h], y=origin[n];
      next[h]=n; vertexFaces[x].push(f); outgoing[x].push(h);
      const forward=`${x}:${y}`, reverse=`${y}:${x}`;
      if (directed.has(forward)) throw new Error('Inconsistent face winding.');
      if (directed.has(reverse)) { const other=directed.get(reverse); twin[h]=other; twin[other]=h; }
      directed.set(forward,h);
    }
  }
  // Each vertex must have one connected incident fan (open or closed).
  for (const fan of outgoing) {
    if (fan.length<2) continue;
    const visited=new Set([fan[0]]), queue=[fan[0]];
    for (let i=0;i<queue.length;i++) {
      const h=queue[i], prev=next[next[h]];
      for (const neighbor of [twin[prev], twin[h]<0 ? -1 : next[twin[h]]]) {
        if (neighbor>=0 && !visited.has(neighbor)) { visited.add(neighbor); queue.push(neighbor); }
      }
    }
    if (visited.size!==fan.length) throw new Error('Disconnected vertex fan.');
  }
  return {...topology, origin, next, twin, vertexFaces, boundaryCount:twin.reduce((n,h)=>n+(h<0),0)};
}
