import {addonCapabilities,sealAddon,createAddonRegistry,createMacroRecorder} from './gap19-sdk.mjs';
import {addonExamples} from './gap19-examples.mjs';
import {snapshotAddonScene,applyAddonScene,previewAddonGeometry,applyAddonGeometry,applyAddonMetadata,snapshotAddonAnimation,applyAddonAnimation,snapshotAddonInsertion,applyAddonInsertion} from './gap19-host.mjs';
import {storeEntry} from './surface-library.mjs';
import {bytesToBase64} from './core.mjs';
import {reviewExternalLink} from './gap19-network.mjs';
import {snapshotAddonEffects,applyAddonEffects} from './effects.mjs';
import {assetLibraryDetails,saveSelectedAsset} from './library.mjs';
import {insertAddonTerrainNode} from './landscape.mjs';

const KEY='sculta.addons.v1';
// A cryptographic review may await Web Crypto across native app suspension.
// Invalidate outstanding work before displaying a consent dialog later.
export function createAddonReviewGate(){
 let active=0;
 return Object.freeze({begin:()=>++active,invalidate:()=>{active++;},current:ticket=>ticket===active});
}
const E=(tag,text,id)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(id)e.id=id;return e;};
const btn=(id,text)=>{const b=E('button',text,id);b.type='button';return b;};
const row=(...children)=>{const d=E('div');d.className='gap19-row';d.append(...children);return d;};
const label=(text,input)=>{const l=E('label',text);l.append(input);return l;};
const option=(text,value)=>new Option(text,value);
const empty=(select,text)=>select.replaceChildren(option(text,''));

function downloadPackage(name,p){
  const bytes=new TextEncoder().encode(JSON.stringify(p,null,2));
  if(globalThis.NativeBridge?.saveExport)NativeBridge.saveExport(name+'.scultaaddon','application/json',bytesToBase64(bytes));
  else {const url=URL.createObjectURL(new Blob([bytes],{type:'application/json'}));const a=E('a');a.href=url;a.download=name+'.scultaaddon';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
export function mountGap19Panel({container,view,notify=()=>{},canEdit=()=>true,requestExport,requestImport,requestProjectVersion,fileContext,changed=()=>{},storage=localStorage}){
  if(!container)throw Error('Addons panel requires a container.');
  const panel=E('details',undefined,'gap19-panel');panel.className='sculpt-panel gap19-panel';panel.dataset.workspaces='model,paint,render,animate';
  const summary=E('summary','Addons · local SDK');const message=E('p','Install data-only packages. No arbitrary code, network requests or automatic file access.');
  const status=E('output','Loading local addon library…','gap19-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const examples=addonExamples(),example=E('select',undefined,'gap19-examples');example.setAttribute('aria-label','Bundled addon examples');example.append(...examples.map(m=>option(m.name,m.id)));
  const prepareExample=btn('gap19-review-example','Review example'),importButton=btn('gap19-import-addon','Import addon'),file=E('input',undefined,'gap19-package-file');file.type='file';file.accept='.scultaaddon,.json';file.hidden=true;
  const pasted=E('textarea',undefined,'gap19-package-text');pasted.rows=3;pasted.maxLength=addonCapabilities().packageBytes;pasted.placeholder='Paste a content-hashed JSON package';pasted.setAttribute('aria-label','Addon package JSON');
  const reviewPaste=btn('gap19-review-paste','Review pasted package');
  const review=E('section',undefined,'gap19-review');review.hidden=true;review.setAttribute('aria-label','Addon package permission review');
  const reviewTitle=E('h3','Review addon'),reviewDigest=E('code'),reviewPerms=E('div'),approve=btn('gap19-install','Install approved addon'),reject=btn('gap19-reject','Cancel review'),savePackage=btn('gap19-save-package','Save package');
  review.append(reviewTitle,reviewDigest,reviewPerms,row(approve,reject,savePackage));
  const assetHint=E('p','For local asset saves, first enter Name, Category, and Author/License in the Library panel. The addon can only save a new copy from the reviewed selection.');assetHint.hidden=true;
  const installed=E('select',undefined,'gap19-installed');installed.setAttribute('aria-label','Installed addons');empty(installed,'No addons installed');
  const addonInfo=E('output','Choose an installed addon.'),toggle=btn('gap19-toggle','Disable'),remove=btn('gap19-uninstall','Uninstall'),rollback=btn('gap19-rollback','Review rollback'),regrant=btn('gap19-grant','Review permissions');
  const revokeButtons=E('div');revokeButtons.className='gap19-perms';
  const contributions=E('select',undefined,'gap19-operators');contributions.setAttribute('aria-label','Addon operator');empty(contributions,'No operators');
  const effectTrack=E('input',undefined,'gap19-effect-track');effectTrack.type='number';effectTrack.min='1';effectTrack.max='8';effectTrack.step='1';effectTrack.value='1';effectTrack.setAttribute('aria-label','Existing imported WAV track number');const effectTrackLabel=label('Existing WAV track (1–8)',effectTrack);effectTrackLabel.hidden=true;
  const externalConfirm=E('input',undefined,'gap19-origin-confirm');externalConfirm.type='text';externalConfirm.maxLength=261;externalConfirm.setAttribute('aria-label','Type reviewed HTTPS origin');const externalLabel=label('Type exact reviewed HTTPS origin to open outside Sculta',externalConfirm);externalLabel.hidden=true;
  const previewButton=btn('gap19-preview','Preview operator'),run=btn('gap19-run','Run reviewed changes'),cancel=btn('gap19-cancel','Cancel preview');run.disabled=cancel.disabled=true;
  const preview=E('pre',undefined,'gap19-preview-report');preview.hidden=true;
  const nodes=E('select',undefined,'gap19-nodes');nodes.setAttribute('aria-label','Custom material, geometry or effect node');empty(nodes,'No nodes');
  const copyNode=btn('gap19-copy-node','Copy or insert node');
  const macro=E('details',undefined,'gap19-macro');macro.append(E('summary','Record a macro'));
  const op=E('select',undefined,'gap19-macro-op');op.append(...['move','rotate','scale','material'].map(x=>option(x,x)));
  const coords=['X','Y','Z'].map(axis=>{const i=E('input',undefined,'gap19-macro-'+axis.toLowerCase());i.type='number';i.step='any';i.value='0';i.setAttribute('aria-label',axis);return i;});
  const color=E('input',undefined,'gap19-macro-color');color.type='color';color.value='#b87333';color.setAttribute('aria-label','Macro material color');
  const macroName=E('input',undefined,'gap19-macro-name');macroName.maxLength=80;macroName.value='My edit sequence';macroName.setAttribute('aria-label','Macro name');
  const start=btn('gap19-macro-start','Start recording'),record=btn('gap19-macro-add','Record step'),finish=btn('gap19-macro-stop','Review recorded macro'),discard=btn('gap19-macro-cancel','Discard recording');
  const macroCount=E('output','Not recording');const recordingIndicator=E('span',' · Recording','gap19-recording-indicator');recordingIndicator.hidden=true;recordingIndicator.setAttribute('role','status');summary.append(recordingIndicator);
  const xyz=row(...coords.map((i,j)=>label(['X','Y','Z'][j],i)));
  macro.append(E('p','Record successful Object mode transform/material edits from the editor, or use the step inputs below without editing. Review before replay.'),row(start,record,finish,discard),label('Operation',op),xyz,label('Color',color),label('Name',macroName),macroCount);
  panel.append(summary,message,row(label('Bundled examples',example),prepareExample,importButton),file,label('Package text',pasted),reviewPaste,review,E('h3','Installed extensions'),label('Addon',installed),addonInfo,row(toggle,remove,rollback,regrant),revokeButtons,label('Operator',contributions),assetHint,effectTrackLabel,externalLabel,row(previewButton,run,cancel),preview,label('Node',nodes),copyNode,macro,status);
  container.append(panel);
  const registry=createAddonRegistry({save:raw=>storage.setItem(KEY,raw)}),recorder=createMacroRecorder(),reviewGate=createAddonReviewGate();
  let prepared=null,plan=null,reviewMode='install',working=false,loaded=false,applying=null;
  const setStatus=(s,error=false)=>{status.textContent=s;if(error)notify(s,true);};
  const error=e=>setStatus(e.message||String(e),true);
  const resetPlan=()=>{if(plan)registry.cancel(plan);plan=null;preview.hidden=true;preview.textContent='';externalConfirm.value='';externalLabel.hidden=true;run.disabled=true;cancel.disabled=!applying;};
  function closeReview(){reviewGate.invalidate();review.hidden=true;prepared=null;reviewPerms.replaceChildren();}
  function current(){return registry.list().find(a=>a.id===installed.value);}
  function updateAssetHint(){const p=current()?.operators.find(o=>o.id===contributions.value)?.permissions??[];assetHint.hidden=!p.includes('asset.save');effectTrackLabel.hidden=!p.includes('nodes.sfx');}
  function contributionsFor(a){empty(contributions,'No operators');if(a?.operators.length)contributions.replaceChildren(...a.operators.map(o=>option(o.label,o.id)));empty(nodes,'No nodes');if(a?.nodes.length)nodes.replaceChildren(...a.nodes.map(n=>option((n.domain==='geometry'?'Terrain · ':n.domain==='mesh'?'Mesh · ':n.domain==='vfx'?'VFX · ':n.domain==='sfx'?'SFX · ':'Material · ')+n.label,n.id)));const domain=a?.nodes.find(n=>n.id===nodes.value)?.domain;copyNode.textContent=domain==='geometry'?'Insert into Landscape graph':['mesh','vfx','sfx'].includes(domain)?'Review node operator':'Copy to Shader library';}
  function refresh(id=installed.value){
    resetPlan();const entries=registry.list();installed.replaceChildren(...(entries.length?entries.map(a=>option(a.name+' · '+a.version+(a.enabled?'':' · disabled'),a.id)):[option('No addons installed','')]));if(entries.some(a=>a.id===id))installed.value=id;
    const a=current();addonInfo.textContent=a?`${a.name} · ${a.version} · ${a.enabled?'enabled':'disabled'}\n${a.grants.length} permission(s) granted`:'Choose an installed addon.';
    toggle.textContent=a?.enabled?'Disable':'Enable';for(const b of [toggle,remove,regrant])b.disabled=!a;rollback.disabled=!a?.canRollback;
    revokeButtons.replaceChildren(...(a?.grants??[]).map(p=>{const b=btn(undefined,'Revoke '+p);b.onclick=()=>{try{registry.revoke(a.id,p);applying?.abort();refresh(a.id);setStatus('Permission revoked. Pending previews cancelled.');}catch(e){error(e);}};return b;}));
    contributionsFor(a);previewButton.disabled=!a?.enabled||!contributions.value;copyNode.disabled=!a?.enabled||!nodes.value;updateAssetHint();
  }
  const ready=(async()=>{try{const raw=storage.getItem(KEY);if(raw)await registry.restore(raw);loaded=true;refresh();setStatus('SDK v1 · '+registry.list().length+' installed.');}catch(e){setStatus('Saved addon library could not be verified. Nothing was loaded or overwritten. '+e.message,true);}})();
  function ensureReady(){if(!loaded)throw Error('Addon library has not loaded safely.');}
  async function prepareImport(input,mode='install'){
    const requested=reviewGate.begin();await ready;ensureReady();if(!reviewGate.current(requested))throw Error('Addon review cancelled.');if(working||applying)throw Error('Wait for the current addon review or action.');working=true;
    try{resetPlan();closeReview();const ticket=reviewGate.begin(),token=await registry.prepare(input);if(!reviewGate.current(ticket))throw Error('Addon review cancelled.');prepared=token;reviewMode=mode;
      reviewTitle.textContent=`${mode==='rollback'?'Restore':mode==='grant'?'Regrant':registry.list().some(a=>a.id===token.manifest.id)?'Update':'Install'} ${token.manifest.name} ${token.manifest.version}`;
      reviewDigest.textContent='Content SHA-256: '+token.sha256+' (integrity only; publisher not authenticated)';reviewPerms.replaceChildren();
      for(const [p,why] of Object.entries(token.manifest.permissions)){const box=E('input');box.type='checkbox';box.value=p;box.dataset.permission=p;const l=label(p+' · '+why,box);reviewPerms.append(l);}
      if(!Object.keys(token.manifest.permissions).length)reviewPerms.append(E('p','No permissions requested.'));
      const deps=Object.entries(token.manifest.dependencies).map(x=>x.join(' @ ')).join(', ');if(deps)reviewPerms.append(E('p','Requires installed versions: '+deps));
      approve.textContent=mode==='rollback'?'Restore approved version':mode==='grant'?'Save approved permissions':'Install approved addon';review.hidden=false;panel.open=true;setStatus('Review each permission, then approve.');return token;
    }finally{working=false;}
  }
  prepareExample.onclick=async()=>{try{const ticket=reviewGate.begin(),pkg=await sealAddon(examples.find(x=>x.id===example.value));if(!reviewGate.current(ticket))throw Error('Addon review cancelled.');await prepareImport(pkg);}catch(e){error(e);}};
  importButton.onclick=()=>{try{ensureReady();if(globalThis.NativeBridge?.chooseImport)NativeBridge.chooseImport();else file.click();}catch(e){error(e);}};
  file.onchange=async()=>{const f=file.files[0];file.value='';if(f)try{if(f.size>addonCapabilities().packageBytes)throw Error('Addon exceeds 256 KiB.');const ticket=reviewGate.begin(),raw=await f.text();if(!reviewGate.current(ticket))throw Error('Addon review cancelled.');await prepareImport(raw);}catch(e){error(e);}};
  reviewPaste.onclick=async()=>{try{await prepareImport(pasted.value);}catch(e){error(e);}};
  approve.onclick=()=>{try{ensureReady();if(!prepared)throw Error('Review a package first.');const selection={confirmDigest:prepared.sha256,grant:Array.from(reviewPerms.querySelectorAll('input:checked'),p=>p.value)};const id=prepared.manifest.id;
    if(reviewMode==='rollback')registry.rollback(id,selection);else if(reviewMode==='grant')registry.grant(id,selection);else registry.install(prepared,selection);
    closeReview();refresh(id);setStatus('Addon changes saved.');}catch(e){error(e);}};
  reject.onclick=()=>{closeReview();setStatus('Review cancelled. No changes.');};
  savePackage.onclick=()=>{try{if(!prepared)throw Error('Review a package first.');downloadPackage(prepared.manifest.id,prepared);}catch(e){error(e);}};
  installed.onchange=()=>{closeReview();refresh();};contributions.onchange=()=>{resetPlan();updateAssetHint();};nodes.onchange=()=>{const domain=current()?.nodes.find(n=>n.id===nodes.value)?.domain;copyNode.textContent=domain==='geometry'?'Insert into Landscape graph':['mesh','vfx','sfx'].includes(domain)?'Review node operator':'Copy to Shader library';};
  toggle.onclick=()=>{try{const a=current();if(!a)return;registry.setEnabled(a.id,!a.enabled);applying?.abort();refresh(a.id);setStatus(a.enabled?'Addon disabled.':'Addon enabled.');}catch(e){error(e);}};
  remove.onclick=()=>{try{const a=current();if(!a)return;if(!window.confirm('Uninstall '+a.name+'? Existing authored scene changes and copied shader nodes are preserved.'))return;registry.uninstall(a.id);applying?.abort();refresh();setStatus('Addon uninstalled.');}catch(e){error(e);}};
  rollback.onclick=async()=>{try{const a=current();if(a)await prepareImport(registry.rollbackCandidate(a.id),'rollback');}catch(e){error(e);}};
  regrant.onclick=async()=>{try{const a=current();if(!a)return;const e=JSON.parse(registry.exportRegistry()).entries.find(e=>e.current.manifest.id===a.id);await prepareImport(e.current,'grant');}catch(e){error(e);}};
  const getFileContext=()=>fileContext?fileContext():({root:view()?.modelRoot?.uuid??null,project:'Current project',revision:0});
  effectTrack.oninput=resetPlan;
  const host={projectVersionContext:()=>({...getFileContext(),note:document.getElementById('gap16-description')?.value.trim()||'Saved version'}),projectVersionSave:async(before,guard,signal)=>{
    if(!requestProjectVersion)throw Error('Local project version storage unavailable.');
    const current=()=>{if(!canEdit())throw Error('Finish the current operation first.');guard();};
    return requestProjectVersion(before.note,current,signal);
  },networkConfirmation:()=>externalConfirm.value,networkOpen:raw=>{
    const link=reviewExternalLink(raw);
    if(globalThis.NativeBridge?.openAddonDocumentation){NativeBridge.openAddonDocumentation(link.url);return {external:true};}
    if(globalThis.NativeBridge)throw Error('This Android build does not support external documentation handoff.');
    if(!window.confirm('Open '+link.url+' outside Sculta? The external browser is not controlled by Sculta.'))return {external:false};
    const anchor=E('a');anchor.href=link.url;anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.referrerPolicy='no-referrer';anchor.click();return {external:true};
  },effectsSnapshot:()=>snapshotAddonEffects(view(),effectTrack.valueAsNumber-1),effectsApply:(kind,changes,before)=>applyAddonEffects(view(),kind,changes,before),assetSnapshot:()=>({scene:snapshotAddonScene(view()),details:assetLibraryDetails(),revision:getFileContext().revision}),assetSave:async(action,before,guard,signal)=>{
    const current=()=>{if(!canEdit())throw Error('Finish the current operation first.');guard();};
    const name=await saveSelectedAsset(view(),action.kind,before.details,{guard:current,signal});
    document.getElementById('library')?.dispatchEvent(new Event('sculta-library-updated'));
    return {savedAsset:name};
  },insertionSnapshot:()=>snapshotAddonInsertion(view(),getFileContext().revision),insertionApply:(g,before)=>applyAddonInsertion(view(),g,before,getFileContext().revision),animationSnapshot:()=>snapshotAddonAnimation(view()),animationApply:(track,before)=>applyAddonAnimation(view(),track,before),snapshot:()=>snapshotAddonScene(view()),apply:(next,before,changes)=>applyAddonScene(view(),next,before,changes),fileContext:getFileContext,geometryPreview:action=>previewAddonGeometry(view(),action),geometryApply:action=>applyAddonGeometry(view(),action),sceneEdit:action=>applyAddonMetadata(view(),action),fileAction:action=>{
    if(action.op==='export'&&requestExport)return requestExport(action.format);
    if(action.op==='import'&&requestImport)return requestImport();
    throw Error('File chooser unavailable in this editor.');
  }};
  previewButton.onclick=()=>{try{ensureReady();if(!canEdit()||applying)throw Error('Finish the current operation first.');resetPlan();const a=current(),operator=a?.operators.find(x=>x.id===contributions.value);if(!operator)throw Error('Choose an operator.');const isFile=operator.permissions.some(p=>p.startsWith('file.')),isAnimation=operator.permissions.includes('animation.edit'),isMesh=operator.permissions.includes('nodes.geometry'),isAsset=operator.permissions.includes('asset.save'),isEffects=operator.permissions.includes('nodes.vfx')||operator.permissions.includes('nodes.sfx'),isExternal=operator.permissions.includes('network.open'),isVersion=operator.permissions.includes('project.version');
    plan=registry.preview(a.id,operator.id,isVersion?host.projectVersionContext():(isFile||isExternal)?getFileContext():isAnimation?host.animationSnapshot():isMesh?host.insertionSnapshot():isAsset?host.assetSnapshot():isEffects?host.effectsSnapshot():host.snapshot(),host);if(plan.external){externalConfirm.value='';externalLabel.hidden=false;}preview.textContent=plan.projectVersion?'Save a verified local project version using the current project and version note. No external sharing; existing version store retention applies. This is durable storage, not a viewport edit.\n'+JSON.stringify(plan.projectVersion):plan.external?'Open the exact external documentation URL in your browser, never fetch it inside Sculta. The destination may redirect or resolve differently; only proceed if you trust it. Type this origin: '+plan.external.origin+'\n'+plan.external.url:plan.effect?'Apply reviewed '+plan.effect.kind.toUpperCase()+' controls. Existing audio bytes are never modified or generated. Main Undo restores prior settings.\n'+JSON.stringify(plan.effect.changes,null,2):plan.asset?'Save a copy of the selected '+plan.asset.kind+' in the local asset library. Set the name, category and author/license in Library before preview. No overwrite, deletion or network.\n'+JSON.stringify(plan.asset.details,null,2):plan.meshGroup?'Generate and insert '+plan.meshGroup.graph.title+' as a normal editable mesh. Main Undo removes it.\n'+JSON.stringify(plan.meshGroup.report,null,2):plan.animation?'Add a native editable object animation track. '+plan.animation.keyframes.length+' keyframes, '+plan.animation.keyframes.at(-1).time+'s. No existing track is replaced. Main Undo removes this track.\n'+JSON.stringify(plan.animation.keyframes,null,2):plan.sceneEdit?JSON.stringify({before:Object.fromEntries(plan.changes.map(k=>[k,plan.before[k]])),after:plan.sceneEdit},null,2):plan.geometry?`Geometry operation ${plan.action.op}. ${plan.geometry.before} → ${plan.geometry.after} triangles. Main Undo restores prior mesh.`:plan.action?'Open local '+(plan.action.op==='export'?plan.action.format.toUpperCase()+' export':'import')+' chooser. No file will be written/read without your choice.':JSON.stringify({changes:plan.changes,before:Object.fromEntries(plan.changes.map(k=>[k,plan.before[k]])),after:Object.fromEntries(plan.changes.map(k=>[k,plan.after[k]]))},null,2);
    preview.hidden=false;run.disabled=cancel.disabled=false;setStatus('Preview ready. Nothing has changed.');}catch(e){error(e);}};
  run.onclick=async()=>{try{if(!canEdit()||applying)throw Error('Finish the current operation first.');if(!plan)throw Error('Preview an operator first.');const reviewed=plan;resetPlanAfterTake();const controller=applying=new AbortController();cancel.disabled=false;cancel.textContent='Cancel running action';const result=await registry.commit(reviewed,host,controller.signal);if((!reviewed.action||reviewed.geometry||reviewed.sceneEdit||reviewed.animation||reviewed.meshGroup||reviewed.effect)&&result?.changed)changed();setStatus(reviewed.projectVersion?'Saved local project version '+result.id+'.':reviewed.external?(result?.external?'External browser handoff requested.':'External link cancelled.'):reviewed.asset?'Saved local asset '+result.savedAsset+'. Existing assets unchanged.':reviewed.action&&!reviewed.geometry&&!reviewed.sceneEdit&&!reviewed.animation&&!reviewed.meshGroup&&!reviewed.effect?'File chooser requested.':'Addon applied. Main Undo reverses the complete edit.');}catch(e){resetPlan();error(e);}finally{applying=null;externalConfirm.value='';externalLabel.hidden=true;cancel.disabled=true;cancel.textContent='Cancel preview';}};
  function resetPlanAfterTake(){plan=null;run.disabled=cancel.disabled=true;preview.hidden=true;preview.textContent='';}
  cancel.onclick=()=>{if(applying){applying.abort();setStatus('Cancelling running action…');return;}resetPlan();setStatus('Preview cancelled. No changes.');};
  copyNode.onclick=()=>{try{const a=current(),n=a?.nodes.find(n=>n.id===nodes.value);if(!n)throw Error('Choose an addon node.');if(!canEdit())throw Error('Finish the current operation first.');if(['mesh','vfx','sfx'].includes(n.domain)){if(n.domain==='mesh')registry.meshNode(a.id,n.id);const operator=a.operators.find(o=>o.meshNodeId===n.id);if(!operator)throw Error('Select a package exposing a reviewed node operator.');contributions.value=operator.id;previewButton.click();return;}if(n.domain==='geometry'){const g=registry.terrainNode(a.id,n.id);insertAddonTerrainNode(g);setStatus('Inserted '+g.title+' into editable Landscape preview. Landscape Undo change restores the prior graph; Create landscape publishes mesh.');return;}const g=registry.materialNode(a.id,n.id);const title=g.title;storeEntry(storage,title,g);setStatus('Copied '+title+' to Shader library. Open the UV shader editor Library to insert it. Authoring copies remain if addon is revoked/uninstalled.');}catch(e){error(e);}};
  const renderMacro=()=>{start.disabled=recorder.active;record.disabled=finish.disabled=discard.disabled=!recorder.active;macroCount.textContent=recorder.active?`${recorder.length}/64 recorded`:'Not recording';recordingIndicator.hidden=!recorder.active;};
  op.onchange=()=>{xyz.hidden=op.value==='material';color.parentElement.hidden=op.value!=='material';for(const i of coords)i.value=op.value==='scale'?'1':'0';};
  start.onclick=()=>{recorder.start();renderMacro();};record.onclick=()=>{try{recorder.record(op.value==='material'?{op:'material',changes:{color:color.value}}:{op:op.value,values:coords.map(i=>i.valueAsNumber)});renderMacro();}catch(e){error(e);}};
  finish.onclick=async()=>{try{const name=macroName.value.trim(),id='macro.'+crypto.randomUUID();const m=recorder.stop(id,name);renderMacro();const ticket=reviewGate.begin(),pkg=await sealAddon(m);if(!reviewGate.current(ticket))throw Error('Addon review cancelled.');await prepareImport(pkg);}catch(e){error(e);}};
  discard.onclick=()=>{recorder.cancel();renderMacro();};renderMacro();op.onchange();
  function suspend(){applying?.abort();resetPlan();closeReview();if(recorder.active){recorder.cancel();renderMacro();setStatus('Recording cancelled on app interruption.');}}
  document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend();});window.addEventListener('sculta-native-pause',suspend);
  return {panel,prepareImport,ready,suspend,recordApplied(step){if(recorder.active)try{recorder.record(step);renderMacro();}catch(e){error(e);}}};
}
