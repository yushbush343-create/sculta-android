// The disk half of the simulation recorder. A take is written in short chunks, so a minute fits and a closed app keeps it.
export const TAKE = Object.freeze({ seconds: 60, chunk: 2, bytes: 256 * 1024 * 1024 });

const wait = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

/** One take at a time: 'take' holds what it is and its list of chunks, 'chunks' the frames. A chunk and the list change in one transaction. */
export async function openTakeStore(indexedDB = globalThis.indexedDB, name = 'sculta-sim-take') {
  if (!indexedDB) throw Error('This device has no local storage for takes.');
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => { open.result.createObjectStore('take'); open.result.createObjectStore('chunks'); };
  const db = await wait(open);
  db.onversionchange = () => db.close();
  const change = (run) => new Promise((resolve, reject) => {
    const tx = db.transaction(['take', 'chunks'], 'readwrite');
    tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error ?? Error('The take could not be saved.'));
    run(tx.objectStore('take'), tx.objectStore('chunks'));
  });
  return {
    async read() {
      const take = db.transaction('take').objectStore('take'), [about, chunks] = await Promise.all([wait(take.get('about')), wait(take.get('chunks'))]);
      return about && chunks?.length ? { ...about, chunks } : null;
    },
    chunk: (n) => wait(db.transaction('chunks').objectStore('chunks').get(n)),
    clear: (about) => change((take, chunks) => { take.clear(); chunks.clear(); if (about) take.put(about, 'about'); }),
    write: (list, n, frames, dropped) => change((take, chunks) => { take.put(list, 'chunks'); chunks.put(frames, n); for (const d of dropped) chunks.delete(d); })
  };
}

const bytesOf = (frames) => { const seen = new Set(); for (const f of frames) for (const s of f.surfaces) for (const v of Object.values(s)) if (ArrayBuffer.isView(v)) seen.add(v); return [...seen].reduce((n, v) => n + v.byteLength, 0); };

/** Records frames through a store. Writes run one after another; a failed write ends the disk copy, never the simulation. */
export function createTake(store, about) {
  const take = { ...about, chunks: [] };
  let pending = [], next = 0, failed = null, closed = false;
  // The queue belongs to the store, so clearing an old take can never run after a new one began.
  const work = (run) => (store.queue = (store.queue ?? Promise.resolve()).then(() => (failed ? undefined : run())).catch((error) => { failed ??= error; }));
  work(() => store.clear(about));
  const flush = () => {
    if (!pending.length || failed || closed) return store.queue;
    const frames = pending, n = next++; pending = [];
    take.chunks.push({ n, from: frames[0].time, to: frames.at(-1).time, bytes: bytesOf(frames) });
    const dropped = [], full = () => take.chunks.length > 1 && (take.chunks[1].from <= frames.at(-1).time - TAKE.seconds || take.chunks.reduce((s, c) => s + c.bytes, 0) > TAKE.bytes);
    while (full()) dropped.push(take.chunks.shift().n);
    const list = take.chunks.slice();
    return work(() => (closed ? undefined : store.write(list, n, frames, dropped)));
  };
  return {
    push(frame) { if (failed || closed) return; pending.push(frame); if (frame.time - pending[0].time >= TAKE.chunk) flush(); },
    flush,
    get from() { return failed ? null : take.chunks[0]?.from ?? null; },
    get error() { return failed?.message ?? null; },
    read: (from, to, visit) => flush().then(() => { if (failed) throw failed; return readTake(store, take, from, to, visit); }),
    remove() { closed = true; pending = []; return work(() => store.clear()); }
  };
}

/** Frames from one time to another, oldest first. visit may throw to stop before everything is in memory. */
export async function readTake(store, take, from, to, visit = () => {}) {
  const out = [];
  for (const c of take.chunks) {
    if (c.to < from || c.from > to) continue;
    const frames = await store.chunk(c.n);
    if (!Array.isArray(frames) || !frames.length || frames[0].time !== c.from || frames.at(-1).time !== c.to) throw Error('Part of this take is missing.');
    for (const f of frames) if (f.time >= from && f.time <= to) { visit(f); out.push(f); }
  }
  return out;
}
