// Worst fold each mouth expression adds, per face setting (0, -1, +1, blink fixture).
// Same fold measure as character-lid-crease.mjs. Run: node scripts/character-mouth-crease.mjs
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {deltas,labels} from '../app/src/main/assets/js/performance-face.mjs';
import {edgeFolds,faceFor,SETTINGS} from './character-lid-crease.mjs';
const rows={};
for(const s of SETTINGS){
  const c=animateCharacter(rigCharacter(createCharacter({face:faceFor(s),hair:{strands:1}})));
  const g=buildCharacterExport(c).root.getObjectByName('Body').geometry,T=deltas(g,c.facePoints);
  const pos=g.attributes.position.array,idx=g.index.array;
  for(const slot of [3,4,5,6,7,8,9]){
    const t=T[slot],keep=new Set();
    for(let i=0;i<g.attributes.position.count;i++)if(Math.hypot(t.getX(i),t.getY(i),t.getZ(i))>1e-6)keep.add(i);
    const open=edgeFolds(pos,idx,keep),cl=edgeFolds(pos,idx,keep,t);
    let w=0,wk='';for(const [k,d] of cl){const v=d-open.get(k);if(v>w){w=v;wk=k;}}
    const key=labels[slot];(rows[key]||=[]).push(w);
  }
}
for(const [k,a] of Object.entries(rows))console.log(k.padEnd(22),'worst added fold per setting (deg):',a.map(x=>x.toFixed(1)).join(', '));
