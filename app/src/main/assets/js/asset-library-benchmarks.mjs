// 60 original editable benchmark recipes. No network downloads. Human base and
// bundled wardrobe use the existing CC0 assets and repository attribution.
import * as T from '../vendor/three/build/three.module.js';
import {createCharacter,rigCharacter,animateCharacter} from './character-workflow.mjs';
import {buildCharacterExport} from './character-workflow-export.mjs';
import {prepareHuman} from './human.mjs';
import {monster} from './monster.mjs';
import {createEditableTrack,createClip} from './animation-editor.mjs';
import {createMotionAsset} from './asset-library-motion.mjs';
import {generate,defaults} from './landscape-core.mjs';
import {recipe as effectRecipe} from './effects-core.mjs';
const original='Original Sculta procedural asset recipe; no external artwork.';
const humanNotice='Original Sculta character recipe; existing bundled CC0 MakeHuman geometry/wardrobe (licenses/MakeHuman-assets-CC0-1.0.txt and THIRD_PARTY_NOTICES.md).';
const mk=(category,id,name,recipe,provenance=original)=>({id:category+'-'+id,name,category,kind:category,recipe,provenance,tags:['benchmark',category,'editable']});
const people=[
 ['investigator','Field investigator',{bodyType:'athletic',heightMeters:1.78,skinTone:'tan',face:{noseWidth:.2,eyeSize:-.2},hair:{color:'#4a3931',seed:11,id:'hair-crop'},wear:[{id:'jacket',color:'#58634e'},{id:'jeans'}]}],
 ['archivist','Night archivist',{bodyType:'slim',heightMeters:1.65,skinTone:'fair',face:{eyeBags:.55,jawWidth:-.2},hair:{color:'#5b3c26',seed:12,id:'hair-bob'},wear:[{id:'sweater',color:'#805748'},{id:'jeans'}]}],
 ['warden','Groundskeeper',{bodyType:'average',heightMeters:1.88,skinTone:'deep',face:{jawWidth:.6,noseLength:.1},hair:{color:'#332c28',seed:13,id:'hair-crop'},wear:[{id:'tee',color:'#424f39'},{id:'jeans'}]}],
 ['medic','Emergency medic',{bodyType:'petite',heightMeters:1.58,skinTone:'medium',face:{cheekbones:.2,eyeSpacing:.15},hair:{color:'#68492c',seed:14,id:'hair-bob'},wear:[{id:'tee',color:'#667d80'},{id:'jeans'}]}],
 ['electrician','Maintenance electrician',{bodyType:'athletic',heightMeters:1.73,skinTone:'medium',face:{noseBridge:.3,earSize:.2},hair:{color:'#453c2d',seed:15,id:'hair-messy'},wear:[{id:'jacket',color:'#3b454b'},{id:'jeans'}]}],
 ['resident','Worried resident',{bodyType:'slim',heightMeters:1.69,skinTone:'tan',face:{mouthCorners:-.35,eyeOpen:.2},hair:{color:'#684335',seed:16,id:'hair-messy'},wear:[{id:'sweater',color:'#685b79'},{id:'jeans'}]}]
];
const creature=[
 ['crawler','Cellar crawler',{kind:'Crawler',skin:'#9d9781',legs:115,arms:130,head:85,eyes:0,claws:140}],
 ['hound','Stray hound creature',{kind:'Hound',skin:'#483d37',hair:'mane',horns:'curved',tail:'whip'}],
 ['faceless','Silent masked creature',{kind:'Faceless',skin:'#a8a096',hair:'long',arms:130,claws:140}],
 ['spider','Cave spider creature',{kind:'Spider',skin:'#443a31',legs:120,claws:160,eyes:6}]
];
const motions=[
 ['wave','Wave greeting',{preset:'wave',duration:2.1}],['walk','Investigator walk',{preset:'walk'}],['idle','Quiet breathing',{preset:'breathing-idle',duration:3.8}],
 ['look','Look around',{duration:2.6,channels:[['head',[0,1,0],[0,-.42,.45,0]],['neck',[0,1,0],[0,-.16,.16,0]],['chest',[0,1,0],[0,-.12,.1,0]]]}],
 ['reach','Reach shelf',{duration:1.8,channels:[['shoulder.L',[0,0,1],[0,.65,1,0]],['elbow.L',[1,0,0],[0,-.35,-.65,0]],['head',[1,0,0],[0,-.1,-.16,0]]]}],
 ['point','Signal direction',{duration:2.2,channels:[['shoulder.R',[0,0,1],[0,-.95,-.95,0]],['elbow.R',[0,1,0],[0,.4,.25,0]],['head',[0,1,0],[0,.32,.32,0]]]}],
 ['recoil','Startled recoil',{duration:1.3,channels:[['chest',[1,0,0],[0,-.23,-.08,0]],['neck',[1,0,0],[0,-.14,.07,0]],['shoulder.L',[0,0,1],[0,.5,.1,0]],['shoulder.R',[0,0,1],[0,-.5,-.1,0]]]}],
 ['listen','Listen closely',{duration:2.7,channels:[['head',[0,0,1],[0,.24,.17,0]],['neck',[0,1,0],[0,.2,.16,0]],['chest',[1,0,0],[0,.09,.05,0]]]}],
 ['inspect','Inspect ground',{duration:3,channels:[['chest',[1,0,0],[0,.35,.3,0]],['head',[1,0,0],[0,.42,.36,0]],['shoulder.L',[0,0,1],[0,.28,.22,0]]]}],
 ['fear','Nervous guard',{duration:3.1,channels:[['chest',[0,1,0],[0,.08,-.08,0]],['head',[0,1,0],[0,-.18,.2,0]],['elbow.R',[0,0,1],[0,.25,.2,0]],['elbow.L',[0,0,1],[0,-.3,-.22,0]]]}]
];
const props=[
 ['flashlight','Vintage flashlight','flashlight'],['door','Panelled interior door','door'],['radio','Handheld radio','radio'],['cabinet','Storage cabinet','cabinet'],['chair','Wood chair','chair'],['table','Work table','table'],['sensor','EMF sensor','sensor'],['tripod','Camera tripod','tripod'],['case','Tool case','case'],['shelf','Metal shelf','shelf']
];
const environments=[
 ['entry','House entry','door','chair'],['study','Small study','table','shelf'],['bedroom','Bedroom corner','cabinet','chair'],['kitchen','Kitchen nook','table','cabinet'],['corridor','Dim corridor','door','shelf'],['workshop','Maintenance workshop','table','case'],['attic','Attic storage','case','cabinet'],['storage','Storage bay','shelf','radio'],['porch','Covered porch','chair','door'],['utility','Utility room','sensor','table']
];
const landscapes=Array.from({length:10},(_,i)=>({name:['Ridge path','Low meadow','Hilly woodland','Stone basin','High plateau','Valley grove','Rough hillside','Sparse forest','River bank','Mountain clearing'][i],id:'land-'+(i+1),recipe:{seed:41+i*17,detail:i%3===0?24:48,trees:12+i*3,spacing:.72+i*.025,nodes:[{id:'base',op:'noise',value:2+i},{id:'hill',op:'hill',value:i===3?-2:(i+1)*.23},{id:'terrain',op:'add',input:'base',other:'hill'}],output:'terrain',brushes:i%2?[{x:.35,y:.5,radius:.2,height:.5+i*.04}]:[]}}));
const fx=[
 ['spark','Electrical spark box','sparks','radio',{burstAt:.2,trail:8}],
 ['embers','Glowing ember tray','embers','case',{spreadScale:.7}],
 ['pulse','Blue pulse emitter','burst','sensor',{count:70}],
 ['dust','Attic dust object','dust','shelf',{life:4}],
 ['fall','Dropped tool case','off','case',{collider:'box',lift:1,bounce:.12,mass:4}],
 ['door','Hinged door trial','off','door',{collider:'box',joint:'hinge',mass:9,lift:.1}],
 ['bounce','Bouncy sensor trial','off','sensor',{collider:'sphere',bounce:.86,lift:1.8}],
 ['collision','Metal radio impact','sparks','radio',{collider:'box',mass:3,lift:.55,bounce:.35}],
 ['smoke','Smoke and ember tray','embers','case',{smoke:'low',lift:0}],
 ['pendulum','Suspended flashlight','off','flashlight',{collider:'capsule',joint:'distance',mass:1.4,lift:.4}]
];
const all=[
 ...people.map(([id,name,spec])=>mk('character',id,name,{kind:'human',spec},humanNotice)),
 ...creature.map(([id,name,spec])=>mk('character',id,name,{kind:'monster',spec})),
 ...motions.map(([id,name,motion])=>mk('animation',id,name,{kind:'motion',motion},humanNotice)),
 ...props.map(([id,name,style])=>mk('prop',id,name,{kind:'prop',style})),
 ...environments.map(([id,name,a,b],i)=>mk('environment',id,name,{kind:'room',props:[a,b],width:3.6+i*.18,depth:3.2+i*.12,palette:i})),
 ...landscapes.map(({id,name,recipe})=>mk('procedural',id,name,{kind:'landscape',...recipe})),
 ...fx.map(([id,name,preset,style,settings])=>mk('effects',id,name,{kind:'effects',preset,style,settings}))
];
function freeze(x){if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;}
export const benchmarkAssets=freeze(all);
const materials={wood:0x67513a,metal:0x454b4e,steel:0x777c81,plastic:0x292b2b,glass:0x89b5ae,leather:0x4d3830,paint:0x827c65,brass:0xb39043,screen:0x537558,wall:0x958f80,floor:0x6c665a};
function mat(kind){return new T.MeshStandardMaterial({name:kind,color:materials[kind]??materials.wood,roughness:['metal','steel','brass'].includes(kind)?.4:.83,metalness:['metal','steel','brass'].includes(kind)?.6:0});}
function add(group,name,geo,kind,x=0,y=0,z=0){const o=new T.Mesh(geo,mat(kind));o.name=name;o.position.set(x,y,z);group.add(o);return o;}
function box(g,n,w,h,d,k,x,y,z){return add(g,n,new T.BoxGeometry(w,h,d,1,1,1),k,x,y,z);}
function cylinder(g,n,r1,r2,h,k,x,y,z,s=24){return add(g,n,new T.CylinderGeometry(r1,r2,h,s),k,x,y,z);}
function prop(style){
 const g=new T.Group();g.name=style;
 const B=(n,w,h,d,k,x=0,y=0,z=0)=>box(g,n,w,h,d,k,x,y,z);
 const C=(n,a,b,h,k,x=0,y=0,z=0,s=24)=>cylinder(g,n,a,b,h,k,x,y,z,s);
 switch(style){
 case 'flashlight':{
   C('Battery barrel',.045,.045,.29,'metal',0,.18,0);C('Textured grip',.052,.052,.13,'leather',0,.15,0,32);
   C('Bezel',.073,.049,.085,'steel',0,.34,0);C('Lens',.065,.065,.008,'glass',0,.388,0);
   C('Tail cap',.05,.05,.03,'brass',0,.025,0);B('Thumb switch',.032,.055,.012,'plastic',0,.24,.05);break;
 }
 case 'door':{
   B('Door frame',1.0,2.12,.1,'paint',0,1.06,0);B('Door leaf',.89,2.0,.10,'wood',0,1.02,.015);
   for(const y of [.48,1.4]){B('Panel lip',.72,.70,.018,'wood',0,y,.076);B('Raised panel',.62,.6,.025,'paint',0,y,.094);}
   B('Escutcheon',.08,.17,.013,'brass',.36,1.03,.08);C('Handle shaft',.013,.013,.08,'brass',.36,1.03,.13).rotation.x=Math.PI/2;
   B('Lever',.14,.024,.025,'brass',.31,1.03,.17);break;
 }
 case 'radio':case 'sensor':{
   B('Body',.12,.23,.055,'plastic',0,.115,0);B('Protective plate',.106,.20,.008,'metal',0,.115,.032);
   B('Screen',.082,.055,.008,'screen',0,.17,.038);
   for(let i=0;i<3;i++)for(let j=0;j<3;j++)B('Key',.019,.018,.012,'steel',(i-1)*.026,.09-j*.025,.039);
   if(style==='radio'){C('Antenna',.007,.009,.13,'plastic',-.04,.29,0);C('Tuning knob',.019,.019,.022,'steel',.04,.24,0);}
   else {for(let i=0;i<4;i++)B('LED',.015,.01,.008,i===3?'brass':'glass',(i-1.5)*.025,.205,.039);}
   break;
 }
 case 'cabinet':case 'shelf':{
   const wood=style==='cabinet',main=wood?'wood':'metal',H=1.5,W=.88,D=.43;
   for(const x of [-W/2,W/2])for(const z of [-D/2,D/2])B('Leg',.05,H,.05,main,x,H/2,z);
   for(let j=0;j<4;j++)B('Shelf board',W,.045,D,'wood',0,.15+j*.43,0);
   if(wood){for(const x of [-W*.24,W*.24]){B('Door panel',W*.47,H-.13,.035,'wood',x,H/2,D*.5);B('Handle',.018,.17,.024,'brass',x+(x<0?.13:-.13),.8,D*.57);}}
   break;
 }
 case 'chair':case 'table':{
   const chair=style==='chair',W=chair?.48:1.3,D=chair?.46:.72,H=chair?.48:.84;
   for(const x of [-W*.41,W*.41])for(const z of [-D*.39,D*.39])B('Taper leg',.055,H-.04,.055,'wood',x,(H-.04)/2,z);
   B(chair?'Seat':'Table top',W,.065,D,'wood',0,H,0);B('Metal stretcher',W*.78,.03,.03,'steel',0,H*.25,0);
   if(chair){for(const x of [-.195,.195])B('Back support',.045,.44,.045,'wood',x,.7,-.195);B('Back rail',.45,.10,.055,'wood',0,.84,-.195);B('Padded seat',.40,.035,.40,'leather',0,H+.05,0);}
   else B('Drawer',.42,.12,.34,'paint',0,.72,.22);
   break;
 }
 case 'tripod':{
   C('Centre column',.026,.026,.8,'metal',0,.8,0);
   for(let i=0;i<3;i++){const a=i*Math.PI*2/3,from=new T.Vector3(0,.86,0),to=new T.Vector3(Math.cos(a)*.48,.035,Math.sin(a)*.48),o=C('Leg',.017,.022,from.distanceTo(to),'metal');o.position.copy(from).lerp(to,.5);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),to.clone().sub(from).normalize());B('Rubber foot',.065,.035,.065,'plastic',to.x,.018,to.z);}
   B('Head',.16,.08,.13,'steel',0,1.24,0);break;
 }
 case 'case':{
   B('Case shell',.53,.28,.28,'plastic',0,.14,0);B('Lid',.55,.04,.30,'steel',0,.29,0);
   for(const x of [-.17,.17])B('Latch',.055,.07,.025,'brass',x,.28,.15);
   B('Handle rail',.20,.035,.035,'metal',0,.37,0);for(const x of [-.09,.09])B('Handle support',.034,.07,.04,'metal',x,.335,0);
   for(const x of [-.24,.24])for(const z of [-.12,.12])B('Corner guard',.07,.09,.07,'steel',x,.06,z);
   break;
 }
 default:throw Error('Unknown benchmark prop.');
 }
 return g;
}
function room(r){
 const root=new T.Group(),shell=new T.Group(),furniture=new T.Group(),details=new T.Group();root.add(shell,furniture,details);shell.name='Room shell';furniture.name='Furniture group';details.name='Details';
 const {width:w,depth:d}=r;box(shell,'Floor slab',w,.13,d,'floor',0,-.065,0);
 box(shell,'Back wall',w,2.5,.12,'wall',0,1.25,-d/2);box(shell,'Left wall',.12,2.5,d,'wall',-w/2,1.25,0);
 box(shell,'Baseboard',w,.10,.045,'wood',0,.05,-d/2+.09);box(shell,'Side baseboard',.045,.10,d,'wood',-w/2+.09,.05,0);
 for(let i=0;i<r.props.length;i++){const p=prop(r.props[i]);p.name='Placed '+r.props[i];p.position.set((i?1:-1)*w*.23,0,-d*.2);p.rotation.y=i?-.17:.1;furniture.add(p);}
 const crate=prop('case');crate.scale.setScalar(.6);crate.position.set(w*.22,0,d*.22);details.add(crate);
 box(details,'Wall picture frame',.48,.62,.035,'wood',w*.15,1.62,-d/2+.09);
 box(details,'Wall picture insert',.40,.54,.038,'paint',w*.15,1.62,-d/2+.11);
 box(details,'Mat',w*.5,.015,d*.43,'leather',0,.012,d*.1);
 return root;
}
function landscape(spec){
 const {width,heights,points,spec:s}=generate({...defaults,...spec,reference:[],credit:original});const root=new T.Group();
 const plane=new T.PlaneGeometry(12,12,width-1,width-1).rotateX(-Math.PI/2);heights.forEach((h,i)=>plane.attributes.position.setY(i,h));plane.computeVertexNormals();
 const land=new T.Mesh(plane,new T.MeshStandardMaterial({name:'Terrain',color:0x879668,roughness:1}));land.name='Landscape';land.userData.scultaLandscape=s;root.add(land);
 const vegetation=new T.Group();vegetation.name='Editable trees';for(const p of points){const tree=new T.Group();tree.name='Tree '+p.index;tree.position.set(p.x,p.y,p.z);cylinder(tree,'Trunk',.035,.06,.45,'wood',0,.22,0,8);const m=new T.Mesh(new T.ConeGeometry(.20,.65,8),new T.MeshStandardMaterial({name:'Leaves',color:0x416547,roughness:1}));m.position.y=.65;m.name='Foliage';tree.add(m);vegetation.add(tree);}root.add(vegetation);return root;
}
const q=(axis,a)=>axis.map(x=>x*Math.sin(a/2)).concat(Math.cos(a/2));
function motionCharacter(c,name,motion){
 if(motion.preset)return animateCharacter(c,{name,...motion});
 const tracks=motion.channels.map(([id,axis,angles])=>{const bone=c.rig.bones.find(b=>b.id===id);if(!bone)throw Error('Missing authored animation bone '+id);return createEditableTrack(id,angles.map((angle,i)=>({time:motion.duration*i/(angles.length-1),transform:{...bone.restTransform,quaternion:q(axis,angle)}})));});
 return {...c,clip:createClip(name,tracks)};
}
const cancelled=signal=>{if(signal?.aborted)throw new DOMException('Benchmark generation cancelled','AbortError');};
export async function materializeBenchmark(id,{signal}={}){
 const descriptor=benchmarkAssets.find(x=>x.id===id);if(!descriptor)throw Error('Unknown benchmark asset.');
 cancelled(signal);const r=structuredClone(descriptor.recipe);let root,clips=[],motion,extras={};
 if(r.kind==='human'||r.kind==='motion'){
   const spec={...(r.kind==='human'?r.spec:{bodyType:'average',heightMeters:1.75,skinTone:'medium',hair:{seed:1,color:'#4c4036'}}),name:descriptor.name,surface:0};
   // Browser loads bundled base/wear once; Node tests preload files through the same loader.
   await prepareHuman(spec);cancelled(signal);
   const c=rigCharacter(createCharacter(spec)),animated=motionCharacter(c,descriptor.name,r.motion??{preset:'breathing-idle'});
   ({root,clips}=buildCharacterExport(animated));
   motion=createMotionAsset({kind:'animation',name:descriptor.name,rig:animated.rig,tracks:animated.clip.tracks,loop:true});
   extras.characterSpec=spec;extras.rig=motion.rig;extras.rigs=[{meshObjectId:'original-character-body',bones:motion.rig.bones,tracks:animated.clip.tracks.map(t=>t.track)}];
 }else if(r.kind==='monster'){
   const made=await monster({size:100,bulk:100,detail:'mobile',...r.spec});({root,clips}=made);extras.rigs=made.animation.rigs;
 }else if(r.kind==='prop')root=prop(r.style);
 else if(r.kind==='room')root=room(r);
 else if(r.kind==='landscape')root=landscape(r);
 else if(r.kind==='effects'){
   root=prop(r.style);let target;root.traverse(o=>{if(!target&&o.isMesh)target=o;});
   // Stable authored tag survives GLB metadata; existing effects workspace uses display label, not UUID.
   target.userData.scultaAnimationId='benchmark-effects-target';
   extras.effects=effectRecipe({preset:r.preset,target:'1 · '+(target.name||'Mesh').slice(0,200),...r.settings});
   extras.effectTarget='benchmark-effects-target';
   extras.effectScope='Existing Sculta particles/physics/film recipe; no Gap 7/8 engine assumed.';
 }
 cancelled(signal);root.name=descriptor.name;root.userData.scultaBenchmark={version:1,id:descriptor.id,recipe:r,provenance:descriptor.provenance};root.updateMatrixWorld(true);
 return {descriptor,root,clips,recipe:r,extras,...(motion?{motion}:{})};
}

// On-demand library thumbnail using the actual authored asset. Snapshot native
// transforms and morph weights; no lasting mixer or parent mutation.
export async function renderBenchmarkThumbnail(root,clips=[],{size=192,signal}={}){
 if(!Number.isInteger(size)||size<64||size>512||!root?.isObject3D)throw Error('Invalid benchmark preview size.');
 cancelled(signal);
 const states=[];root.traverse(o=>states.push({o,p:o.position.clone(),q:o.quaternion.clone(),s:o.scale.clone(),m:o.morphTargetInfluences?.slice()}));
 const originalParent=root.parent,originalIndex=originalParent?.children.indexOf(root)??-1;
 let renderer,mixer,img;
 try{
   renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(size,size,false);
   renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.15;
   const scene=new T.Scene();scene.background=new T.Color(0x263745);scene.add(root);
   if(clips.length){mixer=new T.AnimationMixer(root);const clip=clips[0];mixer.clipAction(clip).play();mixer.setTime(clip.duration*.35);}
   root.updateMatrixWorld(true);
   const bounds=new T.Box3().setFromObject(root);if(bounds.isEmpty())throw Error('Benchmark preview has no geometry.');
   const center=bounds.getCenter(new T.Vector3()),radius=bounds.getSize(new T.Vector3()).length()/2;
   if(!Number.isFinite(radius)||radius<=0)throw Error('Invalid benchmark preview bounds.');
   const key=new T.DirectionalLight(0xffedd2,3);key.position.copy(center).add(new T.Vector3(2,3,5).multiplyScalar(radius));scene.add(key,new T.HemisphereLight(0xe7f6ff,0x73685d,2.5));
   const rim=new T.DirectionalLight(0xb3d7ff,1.4);rim.position.copy(center).add(new T.Vector3(-2,1,-3).multiplyScalar(radius));scene.add(rim);
   const scale=radius*1.12,camera=new T.OrthographicCamera(-scale,scale,scale,-scale,.001,radius*20+100);
   camera.position.copy(center).add(new T.Vector3(.65,.43,1.1).normalize().multiplyScalar(radius*4+1));camera.lookAt(center);
   renderer.render(scene,camera);cancelled(signal);
   const blob=await new Promise((resolve,reject)=>renderer.domElement.toBlob(x=>x?resolve(x):reject(Error('Thumbnail rendering failed.')),'image/png'));
   cancelled(signal);img=new Uint8Array(await blob.arrayBuffer());
   if(img.length>2*1024*1024)throw Error('Benchmark thumbnail exceeds size limit.');
   return img;
 }finally{
   mixer?.stopAllAction();mixer?.uncacheRoot(root);
   for(const s of states){s.o.position.copy(s.p);s.o.quaternion.copy(s.q);s.o.scale.copy(s.s);if(s.m&&s.o.morphTargetInfluences)s.o.morphTargetInfluences.splice(0,s.m.length,...s.m);}
   root.removeFromParent();if(originalParent){originalParent.add(root);const last=originalParent.children.pop();originalParent.children.splice(originalIndex,0,last);}
   root.updateMatrixWorld(true);
   renderer?.dispose();renderer?.forceContextLoss();
 }
}
