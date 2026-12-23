// Import this first in any test that creates a character.
import {readFileSync} from 'node:fs';
import {loadHuman} from '../app/src/main/assets/js/human.mjs';
const human=new URL('../app/src/main/assets/human/',import.meta.url);
export const file=new Uint8Array(readFileSync(new URL('base.bin',human)));
export const readWear=id=>new Uint8Array(readFileSync(new URL(`wear/${id}.bin`,human)));
await loadHuman(file);
