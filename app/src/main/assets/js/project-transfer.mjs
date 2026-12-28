import { bytesToBase64 } from './core.mjs';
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
