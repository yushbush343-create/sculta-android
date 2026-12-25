import {reveal} from './reveal.mjs';
// Gap 14: the existing sculpted human and creature generators are the local,
// editable provider. This is a constrained recipe builder, not neural inference.
import {CONTROLS,DEFAULTS,toSpec,fromSpec} from './person-controls.mjs';
import {PEOPLE,randomPerson} from './people.mjs';
import {prepareHuman} from './human.mjs';
import {monster,monsterKinds,monsterOptions,monsterPresets} from './monster.mjs';
import {createCharacter,rigCharacter,animateCharacter} from './character-workflow.mjs';
import {buildCharacterExport} from './character-workflow-export.mjs';
import {humanTextures} from './human-skin.mjs';
import {recipe} from './character-recipe.mjs';
import {autoRigCreature,CREATURE_TEMPLATES} from './creature-autorig.mjs';
import {fitCreatureLandmarks,verifyLandmarkFit} from './ai-character-fit.mjs';
import {refineCreatureWeights} from './ai-creature-weights.mjs';
import {HUMANOID,startRigSession,validateSkeleton,bindSkeleton,rigPositions} from './autorig.mjs';
import * as T from '../vendor/three/build/three.module.js';

const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const controlMap=new Map(CONTROLS.map(c=>[c.id,c]));
function objectArg(value,label){
  if(value==null||value==='')return {};
  need(typeof value==='string'&&value.length<=65536,label+' must be a bounded JSON object.');
  const x=JSON.parse(value);need(plain(x),label+' must be a JSON object.');return x;
}
export function characterRecipe({type='human',preset,seed=1,controls,motion='walk'}={}){
  const input=objectArg(controls,'Controls');
  need(Number.isInteger(seed)&&seed>=0&&seed<=2147483647,'Seed must be a whole number from 0 to 2147483647.');
  if(type==='human'){
    let values={...DEFAULTS};
    if(preset==='random')values=fromSpec(randomPerson(seed));
    else if(preset&&preset!=='default'){need(Object.hasOwn(PEOPLE,preset),'Unknown human preset.');values=fromSpec(PEOPLE[preset]);}
    for(const [key,value] of Object.entries(input)){
      const c=controlMap.get(key);need(c,'Unknown human control: '+key);
      if(c.type==='select')need(typeof value==='string'&&c.options.some(([id])=>String(id)===value),'Invalid '+key+' choice.');
      else if(c.type==='color')need(typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value),'Invalid '+key+' color.');
      else need(typeof value==='number'&&Number.isFinite(value)&&value>=c.min&&value<=c.max,'Invalid '+key+' range.');
      values[key]=value;
    }
    values.seed=seed;
    if(values.dress&&(values.top||values.bottom)){
      if(Object.hasOwn(input,'dress')&&input.dress){values.top=values.bottom='';}
      else if(input.top||input.bottom)values.dress='';
      else throw Error('Choose either dress or top and bottom.');
    }
    need(['walk','wave','breathing-idle'].includes(motion),'Unknown human sample motion.');
    const spec=toSpec(values);return {type,spec,motion,seed,preset:preset??'default'};
  }
  need(type==='creature','Choose human or creature.');
  const kind=preset??'Hound';
  need(Object.hasOwn(monsterKinds,kind)||Object.hasOwn(monsterPresets,kind),'Unknown creature preset.');
  const spec={kind,size:100,bulk:100,detail:'game',...(Object.hasOwn(monsterPresets,kind)?monsterPresets[kind]:{}),seed:seed%9999+1};
  for(const [key,value] of Object.entries(input)){
    if(key==='skin'){need(typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value),'Invalid skin color.');}
    else if(key==='detail'){need(['mobile','game','high'].includes(value),'Invalid detail.');}
    else if(key==='size'||key==='bulk'){const [min,max]=key==='size'?[50,200]:[75,130];need(Number.isInteger(value)&&value>=min&&value<=max,'Invalid '+key);}
    else {const rule=Object.hasOwn(monsterOptions,key)?monsterOptions[key]:null;need(rule,'Unknown creature control: '+key);need(rule.values?rule.values.includes(value):Number.isInteger(value)&&value>=rule.min&&value<=rule.max,'Invalid '+key);}
    spec[key]=value;
  }
  return {type,spec,seed,preset:kind};
}
const detachResources=root=>{
  const geometry=new Set(),materials=new Set(),textures=new Set();
  root.traverse(o=>{if(o.geometry)geometry.add(o.geometry);for(const m of [].concat(o.material??[])){materials.add(m);for(const v of Object.values(m))if(v?.isTexture)textures.add(v);} });
  geometry.forEach(x=>x.dispose());materials.forEach(x=>x.dispose());textures.forEach(x=>x.dispose());
};
const origin=draft=>({provider:'sculta-local',model:draft.type==='human'?'Sculta parametric human (MakeHuman/MPFB2 assets)':'Sculta procedural creature',revision:'gap14-character-v1',license:'GPL-3.0 / CC0 assets',seed:draft.seed,settings:{preset:draft.preset,recipe:draft.spec,motion:draft.motion??null},createdAt:new Date().toISOString(),hardware:'editor CPU'});
export async function buildAiCharacter(draft,{prepare=prepareHuman,textures=humanTextures}={}){
  let result;
  if(draft.type==='human'){
    await prepare(draft.spec);
    const c=animateCharacter(rigCharacter(createCharacter(draft.spec)),{preset:draft.motion});
    result=buildCharacterExport(c,await textures(c.spec,c.meshes));
    result.root.getObjectByName('Body').userData.scultaRecipe=recipe(draft.spec,draft.motion);
  }else result=await monster(draft.spec);
  result.root.userData.scultaProvenance=origin(draft);
  result.root.getObjectByName('Body').userData.scultaProvenance=origin(draft);
  return result;
}
function projectStamp(host){
 const v=host.view();return {v,root:v?.modelRoot,selected:v?.selectedObject,project:host.project?.(),history:v?.editHistory?.at(-1),sculpt:v?.sculptUndoHistory?.at(-1),changed:v?.hasEdits};
}
function stable(host,before){const next=projectStamp(host);return Object.keys(before).every(k=>before[k]===next[k]);}
async function createScene(host,args,granted){
  need(args.replace===true,'Explicitly approve replacement of the current scene.');
  need(!host.busy?.(),'Wait until the active operation finishes.');
  need(typeof host.createCharacterScene==='function','Character scene import is unavailable.');
  const before=projectStamp(host),draft=characterRecipe(args),made=await buildAiCharacter(draft);
  try{
    need(stable(host,before)&&!host.busy?.(),'Scene or selection changed during generation; retry.');
    const meshList=[];made.root.traverse(o=>{if(o.isMesh)meshList.push(o);});
    const report={name:made.root.name,meshes:meshList.length,triangles:meshList.reduce((s,m)=>s+(m.geometry.index?.count??m.geometry.attributes.position.count)/3,0),bones:made.root.getObjectByName('Body')?.skeleton?.bones?.length??0,clips:made.clips.map(c=>c.name),recipe:draft,provider:'local procedural (not neural inference)'};
    await granted();
    need(stable(host,before)&&!host.busy?.(),'Scene changed before approval completed; retry.');
    need(await host.createCharacterScene(made.root,made.animation,made.clips)===true,'Character scene was not inserted.');
    return report;
  }finally{detachResources(made.root);}
}
function target(host){
 const v=host.view();
 need(v?.modelRoot&&!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.sculptStroke&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying&&!v.renderingFilm,'Select a mesh in Object mode and close active tools.');
 const mesh=v.riggableMesh();
 need(mesh.geometry.attributes.position.count<=150000,'Rig proposal exceeds 150,000 vertices.');
 return {v,mesh};
}
export function proposeRig(mesh,{type='human',pose='t',template='auto',landmarks,refineJoint,refineAxis='y'}={}){
 const positions=rigPositions(mesh.geometry.getAttribute('position'));
 if(type==='human'){
   need(!refineJoint,'Creature weight refinement requires a creature template.');
   const session=startRigSession(positions,pose),manual=objectArg(landmarks,'Landmarks');
   for(const [id,point] of Object.entries(manual)){
     need(HUMANOID.some(([k])=>k===id)&&Array.isArray(point)&&point.length===3&&point.every(Number.isFinite),'Invalid humanoid landmark '+id);
     session.joints[id]=point;
   }
   const issues=validateSkeleton(session.joints,positions);
   return {type,session,public:{joints:session.joints,issues,fit:session.fit??'silhouette',lowerFit:session.lowerFit??'silhouette',warning:'Review proposed joints on unsupported poses before binding.'}};
 }
 need(type==='creature'&&(template==='auto'||CREATURE_TEMPLATES.includes(template)),'Choose a supported creature template.');
 const indices=mesh.geometry.index?.array??Uint32Array.from({length:positions.length/3},(_,i)=>i);
 const data={positions,indices},base=autoRigCreature(data,{template});
 need(base.ok,base.issues?.[0]?.message??'Creature rig proposal failed.');
 // Automatic classification is not equivalent to fitting geometry. Report the
 // actual contact measurements and preserve an explicit fallback.
 const fit=fitCreatureLandmarks(data,base.value.template,base.value.extension.landmarks),manual=objectArg(landmarks,'Landmarks');
 const hasManual=Object.keys(manual).length>0;
 const joints=verifyLandmarkFit(data,fit.joints,manual);
 const result=fit.accepted||hasManual?autoRigCreature(data,{template:base.value.template,manualLandmarks:joints}):base;
 need(result.ok,result.issues?.[0]?.message??'Creature rig proposal failed.');
 const {rig,binding,extension,verification}=result.value;
 const axes={x:[1,0,0],y:[0,1,0],z:[0,0,1]};
 need(!refineJoint||Object.hasOwn(axes,refineAxis),'Invalid creature refinement axis.');
 const refined=refineJoint?refineCreatureWeights(data,rig,binding,{joint:refineJoint,axis:axes[refineAxis]}):null;
 return {type,rig,binding:refined?.binding??binding,public:{weightRefinement:refined?.report,joints:extension.landmarks,template:result.value.template,confidence:fit.accepted?.8:Math.min(base.value.confidence,.4),verification,usedManualFallback:!fit.accepted||hasManual,fit:{accepted:fit.accepted,...fit.metrics,reason:fit.reason},warnings:[...base.issues,...(hasManual?[{message:'Manual landmarks applied. Review the skeleton before binding.'}]:[])]}};
}
function uniqueName(root,name){let stem=name,i=2;while(root.getObjectByName(name))name=stem+' '+i++;return name;}
async function bindCopy(host,args,granted){
  need(args.reviewed===true,'Review and explicitly approve the proposed skeleton before binding.');
  const {v,mesh}=target(host),before=projectStamp(host),g=mesh.geometry,positions=rigPositions(g.attributes.position),draft=proposeRig(mesh,args);
  let rig=draft.rig,binding=draft.binding;
  if(draft.type==='human'){
    const out=bindSkeleton(draft.session);rig=out.rig;
    binding={indices:Uint16Array.from(out.influences.flatMap(i=>i.boneIndices)),weights:Float32Array.from(out.influences.flatMap(i=>i.weights))};
  }
  const copy=new T.SkinnedMesh(mesh.geometry.clone(),mesh.material);
  copy.name=uniqueName(v.modelRoot,(mesh.name||'Mesh')+' rigged');
  const slots=binding.influencesPerVertex??4;need(slots===4,'Rig needs four skin influences per vertex.');
  const indices=binding.boneIds?Uint16Array.from(binding.indices,i=>rig.boneIndexById.get(binding.boneIds[i])):binding.indices;
  copy.geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(indices,4));
  copy.geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(binding.weights,4));
  // Native insert history treats the mesh + rig as one undoable item.
  try{
    v.placeRetopoCopy(mesh,copy);
    await granted();
    need(stable(host,before)&&!host.busy?.()&&mesh.geometry===g&&positions.length===g.attributes.position.count*3&&rigPositions(g.attributes.position).every((x,i)=>x===positions[i]),'Mesh selection or geometry changed before binding.');
    v.animationObjectId(copy,true);
    v.insertLibraryMesh(copy,skinned=>v.buildRigForMesh(skinned,rig));
    host.checkpoint?.();
    return {...draft.public,name:copy.name,id:copy.uuid,bones:rig.bones.length,vertices:copy.geometry.attributes.position.count};
  }catch(error){if(!copy.parent)copy.geometry.dispose();throw error;}
}
const string={type:'string'},json={type:'string',maxLength:65536},bool={type:'boolean'};
const characterProperties={type:{type:'string',enum:['human','creature']},preset:string,seed:{type:'integer',minimum:0,maximum:2147483647},controls:json,motion:{type:'string',enum:['wave','walk','breathing-idle']}};
const rigProperties={type:{type:'string',enum:['human','creature']},pose:{type:'string',enum:['t','a']},template:string,landmarks:json};
export const tools=[
 {name:'ai_character_presets',description:'Read supported local parametric human/creature creation presets and editable controls; not model inference.',read:true,run:()=>({human:['default','random',...Object.keys(PEOPLE)],creature:[...Object.keys(monsterKinds),...Object.keys(monsterPresets)],humanControls:CONTROLS.map(({id,label,type,min,max,options})=>({id,label,type,min,max,options})),creatureControls:monsterOptions})},
 {name:'ai_character_recipe',description:'Validate and preview a deterministic local character recipe before replacing a scene.',read:true,properties:characterProperties,run:(_host,args)=>characterRecipe(args)},
 {name:'ai_create_character',description:'Generate an editable rigged local parametric character with mesh, hair/clothes, materials and clips. Replaces the current scene; requires replace=true and write approval.',properties:{...characterProperties,replace:bool},required:['type','replace'],run:createScene},
 {name:'ai_propose_rig',description:'Inspect an automatic humanoid or creature skeleton on selected mesh. Return landmarks and warnings without editing.',read:true,properties:rigProperties,run:(host,args)=>proposeRig(target(host).mesh,args).public},
 {name:'ai_bind_rig_copy',description:'Create a skinned copy beside selected mesh from reviewed landmarks. Original mesh retained; native history supports undo.',properties:{...rigProperties,reviewed:bool},required:['reviewed'],run:bindCopy}
];
function field(root,label,tag='input',options={}){
 const l=document.createElement('label'),f=document.createElement(tag);l.append(document.createTextNode(label+' '),f);Object.assign(f,options);root.append(l);return f;
}
function pick(root,label,items){const f=field(root,label,'select');for(const x of items){const o=document.createElement('option');o.value=o.textContent=x;f.append(o);}return f;}
function action(root,title,fn,status){
 const b=document.createElement('button');b.type='button';b.textContent=title;root.append(b);b.onclick=async()=>{b.disabled=true;try{status.textContent=JSON.stringify(await fn(),null,2);}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};return b;
}
export function mount(root,host){
 const type=pick(root,'Character',['human','creature']),preset=pick(root,'Preset',['default','random',...Object.keys(PEOPLE)]),seed=field(root,'Seed','input',{type:'number',min:'0',max:'2147483647',value:'1'}),
 motion=pick(root,'Motion',['walk','wave','breathing-idle']),controls=field(root,'Editable control values (JSON)','textarea',{value:'{}',rows:4});
 type.onchange=()=>{preset.replaceChildren();for(const name of type.value==='human'?['default','random',...Object.keys(PEOPLE)]:[...Object.keys(monsterKinds),...Object.keys(monsterPresets)]){const o=document.createElement('option');o.textContent=o.value=name;preset.append(o);}};
 const status=document.createElement('pre');status.style.whiteSpace='pre-wrap';
 const args=()=>({type:type.value,preset:preset.value,seed:seed.valueAsNumber,motion:motion.value,controls:controls.value});
 action(root,'Preview recipe',()=>characterRecipe(args()),status);
 action(root,'Edit appearance of selected human',()=>{
  const v=host.view(),saved=v?.selectedObject?.userData?.scultaRecipe;
  need(saved?.version===1&&saved.spec?.base==='human'&&saved.spec?.hair,'Select a generated human Body to edit its saved appearance.');
  need(!host.busy?.(),'Wait for the active operation.');
  const panel=document.getElementById('original-character'),recall=document.getElementById('original-recall');
  need(panel&&recall,'Original character editor is unavailable.');
  // Route to the existing editable facial, eye, mouth, groom and wardrobe
  // controls. Recall changes only the generator draft, never the live mesh.
  const workspace=document.getElementById('workspace');
  if(workspace&&workspace.value!=='all'){workspace.value='all';workspace.dispatchEvent(new Event('change'));}
  for(let p=panel;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;
  recall.click();
  const message=document.getElementById('original-recipe-status')?.textContent??'';
  need(message.startsWith('Settings restored.'),message||'Could not recall this appearance recipe.');
  reveal(panel);panel.scrollIntoView({block:'start'});
  recall.focus({preventScroll:true});
  return {recalled:true,message:'Appearance settings loaded in Person generator. Changing controls does not alter the existing scene; Create rigged character requires replacement confirmation.'};
 },status);
 action(root,'Create rigged character',()=>{if(!window.confirm('Replace the current scene with the generated character? Save a project first to keep it.'))throw Error('Cancelled; scene unchanged.');return createScene(host,{...args(),replace:true},()=>{});},status);
 const rigType=pick(root,'Skeleton type',['human','creature']),pose=pick(root,'Humanoid rest pose',['t','a']),template=pick(root,'Creature template',['auto',...CREATURE_TEMPLATES]),landmarks=field(root,'Joint overrides (JSON)','textarea',{value:'{}',rows:4});
 const refineJoint=field(root,'Optional creature weight refinement joint','input',{value:'',maxLength:128}),refineAxis=pick(root,'Creature refinement local axis',['x','y','z']);refineAxis.value='y';
 let proposal=null;
 const rigArgs=()=>({type:rigType.value,pose:pose.value,template:template.value,landmarks:landmarks.value,refineJoint:refineJoint.value.trim(),refineAxis:refineAxis.value});
 action(root,'Propose joints on selected mesh',()=>{const {mesh}=target(host);const result=proposeRig(mesh,rigArgs()).public;landmarks.value=JSON.stringify(result.joints);proposal={mesh,refinement:JSON.stringify([rigArgs(),result.weightRefinement??null])};return result;},status);
 action(root,'Bind approved rig copy',()=>{if(proposal?.mesh!==target(host).mesh)throw Error('Preview joints on this mesh first.');if(refineJoint.value.trim()){const now=proposeRig(proposal.mesh,rigArgs()).public;need(proposal.refinement===JSON.stringify([rigArgs(),now.weightRefinement??null]),'Weight refinement or landmarks changed; preview again.');}if(!window.confirm('Bind a new skinned copy with the proposed joints?'))throw Error('Cancelled.');return bindCopy(host,{...rigArgs(),reviewed:true},()=>{});},status);
 root.append(status);
}
