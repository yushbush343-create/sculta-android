export function bytesToBase64(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    for (let i = 0; i < chunk.length; i += 1) binary += String.fromCharCode(chunk[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(value) {
  const binary = atob(String(value ?? ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function safeFilename(value, fallback = 'sculta-model') {
  const base = String(value ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[^\w.-]/g, '_').replace(/^\.+/, '');
  const suffix = cleaned.match(/\.sculta(?:project|bundle)$/i)?.[0];
  if (suffix && cleaned.length > 100) return cleaned.slice(0, 100 - suffix.length) + suffix;
  return cleaned.slice(0, 100) || fallback;
}

export function extensionForFormat(format) {
  const normalized = String(format ?? '').toLowerCase().replace(/^\./, '');
  return normalized === 'stp' ? 'step' : normalized;
}

export function mimeForFormat(format) {
  switch (extensionForFormat(format)) {
    case 'glb': return 'model/gltf-binary';
    case 'fbx': return 'application/octet-stream';
    case 'step': return 'model/step';
    case '3mf': return 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml';
    case 'stl': return 'model/stl';
    case 'obj': return 'text/plain';
    case 'svg': return 'image/svg+xml';
    case 'png': return 'image/png';
    case 'sculta': case 'txt': return 'text/plain';
    case 'scultaproject': return 'application/vnd.sculta.project+json';
    default: return 'application/octet-stream';
  }
}

// The engine's own STL writer keeps only the first object; its OBJ holds them all, in the same millimeters.
export function sceneBytes(session, format) {
  if (format !== 'stl') return session.exportSceneBytes(format);
  const points=[],triangles=[];
  for (const line of new TextDecoder().decode(session.exportSceneBytes('obj')).split('\n')) {
    const [kind,...rest]=line.trim().split(/\s+/);
    if (kind==='v') points.push(rest.map(Number));
    else if (kind==='f') {
      const corners=rest.map(item=>points[parseInt(item,10)-1]);
      if (corners.length!==3 || corners.some(p=>!p||p.length<3||!p.every(Number.isFinite))) throw Error('This scene cannot be written as STL.');
      triangles.push(corners);
    }
  }
  if (!triangles.length) throw Error('No triangles to export.');
  const bytes=new Uint8Array(84+triangles.length*50),view=new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('Sculta binary STL, millimeters'));
  view.setUint32(80,triangles.length,true);
  triangles.forEach(([a,b,c],i)=>{
    const u=[0,1,2].map(k=>b[k]-a[k]),v=[0,1,2].map(k=>c[k]-a[k]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],length=Math.hypot(...n)||1;
    [n.map(x=>x/length),a,b,c].flatMap(p=>p.slice(0,3)).forEach((x,k)=>view.setFloat32(84+i*50+k*4,x,true));
  });
  return bytes;
}
