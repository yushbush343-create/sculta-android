// Every setting of the person generator in one table: where it lives in the recipe, how it is shown, what it may be.
import {ANCESTRY,BASE_LAYER,BODY_SHAPES,BUILDS,FACE_GROUPS,UNEVEN} from './human.mjs';
import {BODY_TYPES} from './anatomy.mjs';
import {SKIN_TONES,UNREAL_TONES} from './character-materials.mjs';
import {CATALOGUE} from './human-catalogue.mjs';

export const words=id=>id.replace(/[A-Z]/g,c=>' '+c.toLowerCase()).replace(/^./,c=>c.toUpperCase());
const named=kind=>CATALOGUE.filter(i=>i.kind===kind).map(i=>[i.id,i.label]);
// `quiet` settings are left out of the recipe while they are neutral.
const slide=(section,id,at,label,more={})=>({section,id,at,label,type:'range',min:-100,max:100,step:1,value:0,scale:100,quiet:true,...more});
const share=(section,id,at,label,value=0,more={})=>slide(section,id,at,label,{min:0,value,...more});
const pick=(section,id,at,label,options,value=options[0][0],more={})=>({section,id,at,label,type:'select',options,value,...more});
const color=(section,id,at,label,value,more={})=>({section,id,at,label,type:'color',value,...more});
const SHAPE_LABELS={belly:'Belly',bust:'Chest size',backWidth:'Back width',seat:'Seat',armMuscle:'Arm muscle',armFat:'Arm softness',legMuscle:'Leg muscle',legFat:'Leg softness',neckSize:'Neck thickness'};
const SIZES={shoulders:['Shoulder width',75,125],waist:['Waist width',75,125],hips:['Hip width',75,125],legs:['Leg length',75,122],arms:['Arm length',75,113],hands:['Hand length',75,125],feet:['Foot length',75,125],neck:['Neck length',75,125],head:['Head height',85,135]};
const WORN={top:'Top',bottom:'Trousers, shorts or skirt',dress:'Dress or overalls',shoes:'Shoes',hat:'Hat'};
const WORN_START={top:['tee','#7a3b3b'],bottom:['jeans','#4a4f58'],dress:['','#3f5a55'],shoes:['trainers','#c9c9c6'],hat:['','#55504a']};

export const CONTROLS=[
  {section:'seed',id:'seed',at:'hair.seed',label:'Variation seed',type:'number',min:0,max:4294967295,step:1,value:1},
  pick('main','body','bodyType','Body type',Object.keys(BODY_TYPES).map(k=>[k,words(k)])),
  slide('main','figure','build.figure','Masculine to feminine',{value:-100,quiet:false}),slide('main','muscle','build.muscle','Muscle',{value:10,quiet:false}),slide('main','weight','build.weight','Weight',{quiet:false}),share('main','age','build.age','Age'),
  pick('main','detail','detail','Detail',[['game','Game, about 10,000 triangles'],['high','High, about 18,000 triangles'],['light','Light, about 3,600 triangles'],['far','Far away, about 1,900 triangles']]),
  {section:'main',id:'height',at:'heightMeters',label:'Height (m)',type:'number',min:.51,max:2.59,step:.01,value:1.75},
  ...Object.entries(SIZES).map(([k,[label,min,max]])=>({section:'proportions',id:k,at:'proportions.'+k,label,type:'range',min,max,step:1,value:100,scale:1,data:{bodyProportion:k}})),
  ...BODY_SHAPES.map(k=>slide('shapes',k,'build.'+k,SHAPE_LABELS[k])),
  ...ANCESTRY.map(k=>share('ancestry','ancestry-'+k,'ancestry.'+k,words(k))),
  ...Object.entries(FACE_GROUPS).flatMap(([group,list])=>list.map(k=>slide('face:'+group,'face-'+k,'face.'+k,words(k),k==='eyeOpen'?{value:30}:{}))),
  ...UNEVEN.map(k=>slide('uneven','uneven-'+k,'uneven.'+k,words(k))),
  pick('skin','surface','surface','Skin and cloth maps',[['1024','1024 pixels'],['512','512 pixels, faster'],['0','Off, vertex colors only']],'1024',{number:true}),
  pick('skin','skin','skinTone','Skin tone',[...Object.keys(SKIN_TONES),...Object.keys(UNREAL_TONES)].map(k=>[k,words(k)+(UNREAL_TONES[k]?' (not human)':'')]),'medium'),
  ...[['pores','Pores',50],['oil','Oiliness',35],['wrinkles','Wrinkles'],['blush','Blush'],['freckles','Freckles'],['stubble','Stubble'],['scalp','Shaved scalp shade',40],['tired','Tired eyes'],['grime','Grime']].map(([k,label,v=0])=>share('skin',k,'skin.'+k,label,v,{quiet:!v})),
  color('skin','base-layer','baseLayer','Base layer color',BASE_LAYER),
  color('tints','lip-tint','lipTint','Lips','#ffffff'),color('tints','palm-tint','palmTint','Palms','#ffffff'),color('tints','sole-tint','soleTint','Soles','#ffffff'),
  color('eyes','iris','irisColor','Iris color','#4a7a8c'),share('eyes','pupil','eye.pupil','Pupil size',32,{min:10,max:80,quiet:false}),share('eyes','redness','eye.redness','Red eyes',20,{quiet:false}),color('eyes','eye-white','eye.white','White of the eye','#f4efe9'),
  pick('eyes','brow','brow.id','Eyebrows',named('brow')),pick('eyes','lash','lash.id','Eyelashes',named('lash')),share('eyes','teeth','mouth.teeth','Stained teeth',20,{quiet:false}),
  pick('hair','hair','hair.id','Hairstyle',[['','Sculpted locks'],['strands','Grown hair, can be combed'],...named('hair')],'hair-side'),color('hair','hair-color','hair.color','Hair color','#6f583e'),
  pick('locks','hair-style','hair.style','Lock shape',[['sweep','Side sweep'],['back','Brushed back'],['fringe','Loose fringe']]),
  {section:'locks',id:'hair-length',at:'hair.length',label:'Hair length (cm)',type:'number',min:2,max:65,step:1,value:12,scale:100},
  {section:'locks',id:'hair-density',at:'hair.strands',label:'Hair strands',type:'number',min:1,max:400,step:1,value:80},share('locks','hair-curl','hair.curl','Hair curl',0,{quiet:false}),
  pick('strands','strand-style','groom.style','Combed',[['natural','From the crown, fringe at the brows'],['side','Side parting'],['middle','Middle parting'],['back','Back'],['up','Standing up']]),
  {section:'strands',id:'strand-length',at:'groom.length',label:'Length (cm)',type:'number',min:.5,max:80,step:.5,value:12,scale:100},
  ...[['density','Density',70,{min:5}],['sides','Length at the sides',100],['lift','Volume',35],['wave','Wave',20],['curl','Curl',0],['clump','Clumping',35],['width','Lock width',100,{min:30,max:200}],['taper','Thin tips',60]].map(([k,label,v,more={}])=>share('strands','strand-'+k,'groom.'+k,label,v,{quiet:false,...more})),
  ...[['moustache','Moustache'],['beard','Beard'],['sideburns','Sideburns']].map(([k,label])=>share('beard',k,'groom.'+k,label)),
  {section:'beard',id:'beard-length',at:'groom.beardLength',label:'Beard length (cm)',type:'number',min:.3,max:35,step:.1,value:2,scale:100},share('beard','beard-curl','groom.beardCurl','Beard curl',0,{quiet:false}),
  ...[['arms','Hair on the forearms'],['legs','Hair on the legs']].map(([k,label])=>share('beard',k+'-hair','groom.'+k,label)),
  ...Object.entries(WORN).flatMap(([kind,label])=>{
    const [start,tint]=WORN_START[kind],section='wear:'+kind;
    return [pick(section,kind,`worn.${kind}.id`,label,[['','None'],...named(kind)],start),color(section,kind+'-color',`worn.${kind}.color`,'Color',tint),
      share(section,kind+'-loose',`worn.${kind}.loose`,'Looser fit',0,{scale:1}),share(section,kind+'-damage',`worn.${kind}.damage`,'Damage',0,{scale:1}),share(section,kind+'-dirt',`worn.${kind}.dirt`,'Dirt',0,{scale:1})];
  }),
  pick('rig','rig','rig','Skeleton',[['full','Full: collarbones, fingers, toes, jaw, eyes'],['light','Light: 17 joints for crowds']]),
  share('rig','muscles','muscles','Moving muscles, full skeleton only',0,{max:200}),
  share('rig','swing','swing','Loose hair and skirts, on bones of their own',0)
];
export const DEFAULTS=Object.freeze(Object.fromEntries(CONTROLS.map(c=>[c.id,c.type==='select'?String(c.value):c.value])));

const read=(spec,path)=>path.split('.').reduce((o,k)=>o?.[k],spec);
function write(spec,path,value){
  const keys=path.split('.'),last=keys.pop();let o=spec;
  for(const k of keys) o=o[k]??={};
  o[last]=value;
}
const tintable=id=>Boolean(CATALOGUE.find(i=>i.id===id)?.tint);

// Control values to a generator description, and back. Values are what the inputs show.
export function toSpec(values){
  const spec={name:'OriginalCharacter',base:'human',face:{},proportions:{height:100},hair:{}};
  for(const c of CONTROLS){
    const v=values[c.id],neutral=c.type==='range'&&v===(c.id==='eyeOpen'?NaN:0);
    if(c.quiet&&neutral) continue;
    if(c.section.startsWith('wear:')&&!values[c.section.slice(5)]) continue;
    if(c.at==='hair.id'&&!v||c.section==='strands'&&values.hair!=='strands'||c.id.startsWith('beard-')&&!(values.beard||values.moustache||values.sideburns)) continue;
    write(spec,c.at,c.number?Number(v):c.scale?v/c.scale:v);
  }
  const {worn}=spec;delete spec.worn;
  if(worn) spec.wear=Object.keys(WORN).filter(k=>worn[k]).map(k=>{const {color:tint,...item}=worn[k];return {...item,...(tintable(item.id)?{color:tint}:{})};});
  if(!spec.surface){delete spec.surface;for(const k of ['skin','eye','mouth','brow','lash','groom']) delete spec[k];}
  return spec;
}
export function fromSpec(spec){
  const kindOf=id=>CATALOGUE.find(i=>i.id===id)?.kind,worn=Object.fromEntries((spec.wear??[]).map(({id,...rest})=>[kindOf(id),{id,...rest}])),from={...spec,worn},old=!Object.hasOwn(spec,'surface');
  const missing={surface:'0',rig:'light',hair:'',...Object.fromEntries(Object.keys(WORN).map(k=>[k,''])),
    muscle:Math.round((BUILDS[spec.bodyType]?.muscle??0)*100),weight:Math.round((BUILDS[spec.bodyType]?.weight??0)*100)};
  return Object.fromEntries(CONTROLS.map(c=>{
    let v=read(from,c.at);
    if(v===undefined) return [c.id,c.at.startsWith('proportions.')?BODY_TYPES[spec.bodyType]?.[c.id]??100:Object.hasOwn(missing,c.id)?missing[c.id]:c.quiet?0:DEFAULTS[c.id]];
    if(c.scale) v=Math.round(v*c.scale*1e4)/1e4;
    return [c.id,c.type==='select'?String(v):v];
  }));
}
