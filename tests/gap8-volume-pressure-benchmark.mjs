// Run: node tests/gap8-volume-pressure-benchmark.mjs /path/to/baseline-checkout
// Interleaves equivalent sustained inputs. Desktop CPU time, not GPU or phone.
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createVolume as after} from '../app/src/main/assets/js/vfx-volume.mjs';
if (!process.argv[2]) throw Error('Pass a baseline checkout directory.');
const {createVolume:before}=await import(pathToFileURL(resolve(process.argv[2],'app/src/main/assets/js/vfx-volume.mjs')));
const hash=s=>{let h=createHash('sha256');for(let k of ['density','fuel','temperature','u','v','w','pressure'])h.update(Buffer.from(s[k].buffer));return h.digest('hex')};
for (const [kind,quality] of [['smoke','low'],['fire','medium'],['explosion','high']]) {
  const v=[before,after].map(make=>make({id:'volume',kind,quality,size:[2,2,2]})), samples=[[],[]];
  for (let i=0;i<36;i++) for (let k of i%2?[1,0]:[0,1]) {
    const t=performance.now(); v[k].step(1/30); if(i>=10)samples[k].push(performance.now()-t);
  }
  for (let k of [0,1]) {
    const ms=samples[k].sort((x,y)=>x-y);
    console.log(kind,quality,k?'optimized':'baseline',ms[ms.length>>1].toFixed(3),ms[Math.floor(ms.length*.95)].toFixed(3),hash(v[k].grid));
  }
}
