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
