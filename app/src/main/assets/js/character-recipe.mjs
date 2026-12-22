import {checkStrokes} from './strands.mjs';

// Only generator inputs cross this boundary. Rig keys, fitted clothing and
// sculpt buffers belong to the saved scene and are never regenerated on load.
export function copySpec(spec){
 const {hair={}}=spec,copy=structuredClone(Object.fromEntries(Object.entries(spec).filter(([,v])=>typeof v!=='function')));
 return {...copy,face:{...copy.face},proportions:{...copy.proportions},hair:{...copy.hair,...(Array.isArray(hair.edits)?{edits:hair.edits.map(edit=>({...edit,delta:edit.delta?.slice()}))}:{})}};
}

export function recipe(spec,motion){
 const seed=spec?.hair?.seed;
 if(!Number.isInteger(seed)||seed<0||seed>4294967295)throw Error('Use a whole seed between 0 and 4294967295.');
 if(!['wave','breathing-idle','walk'].includes(motion))throw Error('Invalid sample motion.');
 const edits=spec.hair.edits??[];
 if(!Array.isArray(edits)||edits.length>64||edits.some(e=>!Number.isInteger(e?.guide)||e.guide<0||
    !Number.isInteger(e.point)||e.point<1||!Array.isArray(e.delta)||e.delta.length!==3||
    !e.delta.every(n=>Number.isFinite(n)&&Math.abs(n)<=10)))throw Error('Invalid guide edits.');
 if(spec.groom?.strokes) checkStrokes(spec.groom.strokes);
 return {version:1,spec:copySpec(spec),motion};
}

export function recipeHistory(initial){
 const states=[JSON.stringify(initial)];
 let cursor=0;
 return {
  get canUndo(){return cursor>0;},
  get canRedo(){return cursor+1<states.length;},
  push(next){
   const encoded=JSON.stringify(next);
   if(encoded===states[cursor])return;
   states.length=cursor+1;
   states.push(encoded);
   if(states.length>31)states.shift();
   cursor=states.length-1;
  },
  undo(){return cursor?JSON.parse(states[--cursor]):null;},
  redo(){return cursor+1<states.length?JSON.parse(states[++cursor]):null;}
 };
}
