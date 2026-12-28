import {mediaHash} from './production-media-store.mjs';
import {FILE_LIMIT} from './project-core.mjs';

const size = 1024 * 1024;
async function assemble(store, manifest, validate) {
  const {length, hashes, hash} = manifest;
  if (!Number.isSafeInteger(length) || length < 1 || length > FILE_LIMIT ||
      !Array.isArray(hashes) || hashes.length !== Math.ceil(length / size)) throw Error('Invalid checkpoint');
  const result = new Uint8Array(length);
  for (const [index, id] of hashes.entries()) {
    const bytes = await store.get(id);
    if (!(bytes instanceof Uint8Array) || bytes.length !== Math.min(size,length-index*size) ||
        await mediaHash(bytes) !== id) throw Error('Damaged checkpoint chunk');
    result.set(bytes,index*size);
  }
  if (await mediaHash(result) !== hash) throw Error('Damaged checkpoint');
  validate?.(result);
  return result;
}
/** older: reads the checkpoint saved before chunks existed, for when no chunked revision is usable. */
export async function readChunks(store, validate, older) {
  const revisions = await store.get('head');
  for (const entry of revisions ?? []) {
    try { return await assemble(store, entry, validate); } catch { /* Try previous revision. */ }
  }
  if (older) try { return await older(); } catch (error) { if (!revisions) throw error; }
  if (!revisions) return null;
  throw Error('No intact chunked checkpoint');
}
export async function saveChunks(store, bytes, validate) {
  if (!bytes.length || bytes.length > FILE_LIMIT) throw Error('Invalid checkpoint size');
  validate?.(bytes);
  const previous = await store.get('head') || [];
  const hash = await mediaHash(bytes), hashes = [];
  let reused = 0;
  for (let offset=0;offset<bytes.length;offset+=size) {
    const chunk = bytes.slice(offset,offset+size), id = await mediaHash(chunk);
    const cached = await store.get(id);
    if (cached instanceof Uint8Array && await mediaHash(cached) === id) reused++;
    else await store.put(id,chunk);
    hashes.push(id);
  }
  const head = [{hash,hashes,length:bytes.length}];
  for (const entry of previous) {
    if (entry.hash === hash) continue;
    try { await assemble(store,entry,validate); } catch { continue; }
    head.push(entry);
    break;
  }
  await store.put('head',head);
  return {chunks:hashes.length,reused};
}

export function chunkStore(db, key) {
  const run = (id,value) => new Promise((resolve,reject)=>{
    const tx = db.transaction('revisions',value === undefined ? 'readonly' : 'readwrite');
    const table = tx.objectStore('revisions');
    const request = value === undefined ? table.get([key,id]) : table.put(value,[key,id]);
    if (id === 'head' && value) {
      // Two chunked revisions replace the checkpoint saved before chunks existed.
      if (value.length > 1) table.delete(key);
      const keep = new Set(['head',...value.flatMap(v=>v.hashes)]);
      const cursor = table.openKeyCursor(IDBKeyRange.bound([key],[key,[]]));
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        if (!keep.has(row.key[1])) table.delete(row.key);
        row.continue();
      };
    }
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || Error('Checkpoint write interrupted'));
  });
  return {get:id=>run(id), put:run};
}
