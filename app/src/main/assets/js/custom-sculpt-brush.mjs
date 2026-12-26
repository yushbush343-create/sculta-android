import {SCULPT_FALLOFFS} from './sculpt-core.mjs';
import {sculptBrushDefinition} from './sculpt-brush-library.mjs';

const MAX_BRUSHES=32,MAX_LIBRARY_LENGTH=160000,MAX_NAME=40;
export const CUSTOM_BRUSH_STORAGE='sculta.brush.library.v1';
export const customBrushNameKey=name=>name.normalize('NFC').toLowerCase();

function number(v,min,max,label){
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError('Invalid brush '+label+'.');
 return v;
}
function choice(v,opts,label){
 if(!opts.includes(v))throw new Error('Invalid brush '+label+'.');
 return v;
}

export function createCustomBrush(name,source={},pixels=[]){
 const clean=typeof name==='string'?name.normalize('NFC').trim():'';
 if(!clean||clean.length>MAX_NAME||/[\u0000-\u001f\u007f]/.test(clean))
  throw new Error('Use a brush name from 1 to '+MAX_NAME+' characters.');
 const {brush,radius,strength,falloff,alpha='round',curve='linear',spacing=.12,rotation=1}=source??{};
 if(!sculptBrushDefinition(brush))throw new Error('Unknown custom brush base.');
 const settings={
  brush,radius:number(radius,.05,2.5,'radius'),strength:number(strength,.01,1,'strength'),
  falloff:choice(falloff,SCULPT_FALLOFFS,'falloff'),alpha:choice(alpha,['round','soft','ring','ridges','stamp'],'alpha'),
  curve:choice(curve,['linear','soft','firm','smooth'],'pressure curve'),spacing:number(spacing,.05,1,'spacing'),
  rotation:choice(rotation,[-1,1],'rotation')
 };
 if((!Array.isArray(pixels)&&!(pixels instanceof Uint8Array))||![0,1024].includes(pixels.length))
  throw new Error('Invalid brush stamp size.');
 const stamp=Array.from(pixels);
 if(stamp.some(value=>!Number.isInteger(value)||value<0||value>255))throw new Error('Invalid brush stamp pixel.');
 if(alpha==='stamp'&&!stamp.some(Boolean))throw new Error('Draw a stamp before saving this brush.');
 return {name:clean,settings,stamp};
}
function checked(entries){
 if(!Array.isArray(entries)||entries.length>MAX_BRUSHES)
  throw new Error('Custom brush library supports up to '+MAX_BRUSHES+' brushes.');
 const names=new Set();
 return Array.from(entries,record=>{
  const brush=createCustomBrush(record?.name,record?.settings,record?.stamp);
  const key=customBrushNameKey(brush.name);
  if(names.has(key))throw new Error('Duplicate custom brush name.');
  names.add(key);
  return brush;
 });
}

export function encodeCustomBrushes(entries){
 return JSON.stringify({version:1,brushes:checked(entries)});
}
export function decodeCustomBrushes(raw){
 if(raw==null)return [];
 if(typeof raw!=='string'||raw.length>MAX_LIBRARY_LENGTH)throw new Error('Invalid custom brush library.');
 let library;
 try{library=JSON.parse(raw);}catch{throw new Error('Invalid custom brush library.');}
 if(library?.version!==1||!Array.isArray(library.brushes))throw new Error('Invalid custom brush library.');
 return checked(library.brushes);
}

export function encodePortableBrush(value){
 const brush=createCustomBrush(value?.name,value?.settings,value?.stamp);
 return JSON.stringify({format:'sculta-brush',version:1,brush});
}
export function decodePortableBrush(raw){
 if(typeof raw!=='string'||!raw.length||raw.length>8192)throw Error('Invalid Sculta brush file.');
 let file;
 try{file=JSON.parse(raw);}catch{throw Error('Invalid Sculta brush file.');}
 if(file?.format!=='sculta-brush'||file.version!==1||!file.brush)throw Error('Invalid Sculta brush file.');
 return createCustomBrush(file.brush.name,file.brush.settings,file.brush.stamp);
}
export function addPortableBrush(entries,raw){
 const imported=decodePortableBrush(raw),key=customBrushNameKey(imported.name),library=checked(entries);
 if(library.some(brush=>customBrushNameKey(brush.name)===key))throw Error('That brush name is already saved. Existing brushes were not changed.');
 return checked([...library,imported]);
}
