// Import this first in any test that creates a character.
import {readFileSync} from 'node:fs';
import {loadHuman} from '../app/src/main/assets/js/human.mjs';
export const file=new Uint8Array(readFileSync(new URL('../app/src/main/assets/human/base.bin',import.meta.url)));
await loadHuman(file);
