import { FILE_LIMIT, unpackProject } from './project-core.mjs';
import { mediaHash, sniffMedia } from './production-media-store.mjs';

// SCPM v1, SHA-256 of payload, then length-prefixed project and ordered unique media.
const magic = 'SCPM1';
const header = magic.length + 64;
export const isPortable = data => new TextDecoder().decode(data.subarray(0, magic.length)) === magic;
function sources(project) {
  const rows = new Map();
  for (const a of project.production?.sequence?.assets || []) {
    rows.set(a.hash, a.name);
    if (a.proxy) rows.set(a.proxy.hash, a.name + ' proxy');
  }
  return rows;
}
export async function packPortable(raw, store) {
  const { project } = unpackProject(raw);
  const parts = [raw];
  let total = header + 4 + raw.length;
  for (const [hash, name] of sources(project)) {
    const row = await store.get(hash);
    if (!row) throw Error('Missing media. Relink ' + name);
    const bytes = new Uint8Array(row.bytes);
    if (await mediaHash(bytes) !== hash) throw Error('Stale media. Relink ' + name);
    sniffMedia(bytes);
    total += 4 + bytes.length;
    if (total > FILE_LIMIT) throw Error('Portable project exceeds 25 MiB');
    parts.push(bytes);
  }
  if (total > FILE_LIMIT) throw Error('Portable project exceeds 25 MiB');
  const out = new Uint8Array(total), view = new DataView(out.buffer);
  let offset = header;
  for (const part of parts) {
    view.setUint32(offset, part.length, true);
    out.set(part, offset + 4);
    offset += part.length + 4;
  }
  out.set(new TextEncoder().encode(magic + await mediaHash(out.subarray(header))));
  return out;
}
export async function readPortable(data) {
  const fail = () => { throw Error('Corrupt portable project'); };
  if (data.length > FILE_LIMIT || data.length < header + 4 || !isPortable(data)) fail();
  if (await mediaHash(data.subarray(header)) !== new TextDecoder().decode(data.subarray(magic.length,header))) fail();
  const view = new DataView(data.buffer,data.byteOffset,data.byteLength);
  let offset = header;
  function take() {
    if (offset + 4 > data.length) fail();
    const size = view.getUint32(offset,true);
    offset += 4;
    if (!size || offset + size > data.length) fail();
    offset += size;
    return data.subarray(offset - size, offset);
  }
  const result = unpackProject(take()), media = [];
  for (const hash of sources(result.project).keys()) {
    const bytes = take();
    if (await mediaHash(bytes) !== hash) fail();
    media.push({hash, bytes, mime:sniffMedia(bytes).mime});
  }
  if (offset !== data.length) fail();
  return {...result, media};
}
