import {isAssetId,isHash} from './asset-library-contract.mjs';
// Metadata-only editor: no asset blobs are loaded by filtering or paging.
const own=(o,k)=>Object.hasOwn(o??{},k);
const idOf=v=>String(v?.assetId??v?.id??'');
const revOf=v=>String(v?.revisionId??v?.headRevisionId??v?.revision??'');
const nameOf=v=>String(v?.name??v?.title??'Unnamed asset');
const tagsOf=v=>Array.isArray(v?.tags)?v.tags:[];
const collectionOf=v=>String(v?.collection??v?.collections?.[0]??'');
const kindOf=v=>String(v?.kind??v?.type??'asset');
const bytesOf=v=>Number(v?.bytes??v?.size??v?.byteSize??0)||0;
const favoritesOf=v=>Boolean(v?.favorite??v?.isFavorite);
const motionRole=roles=>roles.includes('animation')||roles.includes('motion');
const keyOf=v=>idOf(v)+'/'+revOf(v)+'/'+(v?.thumbnailHash??'');
const low=x=>String(x??'').toLocaleLowerCase();
const abort=()=>new DOMException('Asset operation aborted.','AbortError');
const cleanRow=r=>({assetId:idOf(r),revisionId:revOf(r),name:nameOf(r),kind:kindOf(r),collection:collectionOf(r),tags:[...tagsOf(r)],favorite:favoritesOf(r),bytes:bytesOf(r),...(r.thumbnailHash?{thumbnailHash:r.thumbnailHash}:{})});
export function createAssetPageQuery(source){
 if(!Array.isArray(source)||source.length>100000)throw Error('Invalid asset catalogue.');
 const rows=source.map(r=>{const value=cleanRow(r);return{value,haystack:low([value.name,value.kind,value.collection,...value.tags].join(' '))};});
 rows.sort((a,b)=>a.value.name.localeCompare(b.value.name)||a.value.assetId.localeCompare(b.value.assetId));
 return ({search='',kind='',collection='',tag='',favorite=false,offset=0,limit=24,signal}={})=>{
  if(signal?.aborted)throw abort();
  offset=Number.isSafeInteger(offset)?Math.max(0,offset):0;limit=Number.isSafeInteger(limit)?Math.max(1,Math.min(64,limit)):24;
  const words=low(search).trim().split(/\s+/),items=[];let total=0;
  for(const {value:r,haystack} of rows){
   if((kind&&r.kind!==kind)||(collection&&low(r.collection)!==low(collection))||(tag&&!r.tags.some(t=>low(t)===low(tag)))||(favorite&&!r.favorite)||!words.every(w=>haystack.includes(w)))continue;
   if(total>=offset&&items.length<limit)items.push({...r,tags:[...r.tags]});
   total++;
  }
  return {items,total};
 };
}
export function formatAssetBytes(n){
 n=Number(n);if(!Number.isFinite(n)||n<0)return 'Unknown';
 if(n<1024)return Math.floor(n)+' B';
 const units=['KiB','MiB','GiB','TiB'];let i=0;n/=1024;while(n>=1024&&i<units.length-1){n/=1024;i++;}
 return n.toFixed(1)+' '+units[i];
}
function imageData(value){
 if(value instanceof Blob){
  if(!/^image\/(png|jpeg|webp|avif)$/.test(value.type))throw Error('Unsupported thumbnail format.');
  return {value,bytes:value.size};
 }
 if(typeof value==='string'&&/^data:image\/(png|jpeg|webp|avif);base64,[a-zA-Z0-9+/=]+$/.test(value))return {value,bytes:value.length*2};
 throw Error('Invalid thumbnail.');
}
export function createAssetPreviewCache({maxEntries=32,maxBytes=2*1024*1024}={}){
 const cache=new Map();let bytes=0;
 const clear=()=>{cache.clear();bytes=0;};
 return {clear,stats:()=>({entries:cache.size,bytes}),async get(item,read,{signal}={}){
  if(signal?.aborted)throw abort();
  const key=keyOf(item),previous=cache.get(key);
  if(previous){cache.delete(key);cache.set(key,previous);return previous.value;}
  const raw=await read(item,{signal});if(signal?.aborted)throw abort();if(raw==null)return null;
  const entry=imageData(raw);
  if(entry.bytes>maxBytes)throw Error('Thumbnail exceeds display budget.');
  if(cache.has(key)){bytes-=cache.get(key).bytes;cache.delete(key);}
  cache.set(key,entry);bytes+=entry.bytes;
  while(cache.size>maxEntries||bytes>maxBytes){const id=cache.keys().next().value;bytes-=cache.get(id).bytes;cache.delete(id);}
  return entry.value;
 }};
}
const element=(doc,name,props={},...children)=>{
 const el=doc.createElement(name);
 for(const [k,v]of Object.entries(props)){
  if(['className','textContent','value','disabled','checked','hidden'].includes(k))el[k]=v;
  else if(k.startsWith('on'))el.addEventListener(k.slice(2).toLowerCase(),v);
  else el.setAttribute(k,String(v));
 }
 el.append(...children.filter(x=>x!=null));return el;
};
const splitTags=s=>Array.from(new Set(String(s??'').split(',').map(x=>x.trim()).filter(Boolean))).slice(0,32);
function imageSrc(value){return value instanceof Blob?URL.createObjectURL(value):value;}
function revokeSrc(src){if(typeof src==='string'&&src.startsWith('blob:'))URL.revokeObjectURL(src);}
const describeError=e=>String(e?.message??e??'Asset action failed.');
/**
 * Async editor callbacks are injected by the host. Query returns only metadata.
 * Every operation receives selected immutable revision (not a name lookup).
 * Missing optional callbacks are hidden rather than simulated as functionality.
 */
export function mountAssetLibrary(root,options){
 const {query,preview,save,insert,updateMetadata,history,dependencies,reverseDependencies,verify,recover,rollback,remove,usage,setQuota,importPackage,exportPackage,fork,pin,createRevision,share,migrate,garbageCollect,relink,requestRelink,remoteRecover,sync,makeUnique,appendAssembly,saveMotion,applyMotion,compactStorage,addDependency,insertLinked,makeCurrentLinksUnique,currentLinks,actionLabel='Open assembly'}=options;
 if(typeof query!=='function')throw Error('Asset metadata query required.');
 const doc=root.ownerDocument,win=doc.defaultView,container=root.closest('details'),h=(...a)=>element(doc,...a),btn=(label,fn,p={})=>h('button',{type:'button',textContent:label,onclick:fn,...p});
 const PAGE=24,cache=createAssetPreviewCache(),urls=new Set();let selected=null,items=[],total=0,offset=0,queryJob=null,thumbJob=null,detailJob=null,mutation=false,disposed=false,timer=null;
 const status=h('p',{className:'al-status',role:'status','aria-live':'polite',textContent:'Search and reuse editable assets.'});
 const say=(message,bad=false)=>{status.textContent=message;status.classList.toggle('al-error',bad);};
 const search=h('input',{type:'search',placeholder:'Find assets','aria-label':'Asset search'});
 const kind=h('select',{'aria-label':'Asset kind'},h('option',{value:'',textContent:'All types'}),...['mesh','material','assembly','character','rig','pose','animation','procedural','effect','physics','scene','texture'].map(k=>h('option',{value:k,textContent:k[0].toUpperCase()+k.slice(1)})));
 const collection=h('input',{type:'text',placeholder:'Collection','aria-label':'Collection filter'});
 const tag=h('input',{type:'text',placeholder:'Tag','aria-label':'Tag filter'});
 const favorite=h('input',{type:'checkbox','aria-label':'Favorites only'});
 const grid=h('div',{className:'al-grid',role:'group','aria-label':'Asset results'});
 const count=h('output',{'aria-label':'Asset page'});
 const prev=btn('Previous',()=>{offset=Math.max(0,offset-PAGE);refresh();});
 const next=btn('Next',()=>{offset+=PAGE;refresh();});
 prev.disabled=next.disabled=true; // nothing to page through until the first query answers
 const detail=h('section',{className:'al-detail','aria-label':'Selected asset details'});
 const quota=h('section',{className:'al-quota','aria-label':'Library storage usage'});
 const panel=h('section',{className:'al-editor','aria-label':'Asset library manager'});
 const busyButtons=new Set();
 const action=(label,fn,p={})=>{const b=btn(label,async()=>{if(mutation||disposed)return;mutation=true;for(const x of busyButtons)x.disabled=true;
  try{await fn();}catch(error){say(describeError(error),true);}finally{mutation=false;for(const x of busyButtons)x.disabled=false;}},p);busyButtons.add(b);return b;};
 function licenseFields(prefix,{existing=false}={}){
  const license=h('input',{type:'text','aria-label':prefix+' license',placeholder:existing?'Leave unchanged':'Unknown (private until specified)',maxlength:256});
  const source=h('textarea',{'aria-label':prefix+' provenance',placeholder:'Source, copyright holder, credit or origin',maxlength:1000,rows:2});
  const consent=h('input',{type:'checkbox','aria-label':prefix+' rights confirmation'});
  return {reset(){license.value='';source.value='';consent.checked=false;},controls:[h('p',{textContent:'Set a license only if you own the rights or have permission. A license is not automatically assigned.'}),h('label',{},h('span',{textContent:'License (exact identifier or terms)'}),license),h('label',{},h('span',{textContent:'Provenance / source credit'}),source),h('label',{className:'al-check'},consent,'I have the rights to assign these terms.')],read(){
   const terms=license.value.trim(),origin=source.value.trim();if(terms&&(!consent.checked||!origin))throw Error('Confirm the rights and provide provenance before assigning a license.');
   if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(terms+origin))throw Error('License and provenance must be plain text.');
   return {...(terms?{license:terms}:existing?{}:{license:'unknown'}),...(origin?{provenance:{source:origin}}:existing?{}:{provenance:{}})};
  }};
 }
 function releaseUrls(){for(const src of urls)revokeSrc(src);urls.clear();}
 function available(){return !disposed&&(!container||container.open);}
 function cancel(){queryJob?.abort();queryJob=null;thumbJob?.abort();thumbJob=null;detailJob?.abort();detailJob=null;clearTimeout(timer);}
 function updateSelection(item){if(mutation)return;selected=item;detailJob?.abort();detailJob=null;renderDetail();refreshSyncSelection();}
 async function thumbnail(item,el,signal){
  if(typeof preview!=='function')return;
  try{
   const raw=await cache.get(item,preview,{signal});
   if(signal.aborted||!el.isConnected||disposed)return;
   if(raw==null){el.replaceChildren(h('span',{textContent:'No preview'}));return;}
   const src=imageSrc(raw);if(raw instanceof Blob)urls.add(src);
   const image=h('img',{src,alt:'Preview of '+nameOf(item),loading:'lazy',decoding:'async'});
   image.addEventListener('error',()=>{if(el.isConnected)el.replaceChildren(h('span',{textContent:'Preview unreadable'}));},{once:true});
   el.replaceChildren(image);
  }catch(error){if(!signal.aborted&&el.isConnected)el.replaceChildren(h('span',{textContent:'Preview unavailable'}));}
 }
 function renderPage(){
  thumbJob?.abort();thumbJob=new AbortController();const signal=thumbJob.signal;releaseUrls();
  const jobs=[];
  grid.replaceChildren(...items.map(item=>{
   const image=h('div',{className:'al-thumb'},h('span',{textContent:'Preview pending'}));
   const card=btn('',()=>updateSelection(item),{className:'al-card','aria-label':'Select '+nameOf(item),'aria-pressed':String(idOf(selected)===idOf(item)&&revOf(selected)===revOf(item))});
   card.dataset.assetId=idOf(item);card.append(image,h('strong',{textContent:nameOf(item)}),h('small',{textContent:[kindOf(item),collectionOf(item),favoritesOf(item)?'Favorite':''].filter(Boolean).join(' · ')}),h('small',{textContent:formatAssetBytes(bytesOf(item))}));
   jobs.push([item,image]);return card;
  }));
  if(!items.length)grid.append(h('p',{textContent:'No matching assets.'}));
  count.textContent=total?offset+1+'–'+Math.min(offset+items.length,total)+' of '+total:'0 assets';
  prev.disabled=offset<=0;next.disabled=offset+PAGE>=total;
  // Only current page is eligible, and only one preview loader runs at once.
  (async()=>{for(const [item,el]of jobs){if(signal.aborted||disposed)return;await thumbnail(item,el,signal);await new Promise(r=>setTimeout(r,0));}})();
 }
 async function refresh({preserve=true}={}){
  if(!available())return;
  queryJob?.abort();thumbJob?.abort();const job=new AbortController();queryJob=job;
  try{
   const result=await query({search:search.value,kind:kind.value,collection:collection.value.trim(),tag:tag.value.trim(),favorite:favorite.checked?true:undefined,offset,limit:PAGE,signal:job.signal});
   if(job.signal.aborted||queryJob!==job||disposed)return;
   if(!result||!Array.isArray(result.items)||result.items.length>PAGE||!Number.isSafeInteger(result.total)||result.total<0)throw Error('Invalid asset query page.');
   total=result.total;items=result.items;
   if(offset>=total&&offset>0){offset=Math.max(0,Math.floor(Math.max(0,total-1)/PAGE)*PAGE);return refresh({preserve});}
   if(!preserve){selected=null;detailJob?.abort();}
   else if(selected){const found=items.find(r=>idOf(r)===idOf(selected));if(found)selected=found;}
   renderPage();renderDetail();refreshSyncSelection();
   if(usage)await refreshUsage();
  }catch(error){if(!job.signal.aborted)say(describeError(error),true);}
 }
 function filters(){offset=0;clearTimeout(timer);timer=setTimeout(()=>refresh({preserve:false}),90);}
 for(const input of [search,collection,tag])input.addEventListener('input',filters);
 for(const input of [kind,favorite])input.addEventListener('change',filters);
 async function diagnostics(item,fn,title,target){
  detailJob?.abort();const job=new AbortController();detailJob=job;
  target.replaceChildren(h('p',{textContent:'Checking…'}));
  try{
   const report=await fn(item,{signal:job.signal});
   if(job.signal.aborted||!target.isConnected||idOf(selected)!==idOf(item)||revOf(selected)!==revOf(item))return;
   renderReport(target,report,title);
  }catch(error){if(!job.signal.aborted)target.replaceChildren(h('p',{className:'al-error',textContent:describeError(error)}));}
 }
 function renderReport(target,report,title){
  target.replaceChildren(h('h4',{textContent:title}));
  if(report==null){target.append(h('p',{textContent:'No results.'}));return;}
  if(Array.isArray(report))report={items:report};
  for(const [name,value] of Object.entries(report)){
   if(Array.isArray(value)){
    target.append(h('strong',{textContent:name+' · '+value.length}));
    for(const entry of value.slice(0,80)){
      const line=typeof entry==='string'?entry:Object.entries(entry??{}).filter(([k,v])=>k!=='bytes'&&typeof v!=='object').map(([k,v])=>k+': '+String(v)).join(' · ');
      target.append(h('p',{className:'al-report-row',textContent:line||'Resource'}));
    }
    if(value.length>80)target.append(h('p',{textContent:'+'+(value.length-80)+' more entries'}));
   }else if(typeof value!=='object')target.append(h('p',{textContent:name+': '+String(value)}));
  }
 }
 function renderDetail(){
  for(const b of [...busyButtons])if(detail.contains(b))busyButtons.delete(b);
  detail.replaceChildren();
  for(const c of grid.querySelectorAll('.al-card'))c.setAttribute('aria-pressed',String(c.dataset.assetId===idOf(selected)));
  if(!selected){detail.append(h('p',{textContent:'Select an asset to see its revision, dependencies and insert options.'}));return;}
  const item=selected,id=idOf(item),rev=revOf(item),pinned=item.pinnedRevisionId,roles=item.payloadRoles??item.blobRoles??[],pinnedRoles=item.pinnedPayloadRoles??roles,isMotion=['pose','animation','motion'].includes(kindOf(item)),standalonePbr=roles.includes('pbr-base'),hasAssembly=(!isMotion&&!standalonePbr)||roles.includes('assembly')||roles.includes('assembly-legacy'),hasMotion=(isMotion&&!roles.length)||motionRole(roles);
  detail.append(h('h3',{textContent:nameOf(item)}),h('small',{textContent:kindOf(item)+' · '+formatAssetBytes(bytesOf(item))}),h('p',{className:'al-key',textContent:'Asset '+id}),h('p',{className:'al-key',textContent:'Revision '+(rev||'unversioned')}));
  const buttons=[];
  if(standalonePbr)detail.append(h('p',{textContent:'Standalone editable PBR maps. In AI Studio → Textures, refresh saved materials and load this asset on a UV-mapped mesh.'}));
  if(pinned)detail.append(h('p',{className:'al-key',textContent:'Pinned revision '+pinned}),...(insert&&(pinnedRoles.includes('assembly')||pinnedRoles.includes('assembly-legacy')||(!pinnedRoles.length&&hasAssembly))?[action('Open pinned revision',async()=>{const done=await insert({...item,revisionId:pinned});say(done===false?'Open cancelled.':'Pinned revision opened.');})]:[]),...(applyMotion&&(motionRole(pinnedRoles)||(!pinnedRoles.length&&hasMotion))?[action('Apply pinned motion',async()=>{const allowRetarget=win.confirm('Allow compatible retargeting? Cancel applies only exact rig compatibility.');await applyMotion({...item,revisionId:pinned},{allowRetarget});say('Pinned motion applied.');})]:[]),...(pin?[action('Unpin revision',async()=>{await pin(item,null);await refresh();say('Revision unpinned.');})]:[]));
  if(insert&&hasAssembly)buttons.push(action(actionLabel,async()=>{const done=await insert(item);say(done===false?'Open cancelled.':nameOf(item)+' opened.');}));
  if(insertLinked&&(pinned?pinnedRoles:roles).includes('assembly'))buttons.push(action('Insert pinned link',async()=>{const chosen=pinned||rev;if(!isHash(chosen))throw Error('An immutable asset revision is required.');if(!win.confirm('Insert '+nameOf(item)+' at exact revision '+chosen+'? Future revisions will not update this linked instance automatically.'))return;const done=await insertLinked({...item,revisionId:chosen});say(done===false?'Insert cancelled.':'Pinned linked assembly inserted.');}));
  if(appendAssembly&&hasAssembly)buttons.push(action('Insert independent assembly',async()=>{const done=await appendAssembly(item);say(done===false?'Insert cancelled.':nameOf(item)+' inserted as an independent copy.');}));
  if(applyMotion&&hasMotion){
   const retarget=h('input',{type:'checkbox','aria-label':'Allow retargeting'});
   buttons.push(h('label',{className:'al-check'},retarget,'Allow compatible retargeting'),action('Apply motion to selected rig',async()=>{const result=await applyMotion(item,{allowRetarget:retarget.checked});say(result===false?'Motion application cancelled.':'Motion applied to selected rig.');}));
  }
  if(makeUnique&&hasAssembly)buttons.push(action('Open unique copy',async()=>{const done=await makeUnique(item);say(done===false?'Open cancelled.':nameOf(item)+' opened with unique references.');}));
  if(exportPackage)buttons.push(action('Export asset package',async()=>{await exportPackage(item);say('Asset package exported.');}));
  if(updateMetadata)buttons.push(action(favoritesOf(item)?'Remove favorite':'Add favorite',async()=>{await updateMetadata(item,{favorite:!favoritesOf(item)});await refresh();say('Favorite updated.');}));
  if(createRevision&&!standalonePbr)buttons.push(action('Save as new revision',async()=>{await createRevision(item);await refresh();say('New revision saved.');}));
  if(share)buttons.push(action('Share asset',async()=>{await share(item);say('Sharing settings updated.');}));
  if(remove)buttons.push(action('Remove asset',async()=>{if(!win.confirm('Remove '+nameOf(item)+' from this device? Pinned references must be preserved.'))return;await remove(item);selected=null;await refresh();say('Asset removed.');}));
  detail.append(h('div',{className:'al-row'},...buttons));
  if(updateMetadata){
   const name=h('input',{type:'text',value:nameOf(item),'aria-label':'Asset title',maxlength:120}),cat=h('input',{type:'text',value:collectionOf(item),'aria-label':'Asset collection',maxlength:80}),tags=h('input',{type:'text',value:tagsOf(item).join(', '),'aria-label':'Asset tags'});
   detail.append(h('label',{},h('span',{textContent:'Title'}),name),h('label',{},h('span',{textContent:'Collection'}),cat),h('label',{},h('span',{textContent:'Tags, comma separated'}),tags),action('Apply metadata',async()=>{if(!name.value.trim())throw Error('Asset name required.');await updateMetadata(item,{name:name.value.trim(),collection:cat.value.trim(),tags:splitTags(tags.value)});await refresh();say('Metadata updated.');}));
  }
  if(updateMetadata){
   const rights=licenseFields('Revision',{existing:true});
   detail.append(h('details',{className:'al-relink'},h('summary',{textContent:'License and provenance'}),h('p',{textContent:'Current license: '+String(item.license??'See revision manifest.')}),h('p',{textContent:'Current source: '+String(item.provenanceSource??'See revision manifest.')}),h('p',{textContent:'Additional terms change only a new revision. Blank fields keep existing metadata.'}),...rights.controls,action('Set license and provenance',async()=>{const changes=rights.read();if(!Object.keys(changes).length)throw Error('Enter a license or source credit.');if(!win.confirm('Save these license or provenance details as a new immutable revision? Previous terms remain in revision history.'))return;const changed=await updateMetadata(item,changes);if(changed)selected=changed;await refresh();say('License and provenance saved in a new revision.');})));
  }
  const report=h('div',{className:'al-report','aria-live':'polite'});
  if(addDependency){
   // Exact identifiers are selectable even where clipboard APIs are unavailable.
   const copyField=(label,value)=>h('label',{},h('span',{textContent:label}),h('input',{type:'text',value,readonly:'','aria-label':label,onfocus:e=>e.target.select()}));
   const depId=h('input',{type:'text','aria-label':'Dependency asset ID',placeholder:'Exact asset ID',maxlength:128}),depRev=h('input',{type:'text','aria-label':'Dependency revision hash',placeholder:'64-character revision hash',maxlength:64}),depRole=h('input',{type:'text','aria-label':'Dependency role',value:'assembly',maxlength:128});
   detail.append(h('details',{className:'al-relink'},h('summary',{textContent:'Manage pinned dependencies'}),h('p',{textContent:'Copy these identifiers to add this revision as a dependency of another asset. Dependencies refer to exact immutable revisions.'}),copyField('Copy asset ID',id),copyField('Copy current revision hash',rev),...(pinned?[copyField('Copy pinned revision hash',pinned)]:[]),h('label',{},h('span',{textContent:'Dependency asset ID'}),depId),h('label',{},h('span',{textContent:'Dependency revision hash'}),depRev),h('label',{},h('span',{textContent:'Dependency role'}),depRole),action('Add pinned dependency',async()=>{
     const assetId=depId.value.trim(),revisionId=depRev.value.trim(),role=depRole.value.trim();if(!isAssetId(assetId)||!isHash(revisionId)||!isAssetId(role))throw Error('Enter a valid asset ID, exact revision hash and dependency role.');if(assetId===id)throw Error('Choose another asset.');if(!win.confirm('Create a new revision of '+nameOf(item)+' that depends on '+assetId+' at '+revisionId+' ('+role+')?'))return;
     const changed=await addDependency(item,{assetId,revisionId,role});if(changed)selected=changed;await refresh();say('Pinned dependency added in a new revision.');
   })));
  }
  const actions=[];
  if(dependencies)actions.push(btn('Inspect dependencies',()=>diagnostics(item,dependencies,'Pinned dependencies',report)));
  if(reverseDependencies)actions.push(btn('Find dependent assets',()=>diagnostics(item,reverseDependencies,'Assets referencing this revision',report)));
  if(verify)actions.push(btn('Check integrity',()=>diagnostics(item,verify,'Integrity report',report)));
  if(recover)actions.push(action('Check local recovery',async()=>{const result=await recover(item,{allowRemote:false});if(report.isConnected)renderReport(report,result,'Verified recovery');say('Local recovery check finished.');}));
  if(history)actions.push(btn('Revision history',async()=>{
    detailJob?.abort();const job=new AbortController();detailJob=job;
    try{const list=await history(item,{signal:job.signal});if(job.signal.aborted||!report.isConnected)return;
      report.replaceChildren(h('h4',{textContent:'Immutable revisions'}));
      for(const revision of (Array.isArray(list)?list:list?.items??[]).slice(0,80)){
       const revisionId=revOf(revision),revisionRoles=revision.blobs?.map(b=>b.role)??roles,revisionAssembly=revisionRoles.includes('assembly')||revisionRoles.includes('assembly-legacy')||(!revisionRoles.length&&hasAssembly),revisionMotion=motionRole(revisionRoles)||(!revisionRoles.length&&hasMotion),row=h('div',{className:'al-history-row'},h('strong',{textContent:revisionId===rev?'Current revision':revisionId}),h('small',{textContent:String(revision.createdAt??'')}));
       if(revisionId!==rev&&insert&&revisionAssembly)row.append(action('Open this revision',async()=>{const done=await insert({...item,revisionId});say(done===false?'Open cancelled.':'Pinned revision '+revisionId.slice(0,12)+' opened.');}));
       if(revisionId!==rev&&applyMotion&&revisionMotion)row.append(action('Apply this motion revision',async()=>{const allowRetarget=win.confirm('Allow compatible retargeting for this revision? Cancel applies exact rig compatibility only.');await applyMotion({...item,revisionId},{allowRetarget});say('Motion revision applied.');}));
       if(revisionId!==rev&&rollback)row.append(action('Restore revision',async()=>{if(win.confirm('Restore this version as a new revision?')){await rollback(item,revision);await refresh();say('Revision restored.');}}));
       if(pin)row.append(action(pinned===revisionId?'Pinned revision':'Pin revision',async()=>{await pin(item,revision);await refresh();say('Revision pinned.');},{'aria-pressed':String(pinned===revisionId)}));
       if(fork)row.append(action('Fork revision',async()=>{const name=win.prompt('Name of the new asset',nameOf(item)+' variant');if(name==null)return;if(!name.trim())throw Error('Asset name required.');await fork(item,revision,name.trim());await refresh();say('Asset forked.');}));
       report.append(row);
      }
    }catch(error){if(!job.signal.aborted)say(describeError(error),true);}
  }));
  if(remoteRecover)actions.push(action('Recover from connected library',async()=>{if(!win.confirm('Recover only the expected missing content from the connected authorized library?'))return;const value=await remoteRecover(item,{allowRemote:true});if(report.isConnected)renderReport(report,value,'Remote recovery');say('Remote recovery check finished.');}));
  if(relink||requestRelink){
    const hash=h('input',{type:'text',placeholder:'Expected SHA-256 hash','aria-label':'Missing resource SHA-256',maxlength:64});
    const hashValue=()=>{const value=hash.value.trim();if(!/^[a-f0-9]{64}$/.test(value))throw Error('Enter the exact lowercase 64-character hash from integrity diagnostics.');return value;};
    const file=h('input',{type:'file','aria-label':'Relink resource file'});
    file.addEventListener('change',async()=>{if(mutation||!file.files?.[0])return;mutation=true;const selectedFile=file.files[0];try{if(selectedFile.size>64*1024*1024)throw Error('Resource exceeds 64 MiB.');await relink(item,{hash:hashValue(),bytes:new Uint8Array(await selectedFile.arrayBuffer())});say('Verified resource relinked.');}catch(error){say(describeError(error),true);}finally{mutation=false;file.value='';}});
    detail.append(h('details',{className:'al-relink'},h('summary',{textContent:'Relink a missing resource'}),h('p',{textContent:'Use the exact expected resource hash. A different file is rejected.'}),hash,requestRelink?action('Choose recovery file',async()=>{await requestRelink(item,{hash:hashValue()});say('Choose the exact missing resource.');}):file));
  }
  detail.append(h('div',{className:'al-row'},...actions),report);
 }
 async function refreshUsage(){
  if(!usage||disposed)return;
  const value=await usage();if(disposed)return;
  const used=Number(value?.usedBytes??value?.bytes??value?.used??0),limit=Number(value?.quotaBytes??value?.quota??value?.limit??0);
  for(const b of [...busyButtons])if(quota.contains(b))busyButtons.delete(b);
  quota.replaceChildren(h('h3',{textContent:'Storage'}),h('p',{textContent:formatAssetBytes(used)+' used'+(limit>0?' of '+formatAssetBytes(limit):'')}));
  if(limit>0){const meter=h('progress',{max:limit,'aria-label':'Storage used'});meter.value=Math.min(used,limit);quota.append(meter);if(used>=limit*.9)quota.append(h('p',{className:'al-error',textContent:'Storage is nearly full. No unique assets are automatically deleted.'}));}
  for(const [name,number]of Object.entries(value??{}))if(typeof number==='number'&&!['usedBytes','bytes','used','quotaBytes','quota','limit'].includes(name))quota.append(h('small',{textContent:name+': '+(name.toLowerCase().includes('bytes')?formatAssetBytes(number):number)}));
  if(compactStorage)quota.append(action('Compact verified storage',async()=>{const plan=await compactStorage({dryRun:true});say('Compact preview: '+formatAssetBytes(plan.savedBytes??plan.savings??plan.bytesSaved??0)+' could be saved.');if(win.confirm('Compact verified library content without deleting any authored assets?')){const result=await compactStorage({dryRun:false});await refreshUsage();say('Storage compacted. '+formatAssetBytes(result.savedBytes??result.savings??result.bytesSaved??0)+' saved.');}}));
  if(garbageCollect)quota.append(action('Inspect unused cache',async()=>{const result=await garbageCollect({dryRun:true});say(formatAssetBytes(result.bytes??0)+' in '+(result.count??0)+' unreferenced blobs.');if((result.count??0)>0&&win.confirm('Delete only unreferenced blobs? All revision references will be protected.')){await garbageCollect({dryRun:false});await refreshUsage();say('Unreferenced cache cleaned.');}}));
  if(setQuota){const input=h('input',{type:'number',min:1,step:1,value:limit>0?String(Math.ceil(limit/1048576)):'','aria-label':'Storage quota MiB'});quota.append(h('label',{},h('span',{textContent:'Quota (MiB)'}),input),action('Set storage quota',async()=>{const mb=input.valueAsNumber;if(!Number.isSafeInteger(mb)||mb<1||mb>2048)throw Error('Quota must be 1–2048 MiB.');await setQuota(mb*1048576);await refreshUsage();say('Quota updated.');}));}
 }
 // Outbound sync requires explicit endpoint/account and user consent. Credentials
 // live only in the password control until connection, then in the host session.
 let syncPanel=null,syncConnection=null,syncSelection=null,syncReport=null,onlineResult=null,moderationResult=null;
 function refreshSyncSelection(){if(syncSelection)syncSelection.textContent=selected?'Selected: '+nameOf(selected)+' · '+revOf(selected).slice(0,12):'Select a local asset before pushing or sharing.';}
 if(sync){
  const endpoint=h('input',{type:'url',placeholder:'https://your-library.example','aria-label':'Sync server URL',autocomplete:'off'});
  const account=h('input',{type:'text',placeholder:'Account identifier','aria-label':'Sync account',autocomplete:'off',maxlength:120});
  const token=h('input',{type:'password','aria-label':'Sync access token',autocomplete:'off',maxlength:4096});
  const connected=h('p',{className:'al-status','aria-live':'polite',textContent:'Offline. No private assets will be uploaded.'});
  syncSelection=h('p',{textContent:'Select a local asset before pushing or sharing.'});
  syncReport=h('div',{className:'al-report'});
  const target=h('input',{type:'text',placeholder:'Recipient account','aria-label':'Share recipient account',autocomplete:'off'});
  const role=h('select',{'aria-label':'Recipient role'},h('option',{value:'viewer',textContent:'Viewer'}),h('option',{value:'editor',textContent:'Editor'}));
  function requireConnection(){if(!syncConnection)throw Error('Connect an authorized library first.');return syncConnection;}
  function requireSelected(){requireConnection();if(!selected)throw Error('Select a local asset first.');return selected;}
  function config(){const url=new URL(endpoint.value.trim());if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw Error('Use an HTTPS endpoint (local development HTTP only).');if(url.username||url.password||url.search||url.hash)throw Error('Do not include credentials in the server URL.');const name=account.value.trim();if(!name||!token.value)throw Error('Enter the account and access token.');return {baseUrl:url.href.replace(/\/$/,''),account:name,token:token.value};}
  const connectButton=action('Connect library',async()=>{
   let cfg;try{cfg=config();}finally{token.value='';}
   if(syncConnection&&sync.disconnect)await sync.disconnect();syncConnection=null;onlineResult?.replaceChildren();moderationResult?.replaceChildren();
   try{const verified=await sync.connect(cfg);if(verified?.account!==cfg.account){await sync.disconnect?.();throw Error('Authenticated account does not match the requested account.');}syncConnection={baseUrl:cfg.baseUrl,account:verified.account,moderator:verified.moderator===true};onlineResult?.replaceChildren();moderationResult?.replaceChildren();connected.textContent='Connected: '+syncConnection.account+' · '+syncConnection.baseUrl;say('Authorized library connected.');}
   catch(error){connected.textContent='Offline. Connection failed.';throw error;}
  });
  const disconnect=action('Disconnect',async()=>{await sync.disconnect?.();syncConnection=null;token.value='';connected.textContent='Offline. No private assets will be uploaded.';syncReport.replaceChildren();onlineResult?.replaceChildren();moderationResult?.replaceChildren();say('Library disconnected.');});
  const commands=[];
  if(sync.status)commands.push(action('Sync status',async()=>{requireConnection();renderReport(syncReport,await sync.status(),'Synchronization journal');}));
  if(sync.push)commands.push(action('Push selected revision',async()=>{const c=requireConnection(),asset=requireSelected();if(!win.confirm('Upload '+nameOf(asset)+' revision '+revOf(asset).slice(0,12)+' to '+c.account+' at '+c.baseUrl+'? Its immutable ancestor revisions and pinned dependency revisions, with their required blobs, may also transfer. No unrelated assets will be uploaded.'))return;const value=await sync.push(asset,{allowUpload:true});renderReport(syncReport,value,'Upload result');say('Selected upload finished.');}));
  if(sync.pull)commands.push(action('Pull authorized assets',async()=>{const c=requireConnection();if(!win.confirm('Retrieve assets available to '+c.account+' from '+c.baseUrl+'? Local unique assets will not be overwritten.'))return;const value=await sync.pull();renderReport(syncReport,value,'Download and conflict report');await refresh();say('Authorized download finished.');}));
  if(sync.grant)commands.push(action('Grant access',async()=>{const c=requireConnection(),asset=requireSelected(),recipient=target.value.trim();if(!recipient||recipient===c.account)throw Error('Enter another recipient account.');if(!win.confirm('Grant '+role.value+' access to '+nameOf(asset)+' for '+recipient+'?'))return;renderReport(syncReport,await sync.grant(asset,{account:recipient,role:role.value}),'Sharing result');say('Access granted.');}));
  if(sync.revoke)commands.push(action('Revoke access',async()=>{const asset=requireSelected(),recipient=target.value.trim();if(!recipient)throw Error('Enter recipient account.');if(!win.confirm('Revoke '+recipient+' access to '+nameOf(asset)+'? Existing lawful local copies may remain.'))return;renderReport(syncReport,await sync.revoke(asset,{account:recipient}),'Sharing result');say('Access revoked.');}));
  if(sync.publish)commands.push(action('Make public',async()=>{const asset=requireSelected(),c=requireConnection();if(!win.confirm('Make '+nameOf(asset)+' exact revision '+revOf(asset)+' publicly discoverable on '+c.baseUrl+'? Future revisions will not become public automatically. Only do this for redistributable assets.'))return;renderReport(syncReport,await sync.publish(asset,{public:true}),'Visibility');say('Public visibility requested.');}),action('Make private',async()=>{const asset=requireSelected();renderReport(syncReport,await sync.publish(asset,{public:false}),'Visibility');say('Public visibility removed. Existing grants remain separate.');}));
  const online=[];
  if(sync.discover){
   const remoteQuery=h('input',{type:'search',placeholder:'Search public assets','aria-label':'Online asset search',maxlength:120});
   onlineResult=h('div',{className:'al-online-results','aria-live':'polite'});
   online.push(h('details',{className:'al-sync-discover'},h('summary',{textContent:'Discover public assets'}),h('p',{textContent:'Search authenticated, owner-published assets. Nothing is downloaded automatically.'}),remoteQuery,action('Search online assets',async()=>{
    const c=requireConnection(),response=await sync.discover(remoteQuery.value.trim());const found=Array.isArray(response)?response:response?.assets??[];
    onlineResult.replaceChildren(h('p',{textContent:Math.min(found.length,50)+' of '+found.length+' returned assets shown. Refine the search for more specific results.'}));
    for(const entry of found.slice(0,50)){
     const name=String(entry.name??entry.assetId??'Asset'),row=h('div',{className:'al-history-row'},h('strong',{textContent:name}),h('small',{textContent:'Owner: '+String(entry.owner??'unknown')+' · License: '+String(entry.license??'unknown')}),h('small',{textContent:'Revision '+String(entry.head??entry.revisionId??'unavailable').slice(0,64)}));
     if(entry.provenance)row.append(h('small',{textContent:'Provenance: '+JSON.stringify(entry.provenance).slice(0,240)}));
     if(sync.report&&entry.owner!==c.account){
      const reason=h('textarea',{'aria-label':'Report reason for '+name,placeholder:'Reason for reporting',rows:2,maxlength:1000});
      row.append(reason,action('Report '+name,async()=>{requireConnection();const value=reason.value.trim();if(value.length<3||value.length>1000)throw Error('Enter a report reason (3–1000 characters).');if(!win.confirm('Send this report about '+name+' to the connected library moderator?'))return;await sync.report(entry,{reason:value});reason.value='';say('Report submitted for review.');}));
     }
     onlineResult.append(row);
    }
   }),onlineResult));
  }
  if(sync.reports&&sync.moderate){
   moderationResult=h('div',{className:'al-online-results','aria-live':'polite'});
   async function loadReports(){
    const c=requireConnection();if(!c.moderator)throw Error('Moderator role required.');
    const value=await sync.reports(),rows=Array.isArray(value)?value:value?.reports??[];moderationResult.replaceChildren(h('p',{textContent:rows.length+' reports returned.'}));
    for(const entry of rows.slice(0,100)){
     const row=h('div',{className:'al-history-row'},h('strong',{textContent:String(entry.assetId??'Asset')+' · '+String(entry.status??'unknown')}),h('p',{textContent:String(entry.reason??'')}),h('small',{textContent:'Report '+String(entry.id??'')}));
     if(entry.status==='open')for(const selectedAction of ['hide','dismiss'])row.append(action(selectedAction==='hide'?'Hide reported asset':'Dismiss report',async()=>{if(!requireConnection().moderator)throw Error('Moderator role required.');if(!win.confirm(selectedAction==='hide'?'Hide this asset from public discovery on the connected server?':'Dismiss this report?'))return;await sync.moderate(entry,{action:selectedAction});await loadReports();say('Moderation decision saved.');}));
     moderationResult.append(row);
    }
   }
   online.push(h('details',{className:'al-sync-discover'},h('summary',{textContent:'Moderation queue'}),h('p',{textContent:'Only verified moderator accounts can load or decide reports.'}),action('Load moderation reports',loadReports),moderationResult));
  }
  syncPanel=h('details',{className:'al-sync'},h('summary',{textContent:'Online library (manual sync)'}),h('p',{textContent:'Optional authorized server. No automatic uploads. Access token is not saved in the app library.'}),h('label',{},h('span',{textContent:'HTTPS server'}),endpoint),h('label',{},h('span',{textContent:'Account'}),account),h('label',{},h('span',{textContent:'Access token'}),token),h('div',{className:'al-row'},connectButton,disconnect),connected,syncSelection,h('label',{},h('span',{textContent:'Recipient account'}),target),role,h('div',{className:'al-row'},...commands),syncReport,...online);
 }
 const saveForm=[];
 if(save){
  const name=h('input',{type:'text',placeholder:'Asset name','aria-label':'New asset name',maxlength:120});
  const type=h('select',{'aria-label':'Save asset type'},...['assembly','character','environment','prop'].map(k=>h('option',{value:k,textContent:k})));
  const cat=h('input',{type:'text',placeholder:'Collection','aria-label':'New asset collection'});
  const tags=h('input',{type:'text',placeholder:'Tags, comma separated','aria-label':'New asset tags'});
  const rights=licenseFields('New asset');
  saveForm.push(h('details',{className:'al-save'},h('summary',{textContent:'Save complete current scene'}),h('label',{},h('span',{textContent:'Asset name'}),name),h('label',{},h('span',{textContent:'Asset type'}),type),h('label',{},h('span',{textContent:'Collection'}),cat),h('label',{},h('span',{textContent:'Tags'}),tags),...rights.controls,action('Save asset',async()=>{if(!name.value.trim())throw Error('Enter an asset name.');const result=await save({name:name.value.trim(),kind:type.value,collection:cat.value.trim(),tags:splitTags(tags.value),...rights.read()});rights.reset();offset=0;search.value='';kind.value='';collection.value='';tag.value='';favorite.checked=false;selected=result??null;await refresh();say('Asset saved.');})));
 }
 if(saveMotion){
  const motionName=h('input',{type:'text',placeholder:'Motion asset name','aria-label':'Motion asset name',maxlength:120}),motionKind=h('select',{'aria-label':'Motion capture kind'},h('option',{value:'pose',textContent:'Current rig pose'}),h('option',{value:'animation',textContent:'Selected rig animation'}),h('option',{value:'rig',textContent:'Reusable rigged assembly'}));
  const rights=licenseFields('Motion');
  saveForm.push(h('details',{className:'al-save'},h('summary',{textContent:'Capture rig, pose or animation'}),h('p',{textContent:'Select a source rig in the scene. The saved motion retains its source rig identity and timing.'}),h('label',{},h('span',{textContent:'Motion asset name'}),motionName),motionKind,...rights.controls,action('Capture selected rig motion',async()=>{const name=motionName.value.trim();if(!name)throw Error('Motion asset name required.');const result=await saveMotion(motionKind.value,name,rights.read());rights.reset();offset=0;search.value='';kind.value='';collection.value='';tag.value='';favorite.checked=false;selected=result??null;await refresh();say('Rig or motion asset saved.');})));
 }
 if(currentLinks||makeCurrentLinksUnique){
  const linkReport=h('div',{className:'al-report','aria-live':'polite'});
  async function showLinks(){const links=await currentLinks();renderReport(linkReport,{links},'Current scene links');if(!links.length)linkReport.append(h('p',{textContent:'No pinned linked assemblies in the current scene.'}));}
  saveForm.push(h('details',{className:'al-save'},h('summary',{textContent:'Current scene links'}),h('p',{textContent:'Links retain their exact source revision. Making links unique keeps the scene objects but removes asset references. No automatic updates.'}),...(currentLinks?[action('Inspect current links',showLinks)]:[]),...(makeCurrentLinksUnique?[action('Make current links unique',async()=>{if(!win.confirm('Convert all current linked assemblies into independent copies, removing their pinned references?'))return;const result=await makeCurrentLinksUnique();if(currentLinks)await showLinks();say(result===false?'No linked assemblies changed.':'Current linked assemblies made unique.');})]:[]),linkReport));
 }
 if(migrate)saveForm.push(action('Migrate legacy assets',async()=>{const result=await migrate();await refresh();say('Legacy assets checked. '+JSON.stringify(result??{}).slice(0,180));}));
 if(importPackage)saveForm.push(action('Import asset package',async()=>{await importPackage();say('Choose a validated asset package.');}));
 panel.append(h('div',{className:'al-head'},h('h3',{textContent:'Asset library'}),btn('Refresh',()=>refresh())),...saveForm,
  h('label',{},h('span',{textContent:'Search'}),search),h('div',{className:'al-row'},kind,collection,tag,h('label',{className:'al-check'},favorite,'Favorites')),
  h('div',{className:'al-row'},prev,count,next),grid,detail,quota,syncPanel,status);
 root.replaceChildren(panel);
 const onPause=()=>cancel(),onVisibility=()=>{if(doc.hidden)cancel();},onToggle=()=>{if(container?.open)refresh();else cancel();};
 win?.addEventListener('sculta-native-pause',onPause);
 container?.addEventListener('toggle',onToggle);doc.addEventListener('visibilitychange',onVisibility);
 if(available())refresh();
 return {refresh,cancel,nativePause:onPause,get selected(){return selected;},dispose(){disposed=true;cancel();if(syncConnection)Promise.resolve(sync?.disconnect?.()).catch(()=>{});syncConnection=null;releaseUrls();cache.clear();win?.removeEventListener('sculta-native-pause',onPause);container?.removeEventListener('toggle',onToggle);doc.removeEventListener('visibilitychange',onVisibility);root.replaceChildren();}};
}
