import {loadSculta} from '../engine/sculta-edge.mjs';
import {runRemesh} from './remesh-core.mjs';

self.onmessage = async ({data}) => {
  try {
    const response = await fetch(new URL('../engine/sculta.wasm', import.meta.url));
    if (!response.ok) throw Error('Local WASM engine unavailable.');
    const engine = await loadSculta(response);
    const result = runRemesh(engine,data.parts,data.resolution,data.budget,data.preserve);
    self.postMessage(result,[result.positions.buffer,result.indices.buffer]);
  } catch (error) {
    self.postMessage({error:error.message || String(error)});
  }
};
