// Gap 14 prompt workspace. Offline rule-based generation is labeled procedural;
// learned text-to-3D uses an explicitly configured worker and validated results.
import {box,revolve,transform,setMaterial} from './pg-geometry.mjs';
import {generateBuilding,random} from './pg-architecture.mjs';
import {generateTree} from './pg-foliage.mjs';
import {validateAiMesh,meshBounds,insertAiMesh,loadAiResult,renderAiMeshPreview} from './ai-mesh-result.mjs';
export {meshBounds};
const families={house:/\b(house|cottage|lodge|building)\b/i,tree:/\b(tree|oak|pine|willow)\b/i,vase:/\b(vase|pottery|urn|vessel)\b/i,lantern:/\b(lantern|lamp)\b/i};
const dimensions={house:[8,5,6],tree:[4,6,4],vase:[.35,.6,.35],lantern:[.27,.5,.27]};
const fail=(c,e)=>{if(!c)throw Error(e);};
const local='sculta-parametric';
export function parseGenerationRequest(input={}){
 const provider=input.provider??local,prompt=String(input.prompt??'').trim(),seed=input.seed??0,negativePrompt=String(input.negativePrompt??'').trim(),style=input.style??'realistic';
 fail(prompt.length>0&&prompt.length<=2000,'Enter a prompt of 1–2000 characters.');
 fail(Number.isInteger(seed)&&seed>=0&&seed<=0x7fffffff,'Invalid seed.');
 fail(['realistic','stylized','low-poly'].includes(style),'Invalid style.');
 fail(negativePrompt.length<=1000,'Negative prompt is too long.');
 fail(provider===local||typeof provider==='string'&&/^[A-Za-z0-9][\w.-]{0,63}$/.test(provider),'Invalid provider.');
 const types=Object.entries(families).filter(([,r])=>r.test(prompt)).map(([s])=>s);
 if(provider===local){
  fail(types.length>0,'Unsupported offline prompt. Supported types: house, tree, vase, lantern.');
  fail(types.length===1,'Choose one supported type per offline generation.');
  fail(!negativePrompt,'Negative prompts are not supported by the offline procedural provider.');
 }
 const family=types.length===1?types[0]:null,defaults=dimensions[family]??[1,1,1];
 const size=['width','height','depth'].map((key,k)=>{const v=input[key]??defaults[k];fail(typeof v==='number'&&Number.isFinite(v)&&v>=.001&&v<=1000,'Invalid '+key+' (0.001–1000).');return v;});
 return {provider,prompt,seed,style,negativePrompt,family,width:size[0],height:size[1],depth:size[2]};
}
const cancelled=signal=>{if(signal?.aborted)throw new DOMException('Generation cancelled','AbortError');};
const palette={red:[.47,.055,.043],blue:[.055,.22,.55],green:[.12,.35,.12],white:[.82,.79,.73],black:[.035,.035,.04],brass:[.68,.42,.12],ceramic:[.62,.54,.43]};
// Center shape variation on the documented baseline seed so prior project
// benchmarks remain reproducible.
const VASE_BELLY_REFERENCE=(()=>{const r=random(17);r();return r();})();
function tint(prompt,fallback){return Object.entries(palette).find(([key])=>new RegExp('\\b'+key+'\\b','i').test(prompt))?.[1]??fallback;}
function mergeParts(parts,name){
 const positions=[],indices=[],uvs=[],colors=[],materials=[],materialIndices=[],matMap=new Map();
 for(const p of parts){
  const offset=positions.length/3,spec=typeof p.material==='object'?p.material:{},materialName=typeof p.material==='string'?p.material:p.name??'Surface';
  const rgb=p.color??spec.color??[.62,.64,.66],roughness=spec.roughness??(/metal|brass/i.test(materialName)?.32:.78),metalness=spec.metalness??(/metal|brass/i.test(materialName)?.75:0);
  // Project editor supports at most eight material slots in an indexed mesh.
  // Architectural tones sharing an identical physical response can use a
  // white material with their exact visible colors in vertex attributes.
  const common=new Map([['foundation','Stone structure'],['stone','Stone structure'],['mortar','Stone structure'],['floor','Wood accents'],['frame','Wood accents'],['roofTrim','Roof surfaces'],['roof','Roof surfaces'],['shingle','Roof surfaces']]);
  const shared=common.get(materialName),vertexTint=shared?rgb:[1,1,1];
  const material={name:shared??materialName,color:shared?[1,1,1]:Array.from(rgb),roughness,metalness},key=JSON.stringify(material);
  if(!matMap.has(key)){matMap.set(key,materials.length);materials.push(material);}
  const m=matMap.get(key);
  for(const v of p.positions)positions.push(v);
  for(const x of p.indices)indices.push(x+offset);
  for(let k=0;k<p.positions.length/3;k++){
   uvs.push(p.uv?.[k*2]??0,p.uv?.[k*2+1]??0);
   colors.push(...[0,1,2].map(c=>(p.colors?.[k*3+c]??1)*vertexTint[c]));
  }
  for(let k=0;k<p.indices.length/3;k++)materialIndices.push(m);
 }
 // Revolved pole generators may retain vertices excluded from every
 // triangle. Compact only those unused vertices, preserving all face, UV
 // and color correspondence, before extents and normals are evaluated.
 const used=new Set(indices),ordered=[...used].sort((a,b)=>a-b),map=new Map(ordered.map((id,i)=>[id,i]));
 const compact=(src,width)=>ordered.flatMap(i=>src.slice(i*width,(i+1)*width));
 return {version:1,name,positions:compact(positions,3),indices:indices.map(i=>map.get(i)),uvs:compact(uvs,2),colors:compact(colors,3),materials,materialIndices};
}
function lantern(p,seed){
 const rand=random(seed),segments=p.style==='low-poly'?12:32,parts=[],metal=tint(p.prompt,palette.brass);
 const pick=(g,name,color)=>setMaterial(g,{material:name,color}).parts;
 const shift=(g,translation)=>transform(g,{translation});
 const metalRing=(profile)=>parts.push(...pick(revolve({profile,segments}),'Brass trim',metal));
 const r=.135;
 metalRing([[0,0],[r,0],[r,.026],[r*.83,.038],[0,.038]]);
 metalRing([[0,.39],[r*.86,.39],[r,.41],[r*.85,.43],[.04,.46],[0,.46]]);
 // A luminous solid inset is not a transparent physical flame simulation.
 const inset=tint('white',[.78,.55,.19]);parts.push(...pick(revolve({profile:[[0,.045],[r*.62,.045],[r*.62,.37],[0,.37]],segments}),'Frosted insert',inset));
 for(let k=0;k<4;k++){
  const a=Math.PI/4+k*Math.PI/2;
  parts.push(...pick(shift(box({width:.018,height:.35,depth:.018}),[Math.cos(a)*r*.8,.213,Math.sin(a)*r*.8]),'Brass trim',metal));
 }
 const profile=[[0,.452],[.025,.452],[.025,.47],[.018,.478+rand()*.006],[0,.478+rand()*.006]];
 parts.push(...pick(revolve({profile,segments}),'Brass trim',metal));
 return parts;
}
// Monotone per-interval cubic profile interpolation maintains mouth and base
// landmarks without negative radii or overshooting a thin vessel wall.
function smoothProfile(points,subdivisions){
 const out=[points[0]];
 for(let n=0;n<points.length-1;n++){
  const a=points[Math.max(0,n-1)],b=points[n],c=points[n+1],d=points[Math.min(points.length-1,n+2)];
  // Keep radial pole caps and lip edges hard.
  const steps=b[0]===0||c[0]===0||Math.abs(b[1]-c[1])<.025?1:subdivisions;
  for(let k=1;k<=steps;k++){const t=k/steps;
   const point=k===steps?[...c]:[0,1].map(axis=>{const t2=t*t,t3=t2*t,v=.5*((2*b[axis])+(-a[axis]+c[axis])*t+(2*a[axis]-5*b[axis]+4*c[axis]-d[axis])*t2+(-a[axis]+3*b[axis]-3*c[axis]+d[axis])*t3);return Math.max(Math.min(b[axis],c[axis]),Math.min(Math.max(b[axis],c[axis]),v));});
   if(Math.hypot(point[0]-out.at(-1)[0],point[1]-out.at(-1)[1])>1e-6)out.push(point);
  }
 }
 return out;
}
function fit(data,requested){
 const b=meshBounds(data),size=[requested.width,requested.height,requested.depth];
 fail(b.size.every(v=>v>1e-8),'Generated mesh has collapsed extent.');
 for(let k=0;k<data.positions.length;k++){const a=k%3;data.positions[k]=(data.positions[k]-(a===1?b.min[a]:(b.min[a]+b.max[a])/2))*size[a]/b.size[a];}
 return data;
}
export function generateParametricMesh(input,{signal}={}){
 const p=parseGenerationRequest({...input,provider:local});cancelled(signal);
 let parts;
 if(p.family==='house'){
  const material=/\bstone\b/i.test(p.prompt)?'stone':/\bwood(en)?\b/i.test(p.prompt)?'wood':/\bplaster\b/i.test(p.prompt)?'plaster':'brick';
  parts=generateBuilding({width:8,depth:6,floors:/\b(two|2)[ -]?storey\b|\btwo[ -]?story\b/i.test(p.prompt)?2:1,style:material,roof:/\bflat\b/i.test(p.prompt)?'flat':/\bhip\b/i.test(p.prompt)?'hip':'gable',detail:p.style==='realistic'?1:0},p.seed,signal).parts;
 }else if(p.family==='tree'){
  const species=/\bpine\b/i.test(p.prompt)?'pine':/\bwillow\b/i.test(p.prompt)?'willow':/\bdead\b/i.test(p.prompt)?'dead':'oak';
  parts=generateTree({species,height:5,season:/\bautumn\b/i.test(p.prompt)?'autumn':/\bwinter\b/i.test(p.prompt)?'winter':'summer',lod:p.style==='realistic'?1:2},p.seed,signal).parts;
 }else if(p.family==='vase'){
  const r=random(p.seed),radius=.18*(.92+r()*.16),belly=.95+(r()-VASE_BELLY_REFERENCE)*.08;
  // Profile doubles back down the inner wall producing a genuine open mouth.
  const outer=[[0,0],[radius*.48,0],[radius*.52,.035],[radius,.18],[radius*belly,.31],[radius*.55,.46],[radius*.48,.54],[radius*.65,.58],[radius*.65,.60],[radius*.5,.60],[radius*.5,.58],[radius*.34,.54],[radius*.41,.46],[radius*.80,.31],[radius*.85,.18],[radius*.37,.05],[0,.05]];
  parts=setMaterial(revolve({profile:smoothProfile(outer,p.style==='low-poly'?1:p.style==='stylized'?3:6),segments:p.style==='low-poly'?12:48}),{material:'Ceramic glaze',color:tint(p.prompt,palette.ceramic)}).parts;
 }else parts=lantern(p,p.seed);
 cancelled(signal);
 const data=validateAiMesh(fit(mergeParts(parts,p.family[0].toUpperCase()+p.family.slice(1)+' '+p.seed),p)),warnings=['Offline procedural generator, not learned AI inference. Only the documented object words, style and dimensions are interpreted.'];
 return {data,origin:{provider:local,model:'Sculta procedural prompt adapter',revision:'1',license:'GPL-3.0',seed:p.seed,prompt:p.prompt,settings:{style:p.style,width:p.width,height:p.height,depth:p.depth,family:p.family},createdAt:new Date().toISOString(),hardware:'local CPU'},metrics:{vertices:data.positions.length/3,triangles:data.indices.length/3},warnings};
}
// Only local procedural candidates are batched. A remote generation can incur
// GPU cost; request those individually with separate explicit consent.
export async function generateParametricVariants(input,count=3,{signal,onProgress=()=>{}}={}){
 const request=parseGenerationRequest(input);
 fail(request.provider===local,'Batch variants currently support the offline procedural provider only.');
 fail(Number.isInteger(count)&&count>=2&&count<=4,'Choose 2–4 variants.');
 const results=[];let memoryScalars=0;
 for(let i=0;i<count;i++){
  cancelled(signal);onProgress(i,count);await new Promise(r=>setTimeout(r,0));cancelled(signal);
  const result=generateParametricMesh({...request,seed:(request.seed+i)%0x80000000},{signal});
  memoryScalars+=result.data.positions.length+result.data.indices.length+(result.data.colors?.length??0)+(result.data.uvs?.length??0);
  fail(memoryScalars<=2_000_000,'Variant batch exceeds mobile preview memory budget.');
  results.push(result);
 }
 cancelled(signal);return results;
}
function verifyGenerationReply(status,jobId,request){
 fail(status?.id===jobId,'Generation reply does not match the requested job.');
 fail(status.state==='succeeded'&&status.manifest,'The generation job has not completed.');
 const origin=status.manifest.provenance;
 fail(origin?.provider===request.provider&&origin.seed===request.seed&&origin.prompt===request.prompt,'Generation provenance does not match the requested provider, seed or prompt.');
 if(request.provider==='shap-e'){
  const revision='7bd337afdea1c17842e1c3cc45c4e268356dba40',settings=origin.settings;
  fail(origin.model==='openai/shap-e'&&origin.revision===revision&&origin.license==='MIT (model card)','Unexpected learned model provenance.');
  const style={'realistic':'realistic','stylized':'stylized','low-poly':'low-poly style'}[request.style];
  const size=[request.width,request.height,request.depth];
  fail(settings?.weights===revision&&['cuda','cpu'].includes(settings.device)&&settings.steps===64&&settings.guidance===15&&
       settings.effectivePrompt===request.prompt+', '+style&&Array.isArray(settings.size)&&
       settings.size.length===3&&settings.size.every((v,i)=>v===size[i]),'Learned job settings do not match the requested generation.');
 }
}
export function createGenerationSession(host){
 let current=null,seq=0;
 async function cancel(){
  const job=current;current=null;if(!job)return;
  job.controller.abort();
  if(job.id)await host.jobs?.cancel(job.id);
 }
 async function run(input,onProgress=()=>{}){
  await cancel();
  const p=parseGenerationRequest(input),job={controller:new AbortController(),id:null,seq:++seq,project:host.project()};current=job;
  const alive=()=>current===job&&!job.controller.signal.aborted&&host.project()===job.project;
  try{
   if(p.provider===local){
    onProgress('Building procedural mesh…');
    await new Promise(r=>setTimeout(r,0));
    if(!alive())return null;
    const result=generateParametricMesh(p,{signal:job.controller.signal});if(!alive())return null;
    onProgress('Preview ready');return result;
   }
   fail(host.jobs&&typeof host.jobs.submit==='function','Connect a configured worker first.');
   fail(input.consent===true,'Approve remote processing on the configured worker.');
   fail(!p.negativePrompt||p.provider!=='shap-e','Negative prompts are unsupported by Shap-E.');
   const {provider,seed,prompt,negativePrompt,style,width,height,depth}=p;
   const idempotencyKey=globalThis.crypto?.randomUUID?.()??('generate-'+Date.now()+'-'+seq);
   const status=await host.jobs.submit({provider,operation:'text-to-3d',input:{prompt,negativePrompt,style,width,height,depth},seed,project:job.project,idempotencyKey,consent:true});
   job.id=status.id;
   if(!alive()){await host.jobs.cancel(job.id);return null;}
   const finished=await host.jobs.wait(job.id,{signal:job.controller.signal,onStatus:s=>{if(alive())onProgress(s.message??s.state);}});
   if(!alive())return null;
   verifyGenerationReply(finished,job.id,p);
   const result=await loadAiResult(host,finished);
   if(!alive())return null;
   // Shap-E applies the exact size on the decoded surface. Do not silently
   // re-fit a mismatched result and obscure the actual worker output.
   if(p.provider!=='shap-e')result.data=validateAiMesh(fit(result.data,p));
   return result;
  }catch(e){if(!alive())return null;throw e;}
  finally{if(current===job)current=null;}
 }
 async function variants(input,count,onProgress=()=>{}){
  await cancel();const job={controller:new AbortController(),id:null,project:host.project()};current=job;
  const alive=()=>current===job&&!job.controller.signal.aborted&&host.project()===job.project;
  try{
   const result=await generateParametricVariants(input,count,{signal:job.controller.signal,onProgress:(i,n)=>{if(!alive())job.controller.abort();else onProgress(i,n);}});
   return alive()?result:null;
  }catch(e){if(!alive())return null;throw e;}
  finally{if(current===job)current=null;}
 }
 return {run,variants,cancel,get busy(){return !!current;}};
}
const arg={prompt:{type:'string',minLength:1,maxLength:2000},seed:{type:'integer',minimum:0,maximum:0x7fffffff},style:{type:'string',enum:['realistic','stylized','low-poly']},width:{type:'number',minimum:.001,maximum:1000},height:{type:'number',minimum:.001,maximum:1000},depth:{type:'number',minimum:.001,maximum:1000}};
export const tools=[
 {name:'ai_generate_plan',description:'Inspect supported offline procedural prompt plan; does not generate or alter scene.',properties:arg,required:['prompt'],read:true,run:(_h,a)=>parseGenerationRequest(a)},
 {name:'ai_generate_local',description:'Generate one supported editable procedural house, tree, vase or lantern and insert as one undoable mesh (not learned inference).',properties:arg,required:['prompt'],read:false,async run(host,a,granted){const r=generateParametricMesh(a);const id=await insertAiMesh(host,r.data,r.origin,granted);return {id,...r.metrics,warnings:r.warnings};}},
 {name:'ai_generate_apply',description:'Download a completed worker job and insert its validated editable mesh. Does not upload.',properties:{job:{type:'string',minLength:1,maxLength:64}},required:['job'],read:false,async run(host,a,granted){const project=host.project(),s=await host.jobs.status(a.job);fail(s?.id===a.job,'Generation reply does not match the requested job.');const r=await loadAiResult(host,s);const id=await insertAiMesh(host,r.data,r.origin,()=>{fail(host.project()===project,'Project changed before inserting generation result.');granted();});return {id,warnings:r.warnings};}}
];
const element=(tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
export function mount(root,host){
 const title=element('p','Offline text rules produce editable procedural geometry. Connect a licensed worker for learned text-to-3D.');
 const provider=element('select'),prompt=element('textarea'),negative=element('input'),style=element('select'),seed=element('input'),consent=element('input');
 const option=(select,value,text)=>{const o=element('option',text);o.value=value;select.append(o);};
 option(provider,local,'Offline procedural (4 object families)');
 for(const s of ['realistic','stylized','low-poly'])option(style,s,s);
 prompt.placeholder='e.g. a stone house or autumn oak tree';prompt.rows=3;prompt.maxLength=2000;
 negative.placeholder='Not supported by offline / Shap-E';negative.maxLength=1000;
 seed.type='number';seed.min='0';seed.max='2147483647';seed.value='17';
 consent.type='checkbox';
 const label=(name,input)=>{const l=element('label',name+' ');input.setAttribute('aria-label',name);l.append(input);return l;};
 const dims=['Width','Height','Depth'].map(n=>{const i=element('input');i.type='number';i.min='.001';i.max='1000';i.step='.01';i.placeholder='Auto';return [n,i];});
 const status=element('output','No preview'),preview=element('canvas');preview.width=320;preview.height=240;preview.hidden=true;preview.setAttribute('aria-label','Actual generated mesh preview');
 const refresh=element('button','Refresh providers'),start=element('button','Generate preview'),variant=element('button','Generate 3 variants'),stop=element('button','Cancel'),apply=element('button','Insert editable mesh'),turn=element('button','Rotate preview');
 const candidate=element('select'),candidateLabel=element('div');candidateLabel.append(label('Choose candidate',candidate));candidateLabel.hidden=true;
 [stop,apply,turn].forEach(b=>b.disabled=true);
 const state=createGenerationSession(host);let current=null,angle=.65,runId=0,previewProject=null,reviewedWorker=null,candidates=[];
 const report=message=>{status.textContent=String(message);};
 refresh.addEventListener('click',async()=>{try{
  const list=await host.jobs.providers();reviewedWorker=host.jobs.configuration?.().url??null;consent.checked=false;while(provider.options.length>1)provider.remove(1);
  for(const p of list)if(p.operations?.includes('text-to-3d')&&p.id!==local){option(provider,p.id,p.id+(p.available?'':' (unavailable: '+p.reason+')'));provider.options[provider.options.length-1].disabled=!p.available;}
  report('Provider capabilities refreshed for '+(reviewedWorker??'the configured worker')+'. Review processing consent before generating remotely.');
 }catch(e){report(e.message);}});
 function showSelection(){
  if(state.busy)return;
  current=candidates[Number(candidate.value)]??null;
  if(current){renderAiMeshPreview(preview,current.data,{yaw:angle});preview.hidden=false;apply.disabled=false;turn.disabled=false;report('Seed '+current.origin.seed+' · '+current.data.indices.length/3+' triangles. '+current.warnings.join(' '));}
 }
 candidate.addEventListener('change',showSelection);
 async function run(batch=false){
  const generation=++runId;
  apply.disabled=true;turn.disabled=true;current=null;candidates=[];candidateLabel.hidden=true;candidate.replaceChildren();preview.hidden=true;stop.disabled=false;start.disabled=true;variant.disabled=true;
  try{
   if(provider.value!==local){const url=host.jobs.configuration?.().url;fail(reviewedWorker&&reviewedWorker===url,'Worker endpoint changed. Refresh provider capabilities and review consent again.');fail(consent.checked,'Approve processing by '+url+' before submitting this prompt.');}
   const input={provider:provider.value,prompt:prompt.value,negativePrompt:negative.value,seed:Number(seed.value),style:style.value,consent:consent.checked};
   for(const [k,i] of dims)if(i.value!=='')input[k.toLowerCase()]=Number(i.value);
   previewProject=host.project();
   const generated=batch?await state.variants(input,3,(i,n)=>{if(generation===runId)report('Building candidate '+(i+1)+' of '+n+'…');}):await state.run(input,m=>{if(generation===runId)report(m);});
   if(generation!==runId)return;
   candidates=generated?(Array.isArray(generated)?generated:[generated]):[];
   for(let i=0;i<candidates.length;i++)option(candidate,String(i),'Seed '+candidates[i].origin.seed+' · '+candidates[i].metrics.triangles+' triangles');
   candidateLabel.hidden=candidates.length<=1;showSelection();
  }catch(e){if(generation===runId)report(e.message);}
  finally{if(generation===runId){stop.disabled=true;start.disabled=false;variant.disabled=provider.value!==local;}}
 }
 provider.addEventListener('change',()=>{variant.disabled=state.busy||provider.value!==local;});
 start.addEventListener('click',()=>run());
 variant.addEventListener('click',()=>run(true));
 stop.addEventListener('click',async()=>{++runId;current=null;candidates=[];candidateLabel.hidden=true;preview.hidden=true;apply.disabled=true;turn.disabled=true;try{await state.cancel();report('Cancelled.');}catch(e){report(e.message);}finally{start.disabled=false;variant.disabled=provider.value!==local;stop.disabled=true;}});
 turn.addEventListener('click',()=>{if(current){angle+=Math.PI/4;renderAiMeshPreview(preview,current.data,{yaw:angle});}});
 apply.addEventListener('click',async()=>{if(!current)return;apply.disabled=true;candidate.disabled=true;start.disabled=true;variant.disabled=true;try{const result=current;await insertAiMesh(host,result.data,result.origin,()=>{if(host.project()!==previewProject)throw Error('Project changed; regenerate a preview.');});host.notify('Generated editable mesh inserted.');report('Inserted. Undo removes the entire generated object.');current=null;candidates=[];candidateLabel.hidden=true;}catch(e){report(e.message);apply.disabled=false;}finally{candidate.disabled=false;start.disabled=false;variant.disabled=provider.value!==local;}});
 root.append(title,label('Provider',provider),refresh,label('Prompt',prompt),label('Style',style),label('Seed',seed),...dims.map(([n,i])=>label(n,i)),label('Negative prompt',negative),label('Allow this prompt to be processed by the worker configured in Worker & automation',consent),start,variant,stop,status,candidateLabel,preview,turn,apply);
}
