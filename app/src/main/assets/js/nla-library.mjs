// On-device library of poses, clips and timeline arrangements. Works offline; nothing leaves the device.
import * as L from './anim-asset.mjs';
import {node,button,field,select,labelOf} from './nla-editor.mjs';

let database;
const open=()=>database??=new Promise((resolve,reject)=>{
  const request=indexedDB.open('sculta-animation-library',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('assets');
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>{database=null;reject(request.error);};
});
async function transaction(mode,action){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('assets',mode);
    const request=action(tx.objectStore('assets'));
    tx.oncomplete=()=>resolve(request?.result);
    tx.onabort=()=>reject(tx.error?.name==='ConstraintError'?Error('Name already used. Choose a new name.'):tx.error);
  });
}

function snapshot(view){
  try{
    view.renderer.render(view.scene,view.camera);
    const canvas=node('canvas',{width:128,height:128}),source=view.renderer.domElement;
    const size=Math.min(source.width,source.height);
    canvas.getContext('2d').drawImage(source,(source.width-size)/2,(source.height-size)/2,size,size,0,0,128,128);
    return canvas.toDataURL('image/jpeg',.7);
  }catch{return '';}
}

export function installAnimLibrary(parent,api){
  const panel=node('details',{id:'nla-library'},node('summary',{textContent:'Animation library'}));
  const text=(name,max)=>node('input',{maxLength:max,name});
  const name=text('asset',64),tags=text('tags',200),category=text('category',64),credit=text('credit',200),find=text('find',64);
  const list=node('select',{size:6,name:'assets'}),image=node('img',{alt:'',width:128,height:128,hidden:true}),info=node('p');
  const file=node('input',{type:'file',accept:'.json,application/json'});
  let assets=[];
  const meta=kind=>({name:name.value,kind,tags:tags.value,category:category.value,credit:credit.value,
    created:Date.now(),image:snapshot(api.view())});
  async function store(asset){
    await transaction('readwrite',s=>s.add(asset,asset.name));
    await load(asset.name);
    api.say(asset.name+' saved to the library.');
  }
  const current=()=>assets.find(a=>a.name===list.value);
  function show(){
    const asset=current();
    image.hidden=!asset?.image;
    if(asset?.image) image.src=asset.image;
    image.alt=asset?'Preview of '+asset.name:'';
    info.textContent=asset?[asset.kind,asset.category,asset.tags,asset.credit,asset.duration&&asset.duration.toFixed(2)+' s'].filter(Boolean).join(' · '):'No matching assets.';
  }
  function filter(){
    const pick=list.value;
    list.replaceChildren(...L.search(assets,find.value).map(a=>new Option(a.name+' · '+a.kind,a.name)));
    if([...list.options].some(o=>o.value===pick)) list.value=pick;
    show();
  }
  async function load(pick){
    assets=await transaction('readonly',s=>s.getAll());
    filter();
    if(pick){list.value=pick;show();}
  }
  function freshName(base){
    const taken=new Set(api.view().importedClips.map(c=>c.name));
    let out='Sequence: '+base;
    for(let i=2;taken.has(out);i++) out='Sequence: '+base+' ('+i+')';
    return out;
  }
  function apply(){
    const asset=current(),view=api.view();
    if(!asset) throw Error('Choose a library asset.');
    if(asset.kind==='action'){api.commit(asset.nla);return api.say('Arrangement loaded. Its source clips are matched by name.');}
    const nodes=new Map(),twice=new Set();
    view.modelRoot.traverse(o=>{const key=labelOf(o);if(nodes.has(key)) twice.add(key);else nodes.set(key,o.uuid);});
    for(const key of twice) nodes.delete(key);
    const {clip,missing}=L.clipFromAsset(api.THREE,asset,nodes,freshName(asset.name));
    view.animationPlaying=false;
    const previous=view.importedClip;
    api.perform(()=>view.addSequenceClip(clip),()=>{
      const index=view.importedClips.indexOf(clip);
      if(index<0) return;
      view.importedAction?.stop();
      view.importedMixer.uncacheClip(clip);
      view.importedClips=view.importedClips.filter(c=>c!==clip);
      view.importedAction=null;
      if(view.importedClips.length) view.selectImportedClip(Math.min(previous,view.importedClips.length));
      else{view.importedMixer=null;view.importedClip=0;view.onAnimationChange(view.describeAnimation());}
    });
    api.say('Added '+clip.name+(missing.length?'. Not found here: '+missing.join(', '):'')+'. Sources are unchanged.');
  }
  const poseClip=()=>{
    const view=api.view(),rig=view.riggedMeshes.get(view.selectedObject),T=api.THREE;
    const targets=rig?[...rig.bones.values()]:view.selectedObject?[view.selectedObject]:[];
    if(!targets.length) throw Error('Select a rig or an object to save its pose.');
    return new T.AnimationClip('pose',1,targets.flatMap(o=>[
      new T.VectorKeyframeTrack(o.uuid+'.position',[0],o.position.toArray()),
      new T.QuaternionKeyframeTrack(o.uuid+'.quaternion',[0],o.quaternion.toArray()),
      new T.VectorKeyframeTrack(o.uuid+'.scale',[0],o.scale.toArray())]));
  };
  const label=()=>{const map=api.labels();return id=>map.get(id)??id;};

  panel.append(node('div',{className:'nla-row'},field('Asset name',name),field('Tags',tags),field('Category',category),field('Credit',credit),
    button('Save pose',api.guard(()=>store(L.assetFromClip(poseClip(),label(),meta('pose'))))),
    button('Save shown clip',api.guard(()=>{
      const view=api.view(),clip=view.importedClips[view.importedClip];
      if(!clip) throw Error('No imported clip is shown.');
      return store(L.assetFromClip(clip,label(),meta('clip')));
    })),
    button('Save arrangement',api.guard(()=>store(L.actionAsset(api.doc(),meta('action')))))),
    field('Search',find),field('Assets',list),image,info,node('div',{className:'nla-row'},
    button('Use asset',api.guard(apply)),
    button('Delete asset',api.guard(async()=>{
      const asset=current();
      if(!asset) throw Error('Choose a saved asset first.');
      if(!confirm('Delete '+asset.name+' from this device?')) return;
      await transaction('readwrite',s=>s.delete(asset.name));
      await load();
    })),
    button('Export library',api.guard(()=>{
      if(!assets.length) throw Error('The library is empty.');
      api.saveFile('sculta-animations.json','application/json',new TextEncoder().encode(L.serializeAssets(assets)));
    })),
    field('Import library file',file)));
  parent.append(panel);
  find.oninput=filter;
  list.onchange=show;
  file.onchange=api.guard(async()=>{
    const picked=file.files[0];
    if(!picked) return;
    if(picked.size>12*1024*1024) throw Error('Animation library file is too large.');
    const incoming=L.parseAssets(await picked.text()),taken=new Set((await transaction('readonly',s=>s.getAllKeys())));
    const fresh=incoming.filter(a=>!taken.has(a.name)&&taken.add(a.name));
    if(fresh.length) await transaction('readwrite',s=>{for(const a of fresh) s.add(a,a.name);});
    file.value='';
    await load();
    api.say('Imported '+fresh.length+' assets'+(fresh.length<incoming.length?'; skipped names already in the library.':'.'));
  });
  panel.ontoggle=api.guard(async()=>{if(panel.open) await load();});
  return {refresh(){}};
}
