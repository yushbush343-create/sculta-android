import { bytesToBase64, base64ToBytes } from './core.mjs';
import { mediaHash } from './production-media-store.mjs';

const size = 256 * 1024;
let sending = false;
export async function sendProject(bridge, name, mime, bytes) {
  if (sending) throw Error('Project transfer already in progress.');
  sending = true;
  try {
    const id = await mediaHash(bytes);
    for (let attempt = 0; attempt < 2; attempt++) {
      let offset = bridge.startProject(id, bytes.length);
      if (!Number.isInteger(offset) || offset < 0 || offset > bytes.length)
        throw Error('Cannot start project transfer.');
      try {
        while (offset < bytes.length) {
          const chunk = bytes.subarray(offset, offset + size);
          if (!bridge.addProject(id, offset, bytesToBase64(chunk)))
            throw Error('Project transfer interrupted.');
          offset += chunk.length;
          if (offset % (4 * size) === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
        break;
      } catch (error) {
        if (attempt) throw error;
      }
    }
    if (!bridge.finishProject(id, name, mime)) throw Error('Project transfer verification failed.');
  } finally {
    sending = false;
  }
}

export async function receiveProject(bridge, {token, length, hash}) {
  if (!Number.isSafeInteger(length) || length < 1 || length > 25 * 1024 * 1024 ||
      typeof token !== 'string' || !token || !/^[a-f0-9]{64}$/.test(hash))
    throw Error('Invalid project transfer.');
  const bytes = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += size) {
    const expected = Math.min(size, length - offset);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const text = bridge.readProjectChunk(token, offset);
        if (typeof text !== 'string' || text.length !== Math.ceil(expected / 3) * 4)
          throw Error('Missing chunk');
        const chunk = base64ToBytes(text);
        if (chunk.length !== expected) throw Error('Truncated chunk');
        bytes.set(chunk, offset);
        break;
      } catch {
        if (attempt) throw Error('Project import interrupted. Select the file again.');
      }
    }
    if ((offset + size) % (4 * size) === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (await mediaHash(bytes) !== hash) throw Error('Project import verification failed.');
  return bytes;
}
