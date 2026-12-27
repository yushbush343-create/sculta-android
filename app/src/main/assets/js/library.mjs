import * as T from '../vendor/three/build/three.module.js';

const el=id=>document.getElementById('asset-'+id);
let database;
function open(){
  return database??=new Promise((resolve,reject)=>{
    const req=indexedDB.open('sculta-library',1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('catalogue');
      req.result.createObjectStore('models');
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
// Keep thumbnails separate so browsing never reads the entire geometry library.
async function transaction(mode,action,{guard=()=>{},signal}={}){
  const db=await open();
  guard();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['catalogue','models'],mode);
    const abort=()=>{try{tx.abort();}catch{}};
    tx.onabort=()=>{signal?.removeEventListener('abort',abort);reject(tx.error?.name==='ConstraintError'?Error('Name already used. Choose a new name.'):tx.error??Error('Asset transaction cancelled.'));};
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted){abort();return;}
    let request;
    try{request=action(tx.objectStore('catalogue'),tx.objectStore('models'));}
    catch(error){abort();reject(error);return;}
    tx.oncomplete=()=>{signal?.removeEventListener('abort',abort);resolve(request.result);};
  });
}

function thumbnail(mesh){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(40,1,.01,100);
  const renderer=new T.WebGLRenderer({antialias:true});
  try{
    renderer.setSize(224,224,false);
    scene.background=new T.Color(0x192727);
    const box=new T.Box3().setFromObject(mesh);
    const radius=box.getSize(new T.Vector3()).length()/2;
    if(!Number.isFinite(radius)||radius<=0) throw Error('Empty mesh.');
    const holder=new T.Group();
    holder.scale.setScalar(1/radius);
    holder.position.copy(box.getCenter(new T.Vector3())).multiplyScalar(-1/radius);
    holder.add(mesh);
    const light=new T.DirectionalLight(0xffffff,2);
    light.position.set(3,5,4);
    scene.add(holder,light,new T.HemisphereLight(0xffffff,0x999999,2));
    camera.position.set(2,1.6,2);camera.lookAt(0,0,0);
    renderer.render(scene,camera);
    return renderer.domElement.toDataURL('image/png');
  }finally{
    mesh.removeFromParent();
    renderer.dispose();renderer.forceContextLoss();
  }
}

export function ready(view){
  if(!view?.modelRoot||view.componentMode!=='object'||view.paint||view.sculptMode||view.weights||
     view.retopo||view.animationPlaying||view.renderingFilm) throw Error('Pause playback and use Object mode in an open scene.');
}
// The normal UI and permission-reviewed SDK use the same add-only local store.
// Addons cannot supply attribution or overwrite/delete existing assets.
export function assetLibraryDetails(){
  return {name:el('name').value.trim(),category:el('category').value.trim(),credit:el('credit').value.trim()};
}
export async function saveSelectedAsset(view,kind,details,{guard=()=>{},signal}={}){
  ready(view);guard();
  if(!['mesh','material'].includes(kind))throw Error('Choose mesh or material.');
  const source=view.selectedObject,{name,category,credit}=details;
  if(typeof name!=='string'||typeof category!=='string'||typeof credit!=='string'||name!==name.trim()||category!==category.trim()||credit!==credit.trim()||category.length>48||credit.length>160||[name,category,credit].some(s=>/[\x00-\x1f\x7f]/.test(s)))throw Error('Invalid asset details.');
  if(!name||name.length>64) throw Error('Enter an asset name.');
  if(!source?.isMesh||Array.isArray(source.material)) throw Error('Select a single-material mesh.');
  if(kind==='mesh'&&(source.isSkinnedMesh||source.isInstancedMesh||source.morphTargetInfluences?.length))
    throw Error('Choose a static mesh without skin, instances or morphs.');
  const meta={name,kind,credit,category};
  const geometry=kind==='mesh'?source.geometry.clone():new T.SphereGeometry(1,32,24);
  const mesh=new T.Mesh(geometry,source.material.clone());
  try{
    if(kind==='mesh') mesh.scale.copy(source.scale);
    mesh.name='LibraryAsset';
    if(kind==='material') mesh.material.userData.scultaAsset={...meta};
    else mesh.userData.scultaAsset={...meta};
    meta.image=thumbnail(mesh);
    const bytes=await view.gltfExporter.parseAsync(mesh,{binary:true});
    meta.size=bytes.byteLength;
    if(meta.size>25*1024*1024) throw Error('Asset exceeds 25 MiB.');
    guard();
    await transaction('readwrite',(catalogue,models)=>{
      catalogue.add(meta,name);
      return models.add(bytes,name);
    },{guard,signal});
    return name;
  }finally{geometry.dispose();mesh.material.dispose();}
}

// Read-only bridge used by scene dependency management. The existing asset
// library still owns names, attribution and thumbnail metadata.
export async function listLibraryMeshSources(){
 const rows=await transaction('readonly',catalogue=>catalogue.getAll());
 return rows.filter(row=>row.kind==='mesh').map(row=>({name:row.name,category:row.category,credit:row.credit,size:row.size}));
}
export async function readLibraryMeshSource(name){
 const db=await open(),{entry,data}=await new Promise((resolve,reject)=>{
  const tx=db.transaction(['catalogue','models'],'readonly'),metadata=tx.objectStore('catalogue').get(name),bytes=tx.objectStore('models').get(name);
  tx.oncomplete=()=>resolve({entry:metadata.result,data:bytes.result});tx.onabort=()=>reject(tx.error??Error('Library source read aborted.'));
 });
 if(!entry||entry.kind!=='mesh')throw Error('Local library mesh source is missing.');
 if(!data)throw Error('Local library mesh bytes are missing.');
 return {metadata:entry,bytes:new Uint8Array(data)};
}
export function bindLibrary(view,busy,checkpoint,refresh){
  let entries=[],pending=false;
  const list=el('list'),status=text=>el('status').textContent=text;
  function preview(){
    const item=entries.find(x=>x.name===list.value);
    el('use').disabled=el('delete').disabled=el('preview').hidden=!item;
    el('info').textContent=item?[item.kind,item.category,item.credit,Math.ceil(item.size/1024)+' KiB'].filter(Boolean).join(' · '):'No matching assets.';
    if(item){
      el('preview').src=item.image;
      el('preview').alt=item.kind+' preview of '+item.name;
      el('use').textContent=item.kind==='mesh'?'Insert mesh':'Apply material';
    }
  }
  function filter(){
    const term=el('search').value.trim().toLowerCase();
    list.replaceChildren(...entries.filter(x=>[x.name,x.category,x.kind,x.credit].join(' ').toLowerCase().includes(term))
      .map(x=>new Option(x.name,x.name)));
    preview();
  }
  async function load(selected){
    entries=await transaction('readonly',catalogue=>catalogue.getAll());
    filter();
    if(selected){list.value=selected;preview();}
  }
  const guard=fn=>async()=>{
    if(pending||busy()) return status('Wait for the current operation.');
    pending=true;
    try{await fn();}catch(e){status(e?.message||'Library unavailable.');}
    finally{pending=false;}
  };
  const panel=document.getElementById('library');
  panel.addEventListener('sculta-library-updated',()=>{load().catch(e=>status(e.message));});
  panel.ontoggle=async()=>{
    if(!panel.open||pending) return;
    try{await load();}catch(e){status(e.message);}
  };
  el('search').oninput=filter;
  list.onchange=preview;
  for(const kind of ['mesh','material']) el('save-'+kind).onclick=guard(async()=>{
    const name=await saveSelectedAsset(view(),kind,assetLibraryDetails());
    el('search').value='';
    await load(name);
    status(name+' saved.');
  });
  el('delete').onclick=guard(async()=>{
    const name=list.value;
    if(!name||!confirm('Delete '+name+' from this device?')) return;
    await transaction('readwrite',(catalogue,models)=>{
      catalogue.delete(name);
      return models.delete(name);
    });
    await load();status('Asset deleted.');
  });
  el('use').onclick=guard(async()=>{
    const v=view(),item=entries.find(x=>x.name===list.value);
    ready(v);
    const root=v.modelRoot,target=v.selectedObject;
    const data=await transaction('readonly',(_,models)=>models.get(item.name));
    if(!data) throw Error('Asset missing. Reopen the library.');
    const gltf=await v.loader.parseAsync(data,'');
    const mesh=gltf.scene.children[0];
    if(!mesh?.isMesh||busy()||root!==view()?.modelRoot||target!==v.selectedObject) throw Error('Selection changed. Try again.');
    ready(v);
    if(item.kind==='mesh'){
      mesh.name=(item.name.replace(/[^a-zA-Z0-9_-]/g,'_')||'Asset')+'_'+mesh.uuid.slice(0,8);
      v.insertLibraryMesh(mesh);
      status(item.name+' inserted at the scene origin.');
    }else{
      if(!target?.isMesh||Array.isArray(target.material)) throw Error('Select a single-material mesh.');
      if(!target.geometry.attributes.uv&&Object.values(mesh.material).some(t=>t?.isTexture)) throw Error('Unwrap the target before applying textures.');
      v.recordMaterialHistory(target);
      target.material=mesh.material;
      mesh.geometry.dispose();
      v.hasEdits=true;
      v.onEditChange(v.describeEditState());
      status(item.name+' applied.');
    }
    refresh();checkpoint();
  });
}
