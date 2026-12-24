// Public declarative addon SDK v1. Addons are bounded inert JSON; only built-in
// operations below run. No scripts, arbitrary host methods, filesystem or network.
import {validateJsonData,assertStableId} from './gap1519-contract.mjs';
import {createMaterialSettings,updateMaterialSettings} from './material-core.mjs';
import {validateGraph,graph,node,freeId} from './surface-graph.mjs';
import {validateTerrainNode} from './gap19-terrain.mjs';
import {validateMeshGroup,previewMeshGroup} from './gap19-mesh-node.mjs';
import {reviewExternalLink} from './gap19-network.mjs';
import {validateEffectsGroup,validateEffectsContext,evaluateEffectsGroup} from './gap19-effects.mjs';
import {validateAddonMotion,validateAddonAnimationContext,planAddonMotion} from './gap19-animation.mjs';

const PACKAGE_LIMIT=256*1024, STORE_LIMIT=2*1024*1024, MAX_INSTALLED=24, MAX_STEPS=64;
const BOUND=10_000, SCALE_MIN=.0001;
const ID=/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/, VERSION=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const PERMISSIONS=Object.freeze(['scene.transform','scene.metadata','animation.edit','asset.save','project.version','material.edit','mesh.edit','nodes.material','nodes.geometry','nodes.vfx','nodes.sfx','network.open','file.export','file.import']);
const EXPORT_FORMATS=Object.freeze(['glb','binaryfbx','obj','scultaproject','png']);
const OP_PERMISSION=Object.freeze({move:'scene.transform',rename:'scene.metadata',visibility:'scene.metadata','animation-track':'animation.edit','asset-save':'asset.save','project-version-save':'project.version','mesh-group-insert':'nodes.geometry','vfx-group-apply':'nodes.vfx','sfx-group-apply':'nodes.sfx','network-open':'network.open',rotate:'scene.transform',scale:'scene.transform',material:'material.edit','mesh-cleanup':'mesh.edit','mesh-normals':'mesh.edit',export:'file.export',import:'file.import'});
const has=(o,k)=>Object.hasOwn(o,k);
const clean=(v,maxBytes=PACKAGE_LIMIT)=>validateJsonData(v,{maxBytes,maxDepth:24,maxNodes:16000});
const clone=v=>structuredClone(v);
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v!==null&&typeof v==='object'?'{' +Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const same=(a,b)=>canonical(a)===canonical(b);
function fail(message){throw Error(message);}
function record(o,required,optional=[]){
  if(!o||typeof o!=='object'||Array.isArray(o)||required.some(k=>!has(o,k))||Object.keys(o).some(k=>!required.includes(k)&&!optional.includes(k)))fail('Missing or unknown addon field.');
}
function addonId(x){assertStableId(x);if(x.length>80||!ID.test(x))fail('Invalid addon ID.');return x;}
function version(x){if(typeof x!=='string'||!VERSION.test(x))fail('Use numeric MAJOR.MINOR.PATCH version.');return x;}
function compareVersions(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];}
function label(x,max=80){if(typeof x!=='string'||!x.trim()||x!==x.trim()||x.length>max||/[\x00-\x1f\x7f]/.test(x))fail('Invalid addon label.');return x;}
function vector(x,op){if(!Array.isArray(x)||x.length!==3||x.some(n=>!Number.isFinite(n)||(op==='scale'?(Math.abs(n)<SCALE_MIN||Math.abs(n)>100):Math.abs(n)>(op==='rotate'?3600:BOUND))))fail('Invalid '+op+' vector.');return x;}
function step(s){
  if(!s||typeof s.op!=='string'||!has(OP_PERMISSION,s.op))fail('Unsupported addon operation.');
  switch(s.op){
    case 'move':case 'rotate':case 'scale':record(s,['op','values']);vector(s.values,s.op);break;
    case 'material':record(s,['op','changes']);if(!s.changes||Array.isArray(s.changes)||typeof s.changes!=='object'||!Object.keys(s.changes).length)fail('Material changes required.'); updateMaterialSettings(createMaterialSettings(),s.changes);break;
    case 'export':record(s,['op','format']);if(!EXPORT_FORMATS.includes(s.format))fail('Unsupported addon export format.');break;
    case 'rename':record(s,['op','name']);label(s.name,120);break;
    case 'network-open':record(s,['op','url']);reviewExternalLink(s.url);break;
    case 'asset-save':record(s,['op','kind']);if(!['mesh','material'].includes(s.kind))fail('Unsupported asset kind.');break;
    case 'vfx-group-apply':case 'sfx-group-apply':
    case 'mesh-group-insert':record(s,['op','node']);addonId(s.node);break;
    case 'animation-track':record(s,['op','keys']);validateAddonMotion(s.keys);break;
    case 'visibility':record(s,['op','visible']);if(typeof s.visible!=='boolean')fail('Visibility must be a boolean.');break;
    case 'project-version-save':case 'import':case 'mesh-cleanup':case 'mesh-normals':record(s,['op']);break;
  }
  return s;
}
function checkManifest(input){
  const m=clean(input);record(m,['schema','id','version','sdk','name','permissions','dependencies','operators','nodes']);
  if(m.schema!==1||m.sdk!==1)fail('Unsupported addon schema or SDK.');addonId(m.id);version(m.version);label(m.name);
  if(!m.permissions||typeof m.permissions!=='object'||Array.isArray(m.permissions)||Object.keys(m.permissions).some(k=>!PERMISSIONS.includes(k)))fail('Unsupported addon permission.');
  Object.values(m.permissions).forEach(v=>label(v,160));
  if(!m.dependencies||typeof m.dependencies!=='object'||Array.isArray(m.dependencies)||Object.keys(m.dependencies).length>8)fail('Invalid addon dependencies.');
  for(const [id,pin] of Object.entries(m.dependencies)){addonId(id);version(pin);if(id===m.id)fail('Addon cannot depend on itself.');}
  if(!Array.isArray(m.operators)||m.operators.length>16||!Array.isArray(m.nodes)||m.nodes.length>8||!(m.operators.length||m.nodes.length))fail('Use 1–16 operators or up to 8 typed node groups.');
  const ids=new Set();let totalSteps=0;
  for(const op of m.operators){
    record(op,['id','label','steps']);addonId(op.id);label(op.label);if(ids.has(op.id))fail('Duplicate contribution.');ids.add(op.id);
    if(!Array.isArray(op.steps)||!op.steps.length||op.steps.length>MAX_STEPS||(totalSteps+=op.steps.length)>256)fail('Addon operator step quota exceeded.');
    for(const s of op.steps){step(s);if(!has(m.permissions,OP_PERMISSION[s.op]))fail('Operation requires declared permission '+OP_PERMISSION[s.op]);}
    if(op.steps.some(s=>s.op==='export'||s.op==='import'||s.op.startsWith('mesh-')||s.op==='rename'||s.op==='visibility'||s.op==='animation-track'||s.op==='asset-save'||s.op==='vfx-group-apply'||s.op==='sfx-group-apply'||s.op==='network-open'||s.op==='project-version-save')&&op.steps.length!==1)fail('File, metadata, animation, asset or geometry actions must be single-step; cannot be mixed with other edits or repeated.');
  }
  for(const n of m.nodes){
    record(n,['id','label','graph']);addonId(n.id);label(n.label);if(ids.has(n.id))fail('Duplicate contribution.');ids.add(n.id);
    if(n.graph?.type==='vfx-group'||n.graph?.type==='sfx-group'){if(!has(m.permissions,'nodes.'+n.graph.type.slice(0,3)))fail('Effect node requires declared permission.');validateEffectsGroup(n.graph);}
    else if(n.graph?.type==='mesh-group'){if(!has(m.permissions,'nodes.geometry'))fail('Geometry node requires declared permission.');validateMeshGroup(n.graph);}
    else if(n.graph?.type==='terrain-group'){if(!has(m.permissions,'nodes.geometry'))fail('Geometry node requires declared permission.');validateTerrainNode(n.graph);}
    else {if(!has(m.permissions,'nodes.material'))fail('Material node requires declared permission.');if(n.graph?.type!=='group')fail('Only typed material, mesh or terrain node groups are supported.');validateGraph(graph([n.graph,node('surface',freeId([n.graph]))]));}
  }
  for(const op of m.operators)for(const s of op.steps)if(s.op==='mesh-group-insert'&&!m.nodes.some(n=>n.id===s.node&&n.graph.type==='mesh-group'))fail('Unknown typed mesh node contribution.');
  for(const op of m.operators)for(const s of op.steps)if(['vfx-group-apply','sfx-group-apply'].includes(s.op)&&!m.nodes.some(n=>n.id===s.node&&n.graph.type===s.op.slice(0,9)))fail('Unknown typed effect node contribution.');
  return m;
}
async function hash(m){
  if(!globalThis.crypto?.subtle)fail('Addon integrity checking requires the local Web Crypto API.');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(m)))),b=>b.toString(16).padStart(2,'0')).join('');
}
export function addonCapabilities(){return {schema:1,sdk:1,permissions:[...PERMISSIONS],operations:Object.keys(OP_PERMISSION),formats:[...EXPORT_FORMATS],network:false,networkHandoff:true,arbitraryCode:false,packageBytes:PACKAGE_LIMIT,registryBytes:STORE_LIMIT,maxInstalled:MAX_INSTALLED,maxSteps:MAX_STEPS};}
export async function sealAddon(input){const manifest=checkManifest(input);return {manifest,sha256:await hash(manifest)};}
async function verifyPackage(input){
  if(typeof input==='string'){if(input.length>PACKAGE_LIMIT)fail('Addon package exceeds size limit.');input=JSON.parse(input);}
  const p=clean(input);record(p,['manifest','sha256']);if(typeof p.sha256!=='string'||!(/^[0-9a-f]{64}$/).test(p.sha256))fail('Invalid addon integrity digest.');
  const manifest=checkManifest(p.manifest);if(await hash(manifest)!==p.sha256)fail('Addon integrity check failed.');return {manifest,sha256:p.sha256};
}
function checkGrant(p,choice){
  if(!choice||choice.confirmDigest!==p.sha256)fail('Explicit consent for this exact package digest required.');
  if(!Array.isArray(choice.grant)||choice.grant.length>PERMISSIONS.length||new Set(choice.grant).size!==choice.grant.length||choice.grant.some(k=>!has(p.manifest.permissions,k)))fail('Invalid permission grant.');
  // All declared permissions must be explicitly granted during installation.
  if(Object.keys(p.manifest.permissions).some(k=>!choice.grant.includes(k)))fail('Required permission not granted.');return [...choice.grant].sort();
}
function checkScene(input){
  const s=clean(input,32768);record(s,['target','root','position','rotation','scale','material'],['revision','fingerprint','rotationOrder','name','visible']);
  assertStableId(s.target);assertStableId(s.root);
  if(has(s,'name')&&(typeof s.name!=='string'||s.name.length>160))fail('Invalid selected name.');
  if(has(s,'visible')&&typeof s.visible!=='boolean')fail('Invalid selected visibility.');
  if(has(s,'revision')&&(!Number.isSafeInteger(s.revision)||s.revision<0))fail('Invalid scene revision.');
  if(has(s,'fingerprint')&&(typeof s.fingerprint!=='string'||s.fingerprint.length>2048))fail('Invalid scene fingerprint.');
  if(has(s,'rotationOrder')&&!['XYZ','XZY','YXZ','YZX','ZXY','ZYX'].includes(s.rotationOrder))fail('Unsupported Euler rotation order.');
  for(const key of ['position','rotation','scale'])if(!Array.isArray(s[key])||s[key].length!==3||s[key].some(n=>!Number.isFinite(n)||Math.abs(n)>BOUND||(key==='scale'&&Math.abs(n)<SCALE_MIN)))fail('Unsafe scene '+key+' bounds.');
  record(s.material,Object.keys(createMaterialSettings()));s.material=updateMaterialSettings(createMaterialSettings(),s.material);return s;
}
function checkFileContext(input){const s=clean(input,4096);record(s,['root','project','revision']);if(s.root!==null)assertStableId(s.root);label(s.project,120);if(!Number.isSafeInteger(s.revision)||s.revision<0)fail('Invalid project revision.');return s;}
function geometryReport(raw){const r=clean(raw,1024);record(r,['before','after']);if(!Number.isSafeInteger(r.before)||!Number.isSafeInteger(r.after)||r.before<1||r.after<1||r.before>100000||r.after>100000)fail('Invalid geometry preview report.');return r;}
function checkInsertionContext(input){
 const s=clean(input,4096);record(s,['root','target','revision']);assertStableId(s.root);if(s.target!==null)assertStableId(s.target);
 if(typeof s.revision!=='string'||s.revision.length>256)fail('Invalid mesh insertion revision.');
 return s;
}
function checkAssetContext(input){
 const s=clean(input,40960);record(s,['scene','details','revision']);s.scene=checkScene(s.scene);
 record(s.details,['name','category','credit']);label(s.details.name,64);
 for(const [k,max] of [['category',48],['credit',160]]){const value=s.details[k];if(typeof value!=='string'||value.length>max||value!==value.trim()||/[\x00-\x1f\x7f]/.test(value))fail('Invalid asset '+k+'.');}
 if(!Number.isSafeInteger(s.revision)||s.revision<0)fail('Invalid asset project revision.');return s;
}
function checkProjectVersionContext(input){
 const s=clean(input,4096);record(s,['root','project','revision','note']);
 const c=checkFileContext({root:s.root,project:s.project,revision:s.revision});
 if(c.root===null)fail('Build a project before saving a version.');
 return {...c,note:label(s.note,120)};
}
function makePlan(m,op,scene,host){
  const single=op.steps[0];if(single.op==='project-version-save'){const before=checkProjectVersionContext(scene);return {action:clone(single),before,after:null,changes:[],projectVersion:{note:before.note}};}
  if(single.op==='network-open')return {action:clone(single),before:checkFileContext(scene),after:null,changes:[],external:reviewExternalLink(single.url)};
  if(['vfx-group-apply','sfx-group-apply'].includes(single.op)){const before=validateEffectsContext(scene),kind=single.op.slice(0,3),g=m.nodes.find(n=>n.id===single.node).graph;return {action:clone(single),before,after:null,changes:['effects'],effect:{kind,changes:evaluateEffectsGroup(g,before.controls)}};}
  if(single.op==='asset-save'){const before=checkAssetContext(scene);return {action:clone(single),before,after:null,changes:[],asset:{kind:single.kind,details:clone(before.details)}};}
  if(single.op==='mesh-group-insert'){const g=clone(m.nodes.find(n=>n.id===single.node).graph);return {action:clone(single),before:checkInsertionContext(scene),after:null,changes:['geometry'],meshGroup:{graph:g,report:previewMeshGroup(g)}};}
  if(single.op==='animation-track'){const before=validateAddonAnimationContext(scene);return {before,after:null,action:clone(single),animation:planAddonMotion(before,single.keys),changes:['animation']};}
  if(single.op==='rename'||single.op==='visibility'){const before=checkScene(scene);if(typeof before.name!=='string'||typeof before.visible!=='boolean')fail('Missing selected metadata.');return {action:clone(single),before,after:null,changes:[single.op==='rename'?'name':'visible'],sceneEdit:single.op==='rename'?{name:single.name}:{visible:single.visible}};}
  if(op.steps[0].op.startsWith('mesh-')){if(typeof host?.geometryPreview!=='function')fail('Geometry preview unavailable.');const before=checkScene(scene),action=clone(op.steps[0]),geometry=geometryReport(host.geometryPreview(clone(action)));return {action,before,after:null,changes:['geometry'],geometry};}
  if(op.steps[0].op==='export'||op.steps[0].op==='import')return {action:clone(op.steps[0]),before:checkFileContext(scene),after:null,changes:[]};
  const before=checkScene(scene),after=clone(before);
  for(const s of op.steps){
    switch(s.op){
      case 'move':after.position=after.position.map((n,i)=>n+s.values[i]);break;
      case 'rotate':after.rotation=after.rotation.map((n,i)=>n+s.values[i]);break;
      case 'scale':after.scale=after.scale.map((n,i)=>n*s.values[i]);break;
      case 'material':after.material=updateMaterialSettings(after.material,s.changes);break;
      default:fail('Unsupported scene edit.');
    }
    checkScene(after); // reject unsafe intermediate states as well as final result
  }
  return {action:null,before,after,changes:['position','rotation','scale','material'].filter(k=>!same(before[k],after[k]))};
}
export function createAddonRegistry({save=()=>{}}={}){
  let entries=new Map(),epoch=0,prepared=new WeakMap(),plans=new WeakMap();const pendingTransactions=new Set();
  function asyncCommit(run,signal){
    const controller=new AbortController(),abort=()=>controller.abort();
    const finish=()=>{pendingTransactions.delete(controller);signal?.removeEventListener('abort',abort);};
    pendingTransactions.add(controller);signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)abort();
    let result;
    try{result=run(controller.signal);}
    catch(error){finish();throw error;}
    if(result&&typeof result.then==='function')return Promise.resolve(result).finally(finish);
    finish();return result;
  }
  function entry(id){const e=entries.get(id);if(!e)fail('Addon is not installed.');return e;}
  function validateDependencies(next){
    const visiting=new Set(),done=new Set();
    function visit(id){if(visiting.has(id))fail('Circular addon dependency.');if(done.has(id))return;visiting.add(id);const e=next.get(id);
      for(const [key,pin] of Object.entries(e.current.manifest.dependencies)){const dep=next.get(key);if(!dep||dep.current.manifest.version!==pin||(e.enabled&&!dep.enabled))fail('Missing, disabled or incompatible dependency: '+key);visit(key);}
      visiting.delete(id);done.add(id);
    }
    for(const id of next.keys())visit(id);
  }
  function serialized(next){return JSON.stringify({schema:1,entries:[...next.values()]});}
  function replace(next,persist=true){
    if(next.size>MAX_INSTALLED)fail('Installed addon quota exceeded.');validateDependencies(next);const bytes=serialized(next);clean(JSON.parse(bytes),STORE_LIMIT);
    if(new TextEncoder().encode(bytes).byteLength>STORE_LIMIT)fail('Addon registry storage quota exceeded.');
    if(persist)save(bytes);entries=next;epoch++;for(const controller of pendingTransactions)controller.abort();
  }
  function mutate(id,callback){const old=entry(id),next=new Map(entries);next.set(id,callback(old));replace(next);}
  function allowed(e,permission){if(!e.enabled)fail('Addon is disabled.');if(!e.grants.includes(permission))fail('Addon permission denied: '+permission);}
  function summary(e){const p=e.current,m=p.manifest;return {id:m.id,name:m.name,version:m.version,sha256:p.sha256,enabled:e.enabled,grants:[...e.grants],permissions:clone(m.permissions),dependencies:clone(m.dependencies),operators:m.operators.map(({id,label,steps})=>({id,label,permissions:[...new Set(steps.map(s=>OP_PERMISSION[s.op]))],...(['mesh-group-insert','vfx-group-apply','sfx-group-apply'].includes(steps[0].op)?{meshNodeId:steps[0].node}:{})})),nodes:m.nodes.map(({id,label,graph})=>({id,label,domain:graph.type==='terrain-group'?'geometry':graph.type==='mesh-group'?'mesh':graph.type==='vfx-group'?'vfx':graph.type==='sfx-group'?'sfx':'material'})),canRollback:!!e.previous};}
  return Object.freeze({
    async prepare(input){const started=epoch,p=await verifyPackage(input);if(started!==epoch)fail('Registry changed during package review.');const token=clone(p);prepared.set(token,{package:p,epoch:started});return token;},
    install(token,choice){const record=prepared.get(token),p=record?.package;if(!p||record.epoch!==epoch||!same(clean(token),p))fail('Review a valid prepared package first.');const grants=checkGrant(p,choice),id=p.manifest.id,prior=entries.get(id);
      if(prior&&compareVersions(p.manifest.version,prior.current.manifest.version)<=0)fail('Upgrade must use a newer version. Use rollback to restore prior version.');
      const next=new Map(entries);next.set(id,{current:p,previous:prior?.current??null,grants,enabled:true});replace(next);prepared.delete(token);return summary(entry(id));},
    list(){return [...entries.values()].map(summary);},
    exportRegistry(){return serialized(entries);},
    async restore(raw){const start=epoch;if(typeof raw!=='string'||raw.length>STORE_LIMIT)fail('Invalid addon registry size.');const obj=clean(JSON.parse(raw),STORE_LIMIT);record(obj,['schema','entries']);if(obj.schema!==1||!Array.isArray(obj.entries)||obj.entries.length>MAX_INSTALLED)fail('Invalid addon registry.');const next=new Map();
      for(const e of obj.entries){record(e,['current','previous','grants','enabled']);const current=await verifyPackage(e.current),previous=e.previous===null?null:await verifyPackage(e.previous),id=current.manifest.id;
        if(next.has(id)||typeof e.enabled!=='boolean'||!Array.isArray(e.grants)||new Set(e.grants).size!==e.grants.length||e.grants.some(k=>!has(current.manifest.permissions,k))||previous&&(previous.manifest.id!==id||previous.sha256===current.sha256))fail('Invalid saved addon entry.');next.set(id,{current,previous,grants:e.grants,enabled:e.enabled});}
      if(start!==epoch)fail('Registry changed during restore.');replace(next,false);},
    setEnabled(id,enabled){if(typeof enabled!=='boolean')fail('Invalid addon status.');mutate(id,e=>({...e,enabled}));},
    revoke(id,permission){mutate(id,e=>{if(!has(e.current.manifest.permissions,permission))fail('Unknown addon permission.');return {...e,grants:e.grants.filter(p=>p!==permission)};});},
    grant(id,choice){mutate(id,e=>({...e,grants:checkGrant(e.current,choice)}));},
    uninstall(id){entry(id);const next=new Map(entries);next.delete(id);replace(next);},
    rollbackCandidate(id){const {previous}=entry(id);if(!previous)fail('No previous addon version.');return clone(previous);},
    rollback(id,choice){mutate(id,e=>{if(!e.previous)fail('No previous addon version.');return {current:e.previous,previous:e.current,enabled:true,grants:checkGrant(e.previous,choice)};});},
    preview(id,operator,scene,host){const e=entry(id),op=e.current.manifest.operators.find(x=>x.id===operator);if(!op)fail('Unknown addon operator.');for(const s of op.steps)allowed(e,OP_PERMISSION[s.op]);const started=epoch,plan=makePlan(e.current.manifest,op,scene,host);if(started!==epoch)fail('Stale addon preview.');const token=clone(plan);plans.set(token,{plan,epoch:started,id,operator});return token;},
    commit(token,host,signal){const stored=plans.get(token);plans.delete(token);if(!stored||!same(stored.plan,clean(token,65536)))fail('Create an unchanged preview plan before running.');if(signal?.aborted)fail('Addon execution cancelled.');if(stored.epoch!==epoch)fail('Stale addon preview.');
      const {plan,id,operator}=stored,e=entry(id),op=e.current.manifest.operators.find(x=>x.id===operator);for(const s of op.steps)allowed(e,OP_PERMISSION[s.op]);
      const recheck=()=>{if(signal?.aborted)fail('Addon execution cancelled.');if(stored.epoch!==epoch)fail('Stale addon preview.');};
      if(plan.external){
        if(typeof host?.fileContext!=='function'||typeof host?.networkConfirmation!=='function'||typeof host?.networkOpen!=='function'||!same(checkFileContext(host.fileContext()),plan.before))fail('Project context changed since link preview.');
        if(host.networkConfirmation()!==plan.external.origin)fail('Type the exact reviewed HTTPS origin to confirm opening.');
        recheck();if(!same(checkFileContext(host.fileContext()),plan.before))fail('Project context changed since link confirmation.');recheck();
        return host.networkOpen(plan.external.url);
      }
      if(plan.projectVersion){
        if(typeof host?.projectVersionContext!=='function'||typeof host?.projectVersionSave!=='function')fail('Project version storage unavailable.');
        const guard=()=>{recheck();if(!same(checkProjectVersionContext(host.projectVersionContext()),plan.before))fail('Project version context changed since preview.');recheck();};
        guard();return asyncCommit((localSignal)=>host.projectVersionSave(clone(plan.before),guard,localSignal),signal);
      }
      if(plan.asset){
        if(typeof host?.assetSnapshot!=='function'||typeof host?.assetSave!=='function')fail('Asset library unavailable.');
        const guard=()=>{recheck();if(!same(checkAssetContext(host.assetSnapshot()),plan.before))fail('Asset context changed since preview.');recheck();};
        guard();
        return asyncCommit(localSignal=>host.assetSave(clone(plan.action),clone(plan.before),guard,localSignal),signal);
      }
      if(plan.effect){if(typeof host?.effectsSnapshot!=='function'||!same(validateEffectsContext(host.effectsSnapshot()),plan.before)||typeof host?.effectsApply!=='function')fail('Effect context changed since preview.');recheck();return host.effectsApply(plan.effect.kind,clone(plan.effect.changes),clone(plan.before));}
      if(plan.meshGroup){if(typeof host?.insertionSnapshot!=='function'||!same(checkInsertionContext(host.insertionSnapshot()),plan.before)||typeof host?.insertionApply!=='function')fail('Scene or selection changed since mesh preview.');recheck();return host.insertionApply(clone(plan.meshGroup.graph),clone(plan.before));}
      if(plan.animation){if(typeof host?.animationSnapshot!=='function'||!same(validateAddonAnimationContext(host.animationSnapshot()),plan.before)||typeof host?.animationApply!=='function')fail('Animation context changed since preview.');recheck();return host.animationApply(clone(plan.animation),clone(plan.before));}
      if(plan.sceneEdit){if(typeof host?.snapshot!=='function'||!same(checkScene(host.snapshot()),plan.before)||typeof host?.sceneEdit!=='function')fail('Scene metadata changed since preview.');recheck();return host.sceneEdit(clone(plan.action));}
      if(plan.geometry){if(typeof host?.snapshot!=='function'||!same(checkScene(host.snapshot()),plan.before)||typeof host?.geometryPreview!=='function'||!same(geometryReport(host.geometryPreview(clone(plan.action))),plan.geometry)||typeof host?.geometryApply!=='function')fail('Geometry or mesh changed since preview.');recheck();return host.geometryApply(clone(plan.action));}
      if(plan.action){if(!host||typeof host.fileAction!=='function'||typeof host.fileContext!=='function')fail('File action unavailable.');if(!same(checkFileContext(host.fileContext()),plan.before))fail('Project changed since preview.');recheck();return host.fileAction(clone(plan.action));}
      if(!host||typeof host.snapshot!=='function'||typeof host.apply!=='function'||!same(checkScene(host.snapshot()),plan.before))fail('Scene changed since preview.');recheck();
      // The only edit entry point is an atomic trusted host transaction. Addon data
      // cannot call host methods, pass callbacks, or mutate live geometry directly.
      return host.apply(clone(plan.after),clone(plan.before),[...plan.changes]);},
    cancel(token){plans.delete(token);},
    materialNode(id,nodeId){const e=entry(id);allowed(e,'nodes.material');const n=e.current.manifest.nodes.find(n=>n.id===nodeId&&n.graph.type==='group');if(!n)fail('Unknown material node.');return clone(n.graph);},
    meshNode(id,nodeId){const e=entry(id);allowed(e,'nodes.geometry');const n=e.current.manifest.nodes.find(n=>n.id===nodeId&&n.graph.type==='mesh-group');if(!n)fail('Unknown typed mesh node.');return clone(n.graph);},
    terrainNode(id,nodeId){const e=entry(id);allowed(e,'nodes.geometry');const n=e.current.manifest.nodes.find(n=>n.id===nodeId&&n.graph.type==='terrain-group');if(!n)fail('Unknown terrain node.');return clone(n.graph);}
  });
}
export function createMacroRecorder(){
  let steps=null;
  return Object.freeze({start(){steps=[];},get active(){return steps!==null;},get length(){return steps?.length??0;},record(input){if(!steps)fail('Start recording first.');if(steps.length>=MAX_STEPS)fail('64-step macro quota reached.');const s=step(clean(input));if(s.op==='import'||s.op==='export'||s.op.startsWith('mesh-')||s.op==='rename'||s.op==='visibility'||s.op==='animation-track'||s.op==='asset-save'||s.op==='vfx-group-apply'||s.op==='sfx-group-apply'||s.op==='network-open'||s.op==='project-version-save')fail('File, metadata, animation, asset and geometry operations cannot be recorded in grouped edit macros.');steps.push(s);},cancel(){steps=null;},stop(id,name){if(!steps?.length)fail('Record at least one edit.');const m={schema:1,sdk:1,id,version:'1.0.0',name,permissions:Object.fromEntries(steps.map(s=>[OP_PERMISSION[s.op],'Apply an explicitly recorded edit'])),dependencies:{},operators:[{id:'play',label:name,steps}],nodes:[]};const out=checkManifest(m);steps=null;return out;}});
}
