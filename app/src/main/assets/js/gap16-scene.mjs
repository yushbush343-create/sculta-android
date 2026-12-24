// Scene-management metadata contains no geometry, script or externally loadable URL.
// Keep it separate from ordinary export userData to protect non-project interoperability.
const metadata = new WeakMap();
const MAX_NODES=30000,MAX_LINKS=32,MAX_TAGS=24;
const own=(object,key)=>Object.hasOwn(object,key);
function id(value){
  if(typeof value!=='string'||! /^[A-Za-z0-9._:-]{1,128}$/.test(value)||['__proto__','constructor','prototype'].includes(value))
    throw new TypeError('Invalid stable scene ID.');
  return value;
}
function string(value,label,max,empty=false){
  if(typeof value!=='string'||value.length>max||(!empty&&!value.trim())||/[\u0000-\u001f\u007f]/.test(value))throw Error('Invalid '+label+'.');
  return value.trim();
}
function list(value,limit,check){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>limit)throw Error('Scene metadata list exceeds limit.');
  return [...new Set(value.map(check))];
}
function node(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid scene node.');
  return {id:id(input.id),name:string(input.name??input.id,'node name',160),
    parentId:input.parentId==null?null:id(input.parentId),collection:string(input.collection??'','collection',80,true),
    tags:list(input.tags,MAX_TAGS,v=>string(v,'tag',40)),links:list(input.links,MAX_LINKS,id),
    visible:input.visible!==false,locked:input.locked===true};
}
function validateMap(nodes){
  const marks=new Map();
  for(const n of nodes.values()){
    for(const edge of [n.parentId,...n.links].filter(Boolean))if(!nodes.has(edge))throw Error('Missing dependency '+edge+' from '+n.id+'.');
  }
  for(const start of nodes.keys()){
    if(marks.get(start)===2)continue;
    const stack=[[start,false]];
    while(stack.length){
      const [key,end]=stack.pop();
      if(end){marks.set(key,2);continue;}
      if(marks.get(key)===1)throw Error('Dependency cycle at '+key+'.');
      if(marks.get(key)===2)continue;
      marks.set(key,1);stack.push([key,true]);
      const n=nodes.get(key);
      for(const edge of new Set([n.parentId,...n.links].filter(Boolean)))stack.push([edge,false]);
    }
  }
}
function asMap(input){
  if(!Array.isArray(input)||input.length>MAX_NODES)throw Error('Scene node count exceeds limit.');
  const map=new Map();
  for(const value of input){
    const n=node(value);
    if(map.has(n.id))throw Error('Duplicate stable ID '+n.id+'.');
    map.set(n.id,n);
  }
  validateMap(map);return map;
}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const byteLength=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
export class SceneGraph{
  #nodes;#undo=[];#redo=[];#historyLimit;#used=0;
  constructor(nodes=[],{historyBytes=1024*1024}={}){
    if(!Number.isSafeInteger(historyBytes)||historyBytes<0||historyBytes>16*1024*1024)throw Error('Invalid history budget.');
    this.#nodes=asMap(nodes);this.#historyLimit=historyBytes;
  }
  snapshot(){return structuredClone([...this.#nodes.values()]);}
  get(id){const n=this.#nodes.get(id);return n&&structuredClone(n);}
  window({offset=0,limit=100,query='',collection,visible,locked}={}){
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>500||typeof query!=='string'||query.length>160)throw Error('Invalid scene window.');
    const children=new Map();
    for(const n of this.#nodes.values()){
      if(!children.has(n.parentId))children.set(n.parentId,[]);
      children.get(n.parentId).push(n);
    }
    const stack=[[null,-1,true,false]],rows=[];let total=0;
    const search=query.trim().toLowerCase();
    // Each frame is consumed once. Effective visibility and lock follow ancestors.
    while(stack.length){
      const [n,depth,inheritedVisibility,inheritedLock]=stack.pop();
      let vis=inheritedVisibility,lock=inheritedLock;
      if(n){
        vis=vis&&n.visible;lock=lock||n.locked;
        if((collection===undefined||n.collection===collection)&&(visible===undefined||vis===visible)&&(locked===undefined||lock===locked)
          &&(!search||[n.name,n.id,n.collection,...n.tags].some(v=>v.toLowerCase().includes(search)))){
          if(total>=offset&&rows.length<limit)rows.push({...structuredClone(n),depth,effectiveVisible:vis,effectiveLocked:lock});total++;
        }
      }
      const kids=children.get(n?.id??null)??[];
      for(let i=kids.length-1;i>=0;i--)stack.push([kids[i],depth+1,vis,lock]);
    }
    return {rows,total};
  }
  edit(updates){
    if(!Array.isArray(updates)||updates.length>MAX_NODES)throw Error('Invalid scene transaction.');
    const candidate=new Map(this.#nodes),seen=new Set(),before=[],after=[];
    for(const {id:key,changes} of updates){
      if(!candidate.has(key)||seen.has(key)||!changes||typeof changes!=='object'||Array.isArray(changes)||own(changes,'id'))
        throw Error('Invalid or duplicate edit target.');
      seen.add(key);
      const old=candidate.get(key),next=node({...old,...changes});
      if(equal(old,next))continue;
      before.push(old);after.push(next);candidate.set(key,next);
    }
    if(!before.length)return false;
    validateMap(candidate);
    this.#nodes=candidate;
    this.#used-=this.#redo.reduce((sum,entry)=>sum+entry.bytes,0);this.#redo=[];
    const entry={before,after,bytes:byteLength([before,after])};
    if(entry.bytes<=this.#historyLimit){
      this.#undo.push(entry);this.#used+=entry.bytes;
      while(this.#used>this.#historyLimit)this.#used-=this.#undo.shift().bytes;
    }else{this.#undo=[];this.#used=0;}
    return true;
  }
  #apply(source,target,field){
    const entry=source.at(-1);if(!entry)return false;
    const candidate=new Map(this.#nodes);
    for(const item of entry[field])candidate.set(item.id,item);
    validateMap(candidate);this.#nodes=candidate;source.pop();target.push(entry);return true;
  }
  undo(){return this.#apply(this.#undo,this.#redo,'before');}
  redo(){return this.#apply(this.#redo,this.#undo,'after');}
}
function normalizeMeta(meta){
  if(!meta||meta.version!==1)throw Error('Unsupported scene metadata version.');
  const tags=list(meta.tags,MAX_TAGS,v=>string(v,'tag',40));
  const links=list(meta.links,MAX_LINKS,id);
  const linkedAsset=meta.linkedAsset==null?undefined:validateLinkedAsset(meta.linkedAsset);
  const linkedProject=meta.linkedProject==null?undefined:validateLinkedProject(meta.linkedProject);
  return {version:1,id:id(meta.id),tags,links,...(linkedAsset?{linkedAsset}:{}),...(linkedProject?{linkedProject}:{})};
}
export function validateLinkedAsset(value){
  if(!value||typeof value!=='object'||! /^[a-f0-9]{64}$/.test(value.sha256??'')||!Number.isSafeInteger(value.byteLength)||value.byteLength<1||value.byteLength>256*1024*1024)
    throw Error('Invalid linked asset reference.');
  return {sha256:value.sha256,byteLength:value.byteLength,label:string(value.label??'Asset','asset label',120)};
}
export function validateLinkedProject(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||Object.keys(value).some(k=>!['version','projectId','objectId','sha256','byteLength','label','geometryHash'].includes(k))||
    !/^[a-f0-9]{64}$/.test(value.sha256??'')||! /^[a-f0-9]{64}$/.test(value.geometryHash??'')||!Number.isSafeInteger(value.byteLength)||value.byteLength<1||value.byteLength>25*1024*1024)
      throw Error('Invalid external project link.');
  return {version:1,projectId:id(value.projectId),objectId:id(value.objectId),sha256:value.sha256,byteLength:value.byteLength,label:string(value.label,'external project label',120),geometryHash:value.geometryHash};
}
export function ensureSceneMetadata(object){
  if(!object||typeof object!=='object')throw Error('Invalid scene object.');
  if(!metadata.has(object))metadata.set(object,normalizeMeta({version:1,id:'sc-'+id(String(object.uuid??object.id))}));
  return structuredClone(metadata.get(object));
}
export function sceneMetadataFor(object){const value=metadata.get(object);return value&&structuredClone(value);}
export function updateSceneMetadata(object,changes){
  if(!changes||typeof changes!=='object'||own(changes,'id')||own(changes,'version'))throw Error('Stable scene metadata identity cannot change.');
  const current=ensureSceneMetadata(object),next=normalizeMeta({...current,...changes});
  metadata.set(object,next);return structuredClone(next);
}
export function restoreSceneMetadata(object,project){
  const value=object?.userData?.scultaSceneManagement;
  if(object?.userData)delete object.userData.scultaSceneManagement;
  if(project&&value!==undefined)metadata.set(object,normalizeMeta(value));
  else metadata.delete(object);
}
function traverse(root){
  const result=[],stack=[...(root?.children??[])].reverse(),seen=new Set();
  while(stack.length){
    const item=stack.pop();
    if(!item||seen.has(item)||seen.size>=MAX_NODES*4)throw Error('Invalid scene hierarchy.');
    seen.add(item);
    if(item.userData?.componentOverlay)continue;
    result.push(item);
    const kids=item.children??[];
    for(let i=kids.length-1;i>=0;i--)stack.push(kids[i]);
  }
  return result;
}
export function validateSceneManagement(root){
  const available=new Map();
  for(const object of traverse(root)){
    const m=metadata.get(object);
    if(!m)continue;
    if(available.has(m.id))throw Error('Duplicate stable scene ID '+m.id+'.');
    available.set(m.id,{id:m.id,name:String(object.name||m.id).slice(0,160),links:m.links,parentId:null});
  }
  validateMap(available);return true;
}
export function sceneGraphFromObjects(root,{stateFor=()=>({}),historyBytes}={}){
  const objects=traverse(root);
  const renderable=new Set();
  // Seed with authored meshes and walk ancestors once via reversed topological order.
  for(let i=objects.length-1;i>=0;i--){
    const o=objects[i];
    if(o.isMesh||o.isSkinnedMesh||o.children?.some(c=>renderable.has(c)))renderable.add(o);
  }
  const list=objects.filter(o=>renderable.has(o));
  const byObject=new Map(list.map(o=>[o,ensureSceneMetadata(o)]));
  const byId=new Map(),rows=[];
  for(const o of list){
    const m=byObject.get(o),state=stateFor(o);
    if(byId.has(m.id))throw Error('Duplicate stable scene ID '+m.id+'.');
    byId.set(m.id,o);
    let parent=o.parent;
    while(parent&&!byObject.has(parent))parent=parent.parent;
    rows.push({id:m.id,name:String(o.name|| (o.isMesh?'Mesh':'Group')).slice(0,160),
      parentId:byObject.get(parent)?.id??null,tags:m.tags,links:m.links,
      collection:state?.group??'',locked:state?.locked,visible:o.visible});
  }
  return {graph:new SceneGraph(rows,{historyBytes}),byId};
}
