// Ready-made people and seeded random ones, as recipes for the person generator.
import {BODY_SHAPES,FACE_GROUPS,FEATURES,UNEVEN} from './human.mjs';
import {DEFAULTS,toSpec} from './person-controls.mjs';

const make=o=>toSpec({...DEFAULTS,...o});
export const PEOPLE=Object.freeze({
  'Investigator':make({body:'average',figure:-70,age:30,skin:'light','ancestry-european':60,hair:'hair-quiff','hair-color':'#2e221b',top:'jacket',bottom:'jeans',shoes:'leather-brown',stubble:55,iris:'#5b6b4a','face-jawWidth':25,'face-browHeight':-20,'face-eyeOpen':20,tired:35}),
  'Night nurse':make({body:'slim',figure:80,age:15,height:1.68,skin:'brown','ancestry-african':70,hair:'hair-ponytail','hair-color':'#1c1512',top:'tucked-tee','top-color':'#5f8f97',bottom:'wool-trousers','bottom-color':'#5f8f97',shoes:'trainers','shoes-color':'#e4e4e0',swing:60,iris:'#3a2416','face-lipFullness':20}),
  'Janitor':make({body:'heavy',figure:-85,age:65,weight:55,height:1.72,skin:'fair',hair:'hair-crop','hair-color':'#8d8780',top:'',bottom:'',dress:'overalls','dress-dirt':45,shoes:'leather-black',stubble:45,moustache:90,'beard-length':2.2,wrinkles:60,'face-noseWidth':30,'face-doubleChin':35,'face-eyeOpen':10}),
  'Student':make({body:'petite',figure:55,height:1.6,skin:'light','ancestry-asian':90,hair:'hair-bangs','hair-color':'#17141a',top:'sweater','top-color':'#39465e',bottom:'skirt','bottom-color':'#2e3238',swing:60,shoes:'leather-black',iris:'#33211a'}),
  'Executive':make({body:'average',figure:-90,age:45,skin:'tan',hair:'hair-combed','hair-color':'#3b332e',top:'suit-jacket',bottom:'suit-trousers',shoes:'leather-black',iris:'#4b3524',wrinkles:35}),
  'Grandmother':make({body:'petite',figure:90,age:100,height:1.55,skin:'porcelain',hair:'hair-pixie','hair-color':'#cfcac3',top:'sweater','top-color':'#8a7486',bottom:'skirt','bottom-color':'#4a4650',swing:40,shoes:'leather-brown',iris:'#6b8794',wrinkles:90,'face-eyeBags':45,'face-doubleChin':30,'face-cheekFullness':-35}),
  'The drowned':make({body:'slim',figure:60,age:20,height:1.7,skin:'frost',hair:'strands','strand-style':'middle','strand-length':42,'strand-density':80,'strand-clump':90,'strand-lift':12,'strand-wave':10,'hair-color':'#20262a',top:'',bottom:'',dress:'shift-dress','dress-color':'#d9ddd6','dress-damage':40,'dress-dirt':55,shoes:'',swing:75,iris:'#cfd8dc',pupil:12,'eye-white':'#c9d2cf',redness:60,tired:100,grime:35,teeth:70,'lip-tint':'#7d90a0','face-cheekFullness':-70,'face-eyeOpen':60}),
  'Survivor':make({body:'athletic',figure:-60,age:35,skin:'medium',hair:'hair-messy','hair-color':'#4a3b2c',top:'tee','top-color':'#6e6a5c','top-damage':35,'top-dirt':60,bottom:'jeans','bottom-damage':30,'bottom-dirt':50,shoes:'trainers-worn',stubble:80,beard:85,moustache:85,sideburns:80,'beard-length':1.6,grime:55,tired:45,iris:'#58714f','uneven-nose':30,'uneven-jaw':20})
});

export function randomPerson(seed){
  if(!Number.isInteger(seed)||seed<0||seed>4294967295) throw new RangeError('Use a whole seed between 0 and 4294967295.');
  let s=(seed^0x9e3779b9)>>>0;
  const r=()=>{s=(s+0x6d2b79f5)>>>0;let t=Math.imul(s^(s>>>15),s|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
  const one=list=>list[Math.floor(r()*list.length)],bell=w=>Math.round((r()+r()+r()-1.5)/1.5*w),chance=p=>r()<p;
  const v={...DEFAULTS},female=chance(.5),old=chance(.25);
  Object.assign(v,{body:one(['average','average','slim','athletic','heavy','petite']),figure:Math.round((female?60:-95)+r()*40),muscle:bell(60),weight:bell(75),age:old?Math.round(55+r()*45):Math.round(r()*40),height:Math.round((female?1.64:1.77)*100+bell(14))/100});
  const roots=one([['african',['deep','ebony','brown','brown'],['#120e0d','#1c1512','#2a1c15']],['asian',['fair','light','medium','tan'],['#120f11','#1d1716','#2b201b']],['european',['porcelain','fair','light','medium'],['#2a1e17','#4a3524','#6f4a2c','#8d6a3c','#b08d57','#7a3b1e']],['european',['light','medium','tan'],['#1b1411','#33241b','#4b3626']]]);
  v['ancestry-'+roots[0]]=Math.round(40+r()*60);v.skin=one(roots[1]);v['hair-color']=old&&chance(.75)?one(['#8d8780','#b9b4ac','#d6d1c8']):one(roots[2]);
  v.iris=roots[0]==='european'?one(['#4a7a8c','#5b6b4a','#6b8794','#4b3524','#3a2414']):one(['#2e1c10','#3a2414','#4b3524']);
  for(const k of FEATURES) v['face-'+k]=k==='eyeOpen'?Math.round(10+r()*45):k==='doubleChin'?Math.max(-20,bell(40)+Math.max(0,v.weight)*.4|0):k==='earPoint'?0:bell(FACE_GROUPS.Skull.includes(k)||k==='eyeSpacing'?45:62); // skulls vary less than noses
  for(const k of UNEVEN) v['uneven-'+k]=bell(k==='trunk'?12:26);
  for(const k of BODY_SHAPES) v[k]=bell(35);
  Object.assign(v,{pores:Math.round(30+r()*40),oil:Math.round(15+r()*45),wrinkles:Math.round(Math.max(0,v.age-30)*r()),freckles:chance(.2)?Math.round(r()*70):0,blush:chance(.4)?Math.round(r()*50):0,stubble:!female&&chance(.6)?Math.round(r()*90):0,brow:'brow-'+(1+Math.floor(r()*12)),lash:female?one(['lash-1','lash-2','lash-3']):'lash-1'});
  v.hair=female?one(['hair-pixie','hair-bob','hair-wavybob','hair-ponytail','hair-braid','hair-long','hair-bangs','hair-shaggy','hair-thick']):one(['hair-crop','hair-side','hair-quiff','hair-messy','hair-combed',...(roots[0]==='african'?['hair-afro','hair-afro']:[])]);
  const cloth=()=>one(['#7a3b3b','#39465e','#4c5d4a','#6e6a5c','#8a8f98','#2e3238','#8a6a3c','#5a3f55','#b8b2a4']);
  if(female&&chance(.35)){v.top=v.bottom='';v.dress=one(['shift-dress','halter-dress']);}
  else{v.top=female?one(['tee','tucked-tee','blouse','sweater','striped-shirt','jacket']):one(['tee','tucked-tee','striped-shirt','sweater','jacket','suit-jacket']);v.bottom=v.top==='suit-jacket'?'suit-trousers':female?one(['slim-jeans','skirt','leggings','wool-trousers','shorts']):one(['jeans','jeans','wool-trousers']);}
  v.shoes=v.top==='suit-jacket'?'leather-black':one(['trainers','trainers-worn','leather-brown','leather-black']);v.hat=chance(.08)?one(['fedora','fedora-cocked']):'';
  for(const k of ['top','bottom','dress','shoes','hat']) v[k+'-color']=cloth();
  // Some hair is grown, so no two heads are the same.
  if(chance(.4)) Object.assign(v,{hair:'strands','strand-style':one(['natural','side','middle','back']),'strand-length':female?Math.round(14+r()*32):Math.round(3+r()*12),'strand-density':Math.round(75+r()*25),'strand-sides':female?100:Math.round(35+r()*65),'strand-curl':roots[0]==='african'?Math.round(60+r()*40):chance(.3)?Math.round(r()*70):0,'strand-wave':Math.round(r()*60),'strand-lift':Math.round(20+r()*40)});
  if(!female&&chance(.4)) Object.assign(v,{moustache:Math.round(50+r()*50),beard:chance(.75)?Math.round(60+r()*40):0,sideburns:Math.round(r()*90),'beard-length':Math.round(6+r()*r()*60)/10});
  if(v.dress||v.bottom==='skirt'||['hair-ponytail','hair-braid','hair-long','hair-bangs','hair-thick'].includes(v.hair)||v.hair==='strands'&&v['strand-length']>22) v.swing=Math.round(40+r()*40);
  return toSpec(Object.assign(v,{seed}));
}
