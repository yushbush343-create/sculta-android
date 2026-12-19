import { buildMeshTopology } from './mesh-edit-core.mjs';

// Strict connectivity for topology-changing sculpt operations. Boundary meshes are allowed.
export function buildSculptConnectivity(positions, indices) {
  const topology = buildMeshTopology(positions, indices);
  const twin = new Int32Array(indices.length).fill(-1);
  const next = new Int32Array(indices.length);
  const origin = Uint32Array.from(indices);
  const vertexFaces = Array.from({length: topology.vertexCount}, () => []);
  const firstOutgoing = new Int32Array(topology.vertexCount).fill(-1);
  const directed = new Map(), seenFaces = new Set();
  const stride=topology.vertexCount;
  const numberEdge=Number.isSafeInteger(stride*stride);
  const numberFace=Number.isSafeInteger(stride*stride*stride);
  const edgeKey=(a,b)=>numberEdge?a*stride+b:a+':'+b;
  const faceKey=(a,b,c)=>numberFace?(a*stride+b)*stride+c:a+':'+b+':'+c;
  for (const edge of topology.edges) if (edge.faces.length > 2) throw new Error('Non-manifold edge.');
  for (let f=0; f<topology.faceCount; f++) {
    const [a,b,c] = topology.faces[f];
    const lo=Math.min(a,b,c),hi=Math.max(a,b,c),key=faceKey(lo,a+b+c-lo-hi,hi);
    if (seenFaces.has(key)) throw new Error('Duplicate face.');
    seenFaces.add(key);
    const A=3*a,B=3*b,C=3*c;
    const ux=positions[B]-positions[A],uy=positions[B+1]-positions[A+1],uz=positions[B+2]-positions[A+2];
    const vx=positions[C]-positions[A],vy=positions[C+1]-positions[A+1],vz=positions[C+2]-positions[A+2];
    const area=Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx);
    if (!Number.isFinite(area) || area===0) throw new Error('Triangle has zero or invalid area.');
    for (let k=0;k<3;k++) {
      const h=3*f+k, n=3*f+(k+1)%3, x=origin[h], y=origin[n];
      next[h]=n;
      if(firstOutgoing[x]<0)firstOutgoing[x]=h;
      vertexFaces[x].push(f);
      const forward=edgeKey(x,y), reverse=edgeKey(y,x);
      if (directed.has(forward)) throw new Error('Inconsistent face winding.');
      if (directed.has(reverse)) { const other=directed.get(reverse); twin[h]=other; twin[other]=h; }
      directed.set(forward,h);
    }
  }
  // Rotate around the vertex in one direction. Only an open fan needs
  // its opposite side walked as well. Use the original incident degree to
  // reject disconnected components regardless of where the walk starts.
  for(let v=0;v<firstOutgoing.length;v++){
    const degree=vertexFaces[v].length;
    if(degree<2)continue;
    const start=firstOutgoing[v];
    let h=start,seen=1;
    while((h=twin[next[next[h]]])>=0&&h!==start){
      if(++seen>degree)throw new Error('Disconnected vertex fan.');
    }
    if(h<0){
      h=start;
      while(twin[h]>=0){
        h=next[twin[h]];
        if(++seen>degree)throw new Error('Disconnected vertex fan.');
      }
    }
    if(seen!==degree)throw new Error('Disconnected vertex fan.');
  }
  return {...topology, origin, next, twin, vertexFaces, boundaryCount:twin.reduce((n,h)=>n+(h<0),0)};
}
