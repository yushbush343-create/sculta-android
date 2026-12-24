import {EditContactGesture} from './gap17-edit-contacts.mjs';
import {physical,readPhysical,portableGLB} from './surface-physical.mjs';
import {fieldBinding} from './surface-fields.mjs';
import {cageSnapshot,projectBake} from './bake-projection.mjs';
import {tileLayout,moveFaces,activeUV,atlasUV,validateLayout,tileUV,extent,blitTile} from './udim.mjs';
import {pageMesh,splitGLB,tiledOBJ} from './udim-export.mjs';
import {bytesToBase64} from './core.mjs';
import {sharpSeams,correctUV,uvReport} from './uv-quality.mjs';
import {bake,capture,pattern} from './bake.mjs';
import {layerSettings,stackChange,undoStack,checkGroups} from './texture-stack.mjs';
import {compositor} from './texture-composite.mjs';
import {brushStamp,visibleProjection} from './texture-brush.mjs';
import {openSurfaceEditor} from './surface-editor.mjs';
import {nodeEditor} from './material-nodes.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {stamp,evictUndo} from './history.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {channels,unwrap,pack,densities,balanceDensity,overlaps,transform,edgeId,paintings,validatePaint,decodePaintLayer} from './uv.mjs';
import {levelsFor} from './multires.mjs';
import {regions} from './regions.mjs';

const el=id=>document.getElementById('uv-'+id);
function surface(size) {
  const c=document.createElement('canvas');
  c.width=c.height=size;
  return c.getContext('2d',{willReadFrequently:true});
}
const gray=n=>'#'+Math.round(n).toString(16).padStart(2,'0').repeat(3);
function dab(ctx,x,y,r,color=el('scalar').hidden?el('color').value:gray(+el('value').value)) {
  const grad=ctx.createRadialGradient(x,y,0,x,y,r);
  grad.addColorStop(0,color);
  grad.addColorStop(+el('hard').value/100,color);
  grad.addColorStop(1,color+'00');
  ctx.fillStyle=grad;
  ctx.fillRect(x-r,y-r,r*2,r*2);
}

// Flatten each intersecting triangle in its own tangent plane. Map the
// circular brush through that plane to reach both sides of UV cuts.
export function project(ctx,g,uv,center,r,size,visible=null,targets=[{ctx}]) {
  const p=g.attributes.position, index=g.index;
  const tri=new T.Triangle(), nearest=new T.Vector3();
  for(let i=0;i<index.count;i+=3) {
    tri.a.fromBufferAttribute(p,index.getX(i));
    tri.b.fromBufferAttribute(p,index.getX(i+1));
    tri.c.fromBufferAttribute(p,index.getX(i+2));
    if(tri.closestPointToPoint(center,nearest).distanceToSquared(center)>r*r) continue;
    if(visible&&!visible(nearest,tri.getNormal(new T.Vector3())))continue;
    const x=tri.b.clone().sub(tri.a), w=x.length();
    if(!w) continue;
    x.normalize();
    const y=tri.getNormal(new T.Vector3()).cross(x);
    const ac=tri.c.clone().sub(tri.a), h=ac.dot(y), d=ac.dot(x);
    if(!h) continue;
    const k=i*2, u=uv[k]*size,v=uv[k+1]*size;
    const a=(uv[k+2]*size-u)/w,b=(uv[k+3]*size-v)/w;
    const c=(uv[k+4]*size-u-a*d)/h,e=(uv[k+5]*size-v-b*d)/h;
    if(Math.abs(a*e-b*c)<1e-10) continue;
    const delta=center.clone().sub(tri.a);
    const radius=Math.sqrt(Math.max(0,r*r-delta.dot(tri.getNormal(new T.Vector3()))**2));
    if(!radius) continue;
    for(const {ctx:dest,color} of targets){
      dest.save();
      try{
        dest.setTransform(a,b,c,e,u,v);
        dest.beginPath();
        dest.moveTo(0,0); dest.lineTo(w,0); dest.lineTo(d,h); dest.closePath();
        dest.clip();
        dab(dest,delta.dot(x),delta.dot(y),radius,color);
      }finally{dest.restore();}
    }
  }
}

export function bindTexture(getView,notify,checkpoint,protectScene) {
  let source,cage;
  el('capture-cage').onclick=()=>{
    const mesh=getView()?.selectedObject;
    if(!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.morphTargetInfluences?.some(Boolean))
      return notify('Select a static outer cage.',true);
    try{
      cage=cageSnapshot(mesh);
      el('cage-status').textContent=(mesh.name||'Cage')+' · '+cage.faces+' cage triangles in this session';
    }catch(error){notify(error.message,true);}
  };
  el('capture').onclick=()=>{
    const mesh=getView()?.selectedObject;
    if(!mesh?.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.morphTargetInfluences?.some(Boolean))
      return notify('Select a static source mesh.',true);
    try{
      source=capture(mesh);
      el('source').textContent=(mesh.name||'Source')+' · '+source.count+' triangles captured';
    }catch(error){notify(error.message,true);}
  };
  el('open').onclick=()=>open();
  return async function prepare(args,verify){
    const view=getView();
    if(view.paint?.drawing||document.getElementById('sg-dialog'))throw Error('Close the shader graph and finish painting first.');
    if(args.mode==='close'){
      view.paint?.close();
      return {ready:false};
    }
    if(view.paint?.summary().ready){
      if(args.mode==='unwrap')throw Error('Keep the current paint. Use the editor to repack existing UVs.');
      return view.paint.summary();
    }
    if(args.mode==='unwrap'&&paintings.has(view.selectedObject.material?.map))
      throw Error('This mesh already has painted layers. Use existing UVs or edit seams in the UV panel.');
    const wasOpen=!!view.paint;
    if(!wasOpen)await open(verify);
    const owner=view.paint;
    if(!owner)throw Error('Select an editable static mesh with one material and at most 30,000 triangles.');
    try{
      verify();
      if(!owner.summary().ready)await owner.prepare(args,verify);
      return owner.summary();
    }catch(error){
      if(!wasOpen&&owner===view.paint)owner.close();
      throw error;
    }
  };
  async function open(authorized){
    const view=getView(), mesh=view?.selectedObject;
    if(view?.paint) return view.paint.close();
    if(!mesh?.isMesh || !mesh.geometry.index || mesh.geometry.index.count>90000 ||
       mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.morphTargetInfluences?.length||
       view.componentMode!=='object'||view.sculptMode||Array.isArray(mesh.material)||
       view.modifierStacks.get(mesh.uuid)?.length||view.riggedMeshes.has(mesh.uuid)||
       layersFor.has(mesh)||levelsFor.has(mesh)||regions.has(mesh.geometry)||mesh.userData.scultaMask?.some(Boolean))
      return notify('First bake any sculpt layers. Use a static single-material mesh in Object mode, up to 30,000 triangles, without modifiers, masks, sets or detail levels.',true);
    view.retopo?.close();
    const map=el('map'), preview=map.getContext('2d');
    const saved=paintings.get(mesh.material.map);
    let size,composite,texture,uv,charts,geometry=mesh.geometry,active=0,selected=0;
    const stacks=new Map(),compose=compositor(surface);
    let channel='map',baseTexture;
    el('channel').disabled=true;
    el('channel').value='map';
    el('studio-status').textContent='';
    el('scan').textContent='';
    el('scalar').hidden=true;
    el('tint').hidden=false;
    el('hint').textContent='';
    let layers=[],seams=[],undo=[],redo=[],stroke=null;
    const contacts=[];
    const abort=new AbortController();
    const listen=(target,name,handler)=>target.addEventListener(name,handler,{signal:abort.signal,capture:true});
    let pending=false,cancelled=false,recipe=saved?.recipe,graph=saved?.graph,photo=saved?.graphPhoto;
    el('graph').disabled=true;
    const readNodes=nodeEditor(recipe,listen,notify);
    el('progress').textContent='';
    el('stop').hidden=true;
    listen(el('stop'),'click',()=>{cancelled=true;});
    const current=()=>layers[active];
    const shown=l=>l?.visible&&(!l.style.group||l.style.groupVisible);
    function close() {
      for(const contact of contacts)contact.cancelAll();
      if(stroke) finish(true);
      abort.abort();
      if(undo.length||redo.length) view.closedPaint=view.paint;
      view.paint=null;
      view.onHistoryChange?.();
      el('panel').hidden=true;
      el('open').textContent='Edit texture';
      el('size').disabled=false;
      preview.clearRect(0,0,map.width,map.height);
    }
    // A graph write owns one history entry regardless of channel count. An
    // absent stack is different from a white or black image on a material.
    function captureBatch(targets){
      const material=mesh.material;
      const batch=targets.map(({name,index})=>{
        const state=stacks.get(name);
        if(!state){
          const field=name.slice(0,-3);
          const original=material[field];
          return {name,index:0,absent:true,texture:material[name],
            factor:field==='emissive'?original.clone():original};
        }
        const i=index??(name===channel?active:state.active);
        if(!state.layers[i])throw Error('Layer changed. Reopen texture editing.');
        return {name,index:i,image:state.layers[i].ctx.getImageData(0,0,size,size)};
      });
      return {batch,graph,photo,recipe,channel,optics:readPhysical(material)};
    }
    function putBatch(record){
      for(const {name,index,image,absent,texture:old,factor} of record.batch){
        if(absent){
          if(channel===name)selectChannel('map');
          const state=stacks.get(name);
          state?.texture.dispose();
          stacks.delete(name);
          mesh.material[name]=old;
          const field=name.slice(0,-3);
          if(field==='emissive')mesh.material.emissive.copy(factor);
          if(field==='roughness'||field==='metalness')mesh.material[field]=factor;
          mesh.material.needsUpdate=true;
        }else{
          if(!stacks.has(name))makeChannel(name);
          selectChannel(name);
          active=index??active;
          current().ctx.putImageData(image,0,0);
          draw();
          encode();
        }
      }
      selectChannel(stacks.has(record.channel)?record.channel:'map');
      if(record.optics){
        const prior=mesh.material;
        const next=physical(prior,record.optics);
        if(prior!==next){
          view.retiredMaterials.add(prior);
          mesh.material=next;
        }
      }
      graph=record.graph;
      photo=record.photo;
      recipe=record.recipe;
      sync();
    }
    function applyBatch(next,maps,png,optics){
      const batch=[];
      for(const [name,pixels] of maps){
        const state=stacks.get(name),index=name===channel?active:state?.active??0;
        if(state&&!shown(state.layers[index]))throw Error('Show the '+name+' destination layer first.');
        batch.push({name,index,image:new ImageData(pixels,size)});
      }
      const before=captureBatch(batch);
      try{putBatch({batch,graph:next,photo:png,recipe,channel:batch[0].name,optics});}
      catch(error){putBatch(before);throw error;}
      stroke={before};
      finish();
    }
    function replay(direction) {
      if (geometry!==mesh.geometry) throw Error('Geometry changed. Reopen texture editing.');
      const [src,dst]=direction==='undo'?[undo,redo]:[redo,undo];
      if (!src.length || stroke) return false;
      const record=src.at(-1);
      if(record.auxKey){
        dst.push(stamp(swapField(record.auxKey,record.prior),record));
        src.pop(); save();
        return true;
      }
      if(record.layout){
        selectChannel(record.channel);
        const inverse=undoStack(layers,record.layout);
        active=record.layout.index;
        dst.push(stamp({channel,layout:inverse},record));
        src.pop();
        sync();save();
        return true;
      }
      if(record.batch){
        if(record.batch.some(t=>t.absent&&stacks.get(t.name)?.layers.length>1))
          throw Error('This graph created a channel that now has extra layers. Keep those layers or restore the earlier project.');
        const inverse=captureBatch(record.batch);
        try{putBatch(record);}
        catch(error){putBatch(inverse);throw error;}
        dst.push(stamp(inverse,record));
        src.pop();
        save();
        return true;
      }
      selectChannel(record.channel??'map');
      active=record.active;
      dst.push(stamp(snapshot(),record));
      current().ctx.putImageData(record.image,0,0);
      recipe=record.recipe;
      graph=record.graph;
      photo=record.photo;
      src.pop();
      sync(); save();
      return true;
    }
    function summary(){
      if(!uv)return {ready:false};
      return {ready:true,channel,size,active,channels:[...stacks.keys()],graph:graph??null,
        tile:pages?.id??null,tiles:pages?.layout.tiles,islands:charts.length,baked:Object.keys(fields),
        layers:layers.map(l=>({style:l.style,visible:l.visible,blend:l.blend??'source-over',opacity:l.opacity,masked:!!l.mask}))};
    }
    function editLayer(args,edit){
      const {action,channel:name=channel,index,patch,assign,marking}=edit;
      const state=stacks.get(name);
      if(!state)throw Error('Channel missing. Apply a graph with this output first.');
      if(index!==undefined&&!state.layers[index])throw Error('Select an existing layer index.');
      const previous=channel,prior=active,old=name===channel?active:state.active;
      try{
        selectChannel(name);
        if(index!==undefined)active=index;
        if(action==='select')return sync();
        if(action==='style')return changeStack({kind:'style',patch},assign);
        if(!marking)return layerCommand(action);
        if(!shown(current()))throw Error('Show the active layer and group first.');
        const mask=action!=='paint';
        stroke={before:mask?startMask():snapshot(),mask};
        const ctx=mask?current().mask:current().ctx;
        ctx.save();
        try{
          if(action==='mask-hide')ctx.globalCompositeOperation='destination-out';
          dab(ctx,args.u*size,args.v*size,args.radius,mask?'#ffffff':args.color);
        }finally{ctx.restore();}
        sync();finish();
      }catch(error){
        if(stroke)finish(true);
        active=old;
        selectChannel(previous);
        active=prior;
        sync();
        throw error;
      }
    }
    async function materialCommand(name,args,granted){
      if(pending||stroke||contacts.some(contact=>contact.active)||document.getElementById('sg-dialog'))throw Error('Finish painting or close the graph editor.');
      if(name==='inspect')return summary();
      if(!uv)throw Error('Choose UVs with sculta_surface_uv.');
      const owner=view.paint;
      function check(){
        granted?.();
        abort.signal.throwIfAborted();
        if(view.paint!==owner||view.selectedObject!==mesh||!owner.valid())
          throw Error('Texture selection changed. Retry the request.');
      }
      pending=true;
      try{
        const tools=await import('./mcp-surface.mjs');
        check();
        if(name==='layer'){
          editLayer(args,tools.layerEdit(args));
          return summary();
        }
        if(name==='roblox')return await tools.surfaceZip(mesh,args,abort.signal,check,view.modelRoot,paintings);
        if(name==='bake'){
          if(['normal','ao','curvature'].includes(args.mode)&&['outside','inside','repair','padding'].some(k=>k in args))
            throw Error('Use ray-normal, position, height or thickness for projection controls.');
          const high=args.source==='self'?mesh:view.modelRoot.getObjectByProperty('uuid',args.source);
          if(!high?.isMesh||high.isSkinnedMesh||high.isInstancedMesh||high.morphTargetInfluences?.some(Boolean)||
             (high!==mesh&&!view.sceneItems.some(item=>item.type==='Mesh'&&item.id===high.uuid)))
            throw Error('Choose a static mesh UUID from sculta_scene or self.');
          const binding=fieldBinding(high);
          const stats=await generate('bake',{...args,source:capture(high),check(){
            check();
            if(!binding.valid())throw Error('Bake source changed.');
          }});
          return {...summary(),stats};
        }
        if(name!=='preview'&&name!=='apply')throw Error('Unknown material operation.');
        return await tools.surfaceGraph(args,{mesh:workMesh(),graph,photo,size,signal:abort.signal,check,
          base:stacks.get('map').composite.canvas,composite:composite.canvas,apply:name==='apply'?applyBatch:null});
      }finally{pending=false;}
    }
    view.paint={close,mesh,summary,materialCommand,
      async prepare(args,verify){
        if(uv||pending||stroke)throw Error('Finish the active paint operation.');
        el('size').value=args.size??'512';
        pending=true;
        try{await start(args.mode==='existing',null,verify);}finally{pending=false;}
      },
      canDab:()=>!!uv&&!pending&&!stroke&&!contacts.some(contact=>contact.active)&&channel==='map'&&shown(current())&&view.paint?.valid(),
      dab:({u,v,radius,color})=>{
        stroke={before:snapshot()};
        try{
          dab(current().ctx,u*size,v*size,radius,color);
          draw();
          finish();
        }catch(error){finish(true);throw error;}
      },
      valid:()=>mesh.geometry===geometry && mesh.material.map===baseTexture && view.modelRoot?.getObjectById(mesh.id)===mesh,
      gestureTool:()=>el('tool').value==='orbit'?null:'texture-'+el('tool').value,
      get activeContact(){return contacts.some(contact=>contact.active);},
      get drawing(){return !!stroke||pending||contacts.some(contact=>contact.active);},history:{scope:'paint',undo,redo,apply:replay}};
    el('open').textContent='Done';
    el('panel').hidden=false;
    el('tool').value='paint';
    el('check').checked=false;
    el('info').textContent='Unwrap a static mesh or use its existing UV map.';
    el('layer').replaceChildren();

    const dataHints={
      'ray-normal':'Cage projection writes the active tangent normal layer.',
      position:'RGB stores world position normalized to the source bounds. Constant axes are mid-gray.',
      height:'Signed displacement along the projection direction. Mid-gray is zero. Scale is stored with the map.',
      thickness:'Inward ray length divided by the source diagonal. Use a closed source.'
    };
    let fields={};
    function checkedFields(input){
      const result={};
      for(const [key,field] of Object.entries(input??{})){
        if(!['position','height','thickness'].includes(key)||typeof field?.png!=='string'||
          !field.png.startsWith('data:image/png;base64,iVBORw0KGgo')||field.png.length>6*(saved?.size??size)**2+2048)
          throw Error('Invalid baked texture.');
        const header=new DataView(Uint8Array.from(atob(field.png.slice(22,54)),c=>c.charCodeAt(0)).buffer);
        if([16,20].some(i=>header.getUint32(i)!==(saved?.size??size)))throw Error('Baked texture dimensions changed.');
        result[key]=field;
      }
      return result;
    }
    function showField(){
      if(abort.signal.aborted)return;
      const mode=el('output').value,field=fields[mode],preview=el('data-preview');
      el('ray-options').hidden=!dataHints[mode];
      el('data-hint').textContent=dataHints[mode]??'';
      preview.hidden=el('save-field').hidden=!field;
      if(field)preview.src=field.png;
      else preview.removeAttribute('src');
    }
    showField();
    listen(el('output'),'change',showField);
    function swapField(key,field){
      const before={auxKey:key,prior:fields[key]};
      fields={...fields};
      if(field)fields[key]=field;
      else delete fields[key];
      showField();
      return before;
    }
    let pages=null;
    el('tiled').hidden=true;
    el('page-status').textContent='';
    const pageNames=['map',...channels];
    function activeData(){
      const data={baked:fields,layers:stacks.get('map').encoded,channels:{},recipe,graph,graphPhoto:photo};
      for(const [name,state] of stacks)if(name!=='map')data.channels[name]=state.encoded;
      return data;
    }
    function initChannels(){
      const previous=channel;
      for(const name of pageNames)if(!stacks.has(name)){
        makeChannel(name);
        selectChannel(name); draw(); encode();
      }
      selectChannel(previous);
    }
    function showPage(){
      const {id,layout}=pages;
      charts=unwrap(geometry,seams,true,size).charts.filter(faces=>layout.faces[faces[0]]===id);
      selected=0;
      uv=activeUV(layout,id);
      el('tiled').hidden=false;
      el('page').replaceChildren(...layout.tiles.map(n=>new Option('Tile '+n,n)));
      el('page').value=id;
      el('page-status').textContent='Editing '+id+' · '+layout.tiles.length+' of 4 tiles · '+size+' px each';
    }
    async function decodePage(data){
      validatePaint({...data,size,seams:[]});
      checkedFields(data.baked);
      const result=new Map();
      for(const name of pageNames){
        const encoded=name==='map'?data.layers:data.channels?.[name];
        if(!encoded)throw Error('Missing UDIM channel '+name);
        const layers=await decode(encoded);
        abort.signal.throwIfAborted();
        result.set(name,{encoded,layers});
      }
      return result;
    }
    async function restorePages(layout,id,others,installAtlas=false){
      if(!layout.tiles.includes(id)||!others||Object.keys(others).length!==layout.tiles.length-1)
        throw Error('Invalid UDIM pages.');
      const atlases=new Map(pageNames.map(name=>[name,surface(extent(size))]));
      const part=surface(size);
      for(const key of layout.tiles)if(key!==id){
        const page=await decodePage(others[key]);
        for(const [name,state] of page){
          part.clearRect(0,0,size,size);
          if(name!=='map'){
            part.fillStyle=stacks.get(name).neutral;
            part.fillRect(0,0,size,size);
          }
          compose(part,state.layers,size);
          blitTile(atlases.get(name),part.canvas,layout,key);
        }
      }
      if(!view.paint?.valid()||geometry!==mesh.geometry)throw Error('Mesh changed during tile loading.');
      if(installAtlas){
        view.installUV(mesh,atlasUV(layout,size));
        geometry=mesh.geometry;
      }
      pages={layout,id,others,atlases};
      for(const [name,state] of stacks){
        blitTile(atlases.get(name),state.composite.canvas,layout,id);
        state.texture.dispose();
        state.texture.image=atlases.get(name).canvas;
        state.texture.needsUpdate=true;
      }
      showPage();
    }
    function resetTileHistory(){
      undo.length=redo.length=0;
      view.onHistoryChange?.();
    }
    async function changePage(action){
      pending=true;
      try{
        if(action==='assign-page'){
          const layout=pages?.layout??tileLayout(uv,size);
          const id=pages?.id??layout.tiles[0],to=+el('page-id').value;
          const next=moveFaces(layout,charts[selected],to);
          if(id===to)throw Error('Choose a different tile.');
          if(!next.tiles.includes(id))throw Error('Leave at least one island on the old tile to keep its paint.');
          const target=activeUV(next,to);
          if(overlaps(target))throw Error('Island overlaps the target UVs. Choose another tile.');
          if(abort.signal.aborted||!view.paint?.valid()||geometry!==mesh.geometry)return;
          initChannels();
          encode();
          const others={...pages?.others};
          if(!others[to])others[to]=structuredClone(activeData());
          await restorePages(next,id,others,true);
          resetTileHistory(); sync(); save();
          el('page').value=to;
        }else if(action==='edit-page'){
          const to=+el('page').value;
          if(!pages||!pages.layout.tiles.includes(to))throw Error('Select a valid tile.');
          if(to===pages.id)return;
          const data=pages.others[to];
          const page=await decodePage(data);
          if(geometry!==mesh.geometry||!view.paint?.valid())throw Error('Mesh changed while loading tile.');
          const others={...pages.others,[pages.id]:activeData()};
          delete others[to];
          pages={...pages,id:to,others};
          for(const [name,state] of page)Object.assign(stacks.get(name),state,{active:0});
          graph=data.graph; photo=data.graphPhoto; recipe=data.recipe;
          fields=checkedFields(data.baked);showField();
          active=0;
          showPage();
          const previous=channel;
          for(const name of pageNames){selectChannel(name);draw();}
          selectChannel(previous);
          resetTileHistory();sync();save();
        }else{
          const split=action==='page-split';
          const bytes=split?await splitGLB(mesh,pages.layout,size,pages.atlases,surface):tiledOBJ(mesh,pages.layout);
          if(bytes.length>25*1024*1024)throw Error('Export exceeds 25 MiB.');
          abort.signal.throwIfAborted();
          window.NativeBridge.saveExport(split?'UDIM-split.glb':'UDIM.obj',split?'model/gltf-binary':'text/plain',bytesToBase64(bytes));
        }
      }finally{pending=false;}
    }
    function workMesh(){
      return pages?pageMesh(mesh,pages.layout,pages.id):mesh;
    }
    el('tile').value='all';
    function tile(){
      const value=el('tile').value;
      if(value==='all') return {x:0,y:0,scale:1};
      const i=Number(value);
      return {x:(i%2)/2,y:Math.floor(i/2)/2,scale:2};
    }
    function draw() {
      if(!uv) return;
      composite.clearRect(0,0,size,size);
      if(channel!=='map'){
        composite.fillStyle=stacks.get(channel).neutral;
        composite.fillRect(0,0,size,size);
      }
      compose(composite,layers,size);
      if(pages)blitTile(pages.atlases.get(channel),composite.canvas,pages.layout,pages.id);
      texture.needsUpdate=true;
      if(abort.signal.aborted) return;
      const crop=tile();
      preview.setTransform(crop.scale,0,0,crop.scale,-crop.x*size*crop.scale,-crop.y*size*crop.scale);
      preview.clearRect(0,0,size,size);
      preview.drawImage(composite.canvas,0,0);
      if(el('check').checked) for(let i=0;i<256;i++) {
        preview.fillStyle=(i+Math.floor(i/16))%2?'#ddd':'#555';
        preview.fillRect(i%16*size/16,Math.floor(i/16)*size/16,size/16,size/16);
      }
      if(!['paint','erase','mask-hide','mask-show'].includes(el('tool').value)||el('check').checked) {
        const marked=new Set(seams);
        for(const [j,faces] of charts.entries()) for(const f of faces) for(let k=0;k<3;k++) {
          const i=f*6+2*k,t=f*6+2*((k+1)%3);
          preview.strokeStyle=marked.size&&marked.has(edgeId(geometry,f,k))?'#ff3355':j===selected?'#ffad13':'#008e87';
          preview.lineWidth=size/320;
          preview.beginPath(); preview.moveTo(uv[i]*size,uv[i+1]*size);
          preview.lineTo(uv[t]*size,uv[t+1]*size); preview.stroke();
        }
      }
      el('info').textContent='Island '+(selected+1)+' / '+charts.length+' · '+seams.length+' seams · '+size+' px · '+(([...stacks.values()].reduce((n,s)=>n+s.layers.length+1,3))*size*size/262144).toFixed(1)+' MiB canvas budget';
    }
    function selectChannel(name){
      const prior=stacks.get(channel);
      prior.active=active;
      if(!abort.signal.aborted) prior.color=el('color').value;
      channel=name;
      const state=stacks.get(name);
      ({layers,active,texture,composite}=state);
      if(abort.signal.aborted) return;
      el('channel').value=name;
      const scalar=['roughnessMap','metalnessMap','aoMap'].includes(name);
      el('scalar').hidden=!scalar;
      el('tint').hidden=scalar;
      el('color').value=state.color;
      el('hint').textContent=scalar?'Linear value · black 0 to white 255':
        name==='normalMap'?'Tangent RGB · flat #8080ff · positive Y':'sRGB color';
    }
    function encode() {
      stacks.get(channel).encoded=layers.map(l=>({
        style:l.style,maskPng:l.mask?.canvas.toDataURL(),visible:l.visible,opacity:l.opacity,blend:l.blend??'source-over',png:l.ctx.canvas.toDataURL()
      }));
    }
    function save() {
      encode();
      const udim=pages?{version:1,layout:pages.layout,id:pages.id,others:pages.others}:undefined;
      paintings.set(baseTexture,{size,seams:[...seams],...activeData(),udim});
      view.hasEdits=true;
      checkpoint();
    }
    function refreshStyles(){
      const s=current().style;
      el('group-options').hidden=!s.group;
      el('links').hidden=channel!=='map';
      el('gen-options').hidden=s.generator==='none';
      el('seed').disabled=!['noise','cells'].includes(s.generator);
      el('color-filters').hidden=!['map','emissiveMap'].includes(channel);
      for(const field of el('stack').querySelectorAll('[data-style]')){
        const k=field.dataset.style;
        if(field.type==='checkbox')field.checked=s[k];
        else field.value=k==='groupOpacity'?s[k]*100:s[k];
      }
    }
    function changeStack(op,assign){
      const entry=stackChange(layers,active,op);
      active=entry.next;
      if(assign)Object.assign(current(),assign);
      try{sync();}
      catch(e){
        undoStack(layers,entry);
        active=entry.index;
        sync();
        throw e;
      }
      stroke={before:{channel,layout:entry}};
      finish();
    }
    function copyCanvas(src){
      const ctx=surface(size);
      if(src)ctx.drawImage(src.canvas??src,0,0);
      return ctx;
    }
    function startMask(){
      const mask=copyCanvas(current().mask);
      if(!current().mask){
        mask.fillStyle='#fff';
        mask.fillRect(0,0,size,size);
      }
      return {channel,layout:stackChange(layers,active,{kind:'mask',mask})};
    }
    function layerCommand(action){
      if(action==='add'||action==='copy-layer'){
        if(layers.length>=(size===1024?3:6))throw Error('Layer memory limit reached at this resolution.');
        const copy=action==='copy-layer',src=current();
        const layer=copy?{...src,ctx:copyCanvas(src.ctx),mask:src.mask&&copyCanvas(src.mask),style:{...src.style}}:
          {ctx:surface(size),visible:true,opacity:1,style:layerSettings()};
        return changeStack({kind:'insert',index:copy?active+1:layers.length,layer});
      }
      if(action==='remove-layer')return changeStack({kind:'remove'});
      if(action==='raise'||action==='lower')return changeStack({kind:'move',to:active+(action==='raise'?1:-1)});
      if(action==='clear-mask')return changeStack({kind:'mask',mask:undefined});
      if(action==='reset-adjust')return changeStack({kind:'style',patch:{brightness:100,contrast:100,saturation:100}});
      return changeStack({kind:action});
    }
    function sync() {
      if(abort.signal.aborted) return draw();
      refreshStyles();
      el('layer').replaceChildren(...layers.map((l,i)=>new Option(
        (l.style.group?'G'+l.style.group+' · ':'')+(l.style.name||'Layer '+(i+1))+(l.mask?' · M':''),i)));
      el('layer').value=active;
      el('visible').checked=current().visible;
      el('blend').value=current().blend??'source-over';
      el('opacity').value=current().opacity*100;
      draw();
    }
    function install(next) {
      el('scan').textContent='';
      if(pages){
        const local=pages.layout.local.map((v,k)=>pages.layout.faces[Math.floor(k/6)]===pages.id?next[k]:v);
        const layout={...pages.layout,local};
        view.installUV(mesh,atlasUV(layout,size));
        pages.layout=layout;
      }else view.installUV(mesh,next);
      geometry=mesh.geometry;
      uv=next;
      draw(); save();
    }
    async function decode(stack){
      return checkGroups(await Promise.all(stack.map(async l=>{
        const image=await decodePaintLayer(l,size);
        const ctx=surface(size);
        ctx.drawImage(image,0,0);
        const style=layerSettings(l.style);
        let mask;
        if(l.maskPng!==undefined){
          if(typeof l.maskPng!=='string'||l.maskPng.length>size*size*6+2048)throw Error('Invalid layer mask.');
          if(!l.maskPng.startsWith('data:image/png;base64,iVBORw0KGgo'))throw Error('Invalid layer mask PNG.');
          const header=new DataView(Uint8Array.from(atob(l.maskPng.slice(22,54)),c=>c.charCodeAt(0)).buffer);
          if(header.getUint32(16)!==size||header.getUint32(20)!==size)throw Error('Layer mask resolution mismatch.');
          const bitmap=await decodePaintLayer({opacity:1,png:l.maskPng},size);
          mask=copyCanvas(bitmap);
        }
        return {ctx,mask,style,visible:!!l.visible,opacity:l.opacity,blend:l.blend??'source-over'};
      })));
    }
    function makeChannel(name,decoded,encoded){
      const material=mesh.material;
      const neutral={roughnessMap:'#ffffff',metalnessMap:'#000000',normalMap:'#8080ff',
        emissiveMap:'#000000',aoMap:'#ffffff'}[name];
      const field=name.slice(0,-3);
      if(!decoded){
        const ctx=surface(size);
        ctx.fillStyle=field==='roughness'||field==='metalness'?gray(material[field]*255):
          field==='emissive'?'#'+material.emissive.getHexString():neutral;
        ctx.fillRect(0,0,size,size);
        const image=material[name]?.image;
        if(image){
          ctx.drawImage(image,0,0,size,size);
          // glTF stores occlusion, roughness and metalness in R, G and B.
          const component={ao:0,roughness:1,metalness:2}[field];
          if(component!==undefined){
            const pixels=ctx.getImageData(0,0,size,size),d=pixels.data;
            const factor=field==='ao'?1:material[field];
            for(let i=0;i<d.length;i+=4) d[i]=d[i+1]=d[i+2]=d[i+component]*factor;
            ctx.putImageData(pixels,0,0);
          }
        }
        decoded=[{ctx,visible:true,opacity:1,style:layerSettings()}];
      }
      const composite=surface(size);
      const texture=encoded&&material[name]?.isCanvasTexture?material[name]:new T.CanvasTexture(composite.canvas);
      texture.image=composite.canvas;
      texture.flipY=false;
      texture.colorSpace=field==='emissive'?T.SRGBColorSpace:T.NoColorSpace;
      if(field==='emissive') material.emissive.set(0xffffff);
      if(field==='roughness'||field==='metalness') material[field]=1;
      material[name]=texture;
      material.needsUpdate=true;
      stacks.set(name,{layers:decoded,encoded,texture,composite,active:0,neutral,
        color:field==='normal'?'#80c0ee':'#ed3856'});
    }
    async function start(existing,data,verify) {
      if(existing&&!geometry.attributes.uv) throw Error('No UVs yet. Choose Unwrap + pack.');
      size=data?.size??Number(el('size').value);
      if(![256,512,1024].includes(size)) throw Error('Invalid map resolution');
      if(data) {
        validatePaint(data);
        fields=checkedFields(data.baked);showField();
        seams=data.seams;
        layers=await decode(data.layers);
        if(abort.signal.aborted) return;
      } else {
        const ctx=surface(size);
        ctx.fillStyle='#'+mesh.material.color.getHexString();
        ctx.fillRect(0,0,size,size);
        if(mesh.material.map?.image) ctx.drawImage(mesh.material.map.image,0,0,size,size);
        layers=[{ctx,visible:true,opacity:1,style:layerSettings()}];
      }
      const restored=[];
      for(const [name,encoded] of Object.entries(data?.channels??{})){
        restored.push([name,await decode(encoded),encoded]);
        if(abort.signal.aborted) return;
      }
      verify?.();
      const layout=unwrap(geometry,seams,existing,size);
      const book=data?.udim;
      if(book){
        if(book.version!==1)throw Error('Unsupported UDIM version.');
        validateLayout(book.layout,layout.uv,size);
      }
      const imported=!book&&existing&&layout.uv.some(v=>!Number.isFinite(v)||v<0||v>1)
        ?tileLayout(layout.uv,size):null;
      charts=layout.charts;
      uv=layout.uv;
      map.width=map.height=size;
      el('size').value=size;
      el('size').disabled=true;
      composite=surface(size);
      const reuse=data&&mesh.material.map?.isCanvasTexture;
      texture=reuse?mesh.material.map:new T.CanvasTexture(composite.canvas);
      texture.image=composite.canvas;
      texture.flipY=false;
      texture.colorSpace=T.SRGBColorSpace;
      const old=mesh.material;
      if(!reuse) {
        mesh.material=old.clone();
        view.retiredMaterials.add(old);
      }
      if(!mesh.material.isMeshStandardMaterial) view.standardMaterials(mesh);
      mesh.material.color.set(0xffffff);
      mesh.material.map=texture;
      mesh.material.needsUpdate=true;
      baseTexture=texture;
      stacks.set('map',{layers,active,texture,composite,encoded:data?.layers,color:el('color').value});
      for(const args of restored){
        makeChannel(...args);
        selectChannel(args[0]);
        draw();
      }
      selectChannel('map');

      const previous=view.closedPaint;
      if(data && previous?.mesh===mesh && previous.valid()) {
        undo.push(...previous.history.undo);
        redo.push(...previous.history.redo);
      }
      view.closedPaint=null;
      if(!existing) install(uv);
      sync();
      if(book||imported){
        initChannels();
        encode();
        if(book)await restorePages(book.layout,book.id,book.others);
        else {
          const [id,...rest]=imported.tiles;
          const others=Object.fromEntries(rest.map(key=>[key,structuredClone(activeData())]));
          await restorePages(imported,id,others,true);
        }
        sync();
      }
      el('channel').disabled=false;
      el('graph').disabled=false;
      view.onHistoryChange?.();
      // The project loader registered the decoded GLB texture. Opening it
      // replaces that texture with a canvas. Carry its editable state across
      // even when the next action is an export, with no intervening stroke.
      if(data)paintings.set(baseTexture,data);
      else save();
    }
    if(saved) {
      try { pending=true; await start(true,saved,authorized); pending=false; }
      catch(error) { close(); if(authorized)throw error; notify(error.message,true); return; }
      if(abort.signal.aborted) return;
    }
    async function generate(action,request){
      const mode=request?.mode??el('output').value;
      const output={'ray-normal':'normalMap',normal:'normalMap',ao:'aoMap',curvature:'roughnessMap'}[mode];
      const baking=action==='bake',projection=baking&&!!dataHints[mode];
      const auxiliary=projection&&!output;
      const frozen=request?.source??source,outer=cage;
      const useCage=!request&&projection&&el('use-cage').checked;
      if(useCage&&!cage)throw Error('Capture an outer cage first.');
      if(baking){
        if(!frozen) throw Error('Capture a detailed mesh first.');
        if(!request&&!auxiliary&&channel!==output) throw Error('Select the destination paint channel shown beside the output.');
        if(overlaps(uv)) throw Error('Resolve UV overlaps before baking.');
      }else if(!['map','emissiveMap'].includes(channel)) throw Error('Select Base color or Emission.');
      if(!request&&!auxiliary&&!shown(current())) throw Error('Show the active layer and group first.');
      pending=true;
      cancelled=false;
      el('stop').hidden=!baking;
      el('progress').textContent=baking?'Baking…':'';
      const next=baking?recipe:readNodes();
      const binding=fieldBinding(mesh);
      function check(){
        request?.check();
        if(abort.signal.aborted||cancelled||geometry!==mesh.geometry||mesh.material.map!==baseTexture||
           !binding.valid()||(!request&&source!==frozen)||(useCage&&cage!==outer))throw Error('Bake cancelled.');
      }
      try{
        const progress=fraction=>{
          check();
          el('progress').textContent='Baking '+Math.round(fraction*100)+'%';
        };
        const options=request?{cage:null,front:(request.outside??10)/100,back:(request.inside??10)/100,
          padding:request.padding??2,repair:request.repair??0,supersample:request.supersample??false,signal:abort.signal}:
          {cage:useCage?outer:null,front:el('outside').valueAsNumber/100,back:el('inside').valueAsNumber/100,
          padding:el('gutter').valueAsNumber,repair:el('fill-miss').valueAsNumber,
          supersample:el('supersample').checked,signal:abort.signal};
        const result=projection?await projectBake(frozen,workMesh(),size,mode,options,progress):null;
        const pixels=result?.pixels??(baking?await bake(frozen,workMesh(),size,mode,progress,options.supersample):pattern(next,size));
        check();
        if(request&&output){
          applyBatch(graph,new Map([[output,pixels]]),photo);
          el('progress').textContent='Baked '+mode+' into '+output;
          return result?.stats;
        }
        let before;
        if(auxiliary){
          const temp=surface(size);
          temp.putImageData(new ImageData(pixels,size),0,0);
          const box=frozen.root.box;
          before=swapField(mode,{png:temp.canvas.toDataURL(),bounds:[box.min.toArray(),box.max.toArray()],
            span:frozen.span,scale:(useCage?1:Math.max(options.front,options.back))*frozen.span,stats:result.stats});
        }else{
          before=snapshot();
          current().ctx.putImageData(new ImageData(pixels,size),0,0);
          recipe=next;
          draw();
        }
        stroke={before};
        finish();
        if(baking)el('progress').textContent=auxiliary?'Baked '+mode+' into project':'Baked into layer '+(active+1);
        if(result){
          const {hits,misses,repaired,padded,skew}=result.stats;
          el('progress').textContent+=' · '+hits+' hit · '+misses+' missed · '+repaired+' repaired · '+padded+' padded · '+skew+' skewed samples';
        }
        return result?.stats;
      }catch(error){
        if(!abort.signal.aborted) el('progress').textContent=error.message;
        throw error;
      }finally{
        pending=false;
        if(!abort.signal.aborted) el('stop').hidden=true;
      }
    }
    listen(el('panel'),'click',async event=>{
      const action=event.target.dataset.uv;
      if(!action||stroke||pending||contacts.some(contact=>contact.active)) return;
      try {
        if(geometry!==mesh.geometry) throw Error('Geometry changed. Reopen texture editing.');
        if(['assign-page','unwrap','correct'].includes(action) || (!uv && action==='existing')) {
          await protectScene();
          if(abort.signal.aborted || geometry!==mesh.geometry || stroke) return;
        }
        if(!uv) {
          if(!['existing','unwrap'].includes(action)) throw Error('Choose UVs first.');
          pending=true;
          try{return await start(action==='existing');}finally{pending=false;}
        }
        if(['assign-page','edit-page','page-split','page-obj'].includes(action))return await changePage(action);
        if(pages&&action==='unwrap')throw Error('Pack individual tiles or edit seams before creating a tile set.');
        if(action==='graph'){
          const owner=view.paint,stamp=paintings.get(baseTexture);
          return openSurfaceEditor({mesh:workMesh(),graph,channel,size,signal:abort.signal,photo,base:stacks.get('map').composite.canvas,
            apply(next,maps,png,optics){
              if(owner!==view.paint||!owner.valid()||pending||stroke||contacts.some(contact=>contact.active)||paintings.get(baseTexture)!==stamp)
                throw Error('Texture changed. Reopen the graph.');
              applyBatch(next,maps,png,optics);
            }});
        }
        if(action==='studio'||action==='studio-parts'){
          pending=true;
          const status=el('studio-status');
          status.textContent='Preparing maps…';
          try{
            const {studioPackage,studioParts}=await import('./surface-roblox.mjs');
            const multi=action==='studio-parts',limit=+el('budget').value;
            const {bytes,info}=multi?await studioParts(view.modelRoot,paintings,limit,abort.signal):
              await studioPackage(mesh,limit,abort.signal);
            abort.signal.throwIfAborted();
            window.NativeBridge.saveExport(multi?'Sculta-Parts.zip':'Sculta-Studio.zip','application/zip',bytesToBase64(bytes));
            status.textContent=(multi?info.parts.length+' parts':info.size+' px · '+info.AlphaMode)+' · '+Math.ceil(bytes.length/1024)+' KiB ready';
          }catch(error){
            if(!abort.signal.aborted)status.textContent=error.message;
          }finally{pending=false;}
          return;
        }
        if(action==='portable'){
          pending=true;
          try{
            const bytes=await portableGLB(mesh);
            abort.signal.throwIfAborted();
            if(bytes.length>25*1024*1024)throw Error('Export exceeds 25 MiB.');
            return window.NativeBridge.saveExport('Material-PBR.glb','model/gltf-binary',bytesToBase64(bytes));
          }finally{pending=false;}
        }
        if(action==='save-field'){
          const mode=el('output').value,field=fields[mode];
          if(!field)throw Error('Bake this data map first.');
          return window.NativeBridge.saveExport(mode+(pages?'.'+pages.id:'')+'.png','image/png',field.png.split(',')[1]);
        }
        if(action==='bake'||action==='generate') return await generate(action);
        if(action==='existing') return;
        if(action==='unwrap') {
          const layout=unwrap(geometry,seams,false,size);
          charts=layout.charts; selected=0;
          return install(layout.uv);
        }
        if(action==='sharp'||action==='clear-seams'){
          seams=action==='sharp'?sharpSeams(geometry,+el('angle').value,seams):[];
          draw(); save(); return;
        }
        if(action==='correct'||action==='quality'){
          if(action==='correct')install(correctUV(geometry,uv,charts,size));
          const r=uvReport(geometry,uv,charts,size);
          el('scan').textContent=(r.coverage*100).toFixed(1)+'% summed area · '+r.overlaps+' overlaps · '+
            r.stretch.toFixed(2)+'× peak stretch · '+r.padding.toFixed(1)+' px border · '+
            r.minDensity.toFixed(1)+'–'+r.maxDensity.toFixed(1)+' px per unit';
          return;
        }
        if(action==='scan'){
          el('scan').textContent='Overlapping triangle pairs · '+overlaps(uv);
          return;
        }
        if(action==='balance') return install(balanceDensity(geometry,uv,charts,size));
        if(action==='density'){
          const values=densities(geometry,uv,charts).map(d=>d*size);
          const avg=values.reduce((n,x)=>n+x,0)/values.length;
          draw();
          for(const [j,faces] of charts.entries()){
            preview.fillStyle=values[j]<avg*.9?'#269dff99':values[j]>avg*1.1?'#ff755099':'#35e7a699';
            for(const f of faces){
              preview.beginPath();
              for(let i=6*f;i<6*f+6;i+=2) preview.lineTo(uv[i]*size,uv[i+1]*size);
              preview.fill();
            }
          }
          el('scan').textContent='Pixels per local unit · '+Math.min(...values).toFixed(1)+'–'+Math.max(...values).toFixed(1)+' · blue low, green within 10% of mean, orange high';
          return;
        }
        if(action==='pack') return install(pack(uv,charts,size));
        if(action==='tile'){
          const {x,y,scale}=tile();
          if(scale===1) throw Error('Choose an atlas quadrant.');
          const part=surface(size/2);
          part.drawImage(composite.canvas,-x*size,-y*size);
          return window.NativeBridge.saveExport(channel+'-tile-'+el('tile').value+'.png','image/png',part.canvas.toDataURL().split(',')[1]);
        }
        if(action==='png') return window.NativeBridge.saveExport((channel==='map'?'base-color':channel)+(pages?'.'+pages.id:'')+'.png','image/png',composite.canvas.toDataURL().split(',')[1]);
        if(action==='add'||event.target.closest('#uv-stack'))return layerCommand(action);
        if(action==='undo'||action==='redo')return view.stepHistory(action,'paint');
        return install(transform(uv,charts[selected],action));
      } catch(error) { notify(error.message,true); }
    });
    listen(el('value'),'input',()=>el('number').value=el('value').value);
    listen(el('panel'),'change',event=>{
      if(!uv) return;
      const id=event.target.id;
      // The new tool cannot retroactively apply to a contact already drawing.
      if(contacts.some(contact=>contact.active))for(const contact of contacts)contact.cancelAll();
      if(stroke||pending){
        el('channel').value=channel;
        return sync();
      }
      if(id==='uv-channel'){
        const name=el('channel').value;
        const fresh=!stacks.has(name);
        if(fresh) makeChannel(name);
        selectChannel(name);
        sync();
        if(fresh) save();
        return;
      }
      if(id==='uv-layer') active=+el('layer').value;
      try{
        const field=event.target,k=field.dataset.style;
        if(k){
          const value=field.type==='checkbox'?field.checked:
            field.type==='number'||field.type==='range'?field.valueAsNumber:field.value;
          return changeStack({kind:'style',patch:{[k]:k==='groupOpacity'?value/100:value}});
        }
        if(id==='uv-opacity'||id==='uv-visible'||id==='uv-blend')
          return changeStack({kind:'metadata'},{blend:el('blend').value,opacity:+el('opacity').value/100,visible:el('visible').checked});
      }catch(error){notify(error.message,true);}
      sync();
    });
    function beginStroke(mask){
      if(mask)return {before:startMask()};
      const fields=channel==='map'?[...el('links').querySelectorAll('[data-link-paint]:checked')]:[];
      if(!fields.length)return {before:snapshot()};
      const targets=[{name:channel,index:active}];
      for(const field of fields){
        const name=field.dataset.linkPaint,state=stacks.get(name),index=state?.active??0;
        if(state&&!shown(state.layers[index]))
          throw Error('Show the destination layer for '+name+' first.');
        const value=el('link-'+name);
        if(!value.checkValidity()||!value.value)throw Error('Check the linked value for '+name+'.');
        targets.push({name,index,color:value.type==='color'?value.value:gray(value.valueAsNumber)});
      }
      const before=captureBatch(targets);
      try{
        for(const t of targets){
          if(!stacks.has(t.name)){
            makeChannel(t.name);
            selectChannel(t.name);
            draw();
          }
          t.ctx=stacks.get(t.name).layers[t.index].ctx;
        }
        selectChannel(before.channel);
        return {before,targets};
      }catch(e){putBatch(before);throw e;}
    }
    function snapshot() { return {channel,active,recipe,graph,photo,image:current().ctx.getImageData(0,0,size,size)}; }
    function finish(cancel=false) {
      if(!stroke) return;
      const {before,targets,mask}=stroke;
      stroke=null;
      if(targets){
        if(cancel)return putBatch(before);
        try{
          for(const {name} of targets.slice(1)){
            selectChannel(name);
            draw();encode();
          }
          selectChannel(before.channel);
          sync();
        }catch(e){putBatch(before);notify(e.message,true);return;}
      }
      if(cancel&&before.layout){undoStack(layers,before.layout);return sync();}
      if(cancel) { layers[before.active].ctx.putImageData(before.image,0,0); draw(); return; }
      if(mask)sync();
      view.recordAction(before);
      undo.push(before);
      // Budget for replay as well. An absent layer can become a full RGBA snapshot.
      const weight=entry=>entry.batch?.length??(!entry.layout?1:
        ['remove','insert'].includes(entry.layout.action.kind)?2:entry.layout.action.kind==='mask'?1:0);
      let retained=undo.reduce((n,entry)=>n+weight(entry),0);
      while(undo.length>1&&(undo.length>32||retained>Math.min(12,2097152/(size*size))))
        retained-=weight(evictUndo(view,undo));
      redo.length=0;
      save();
    }
    function sample(event,target) {
      const box=target.getBoundingClientRect(),tool=el('tool').value;
      let u=(event.clientX-box.left)/box.width,v=(event.clientY-box.top)/box.height,hit;
      if(target===view.canvas) {
        view.raycaster.setFromCamera(new T.Vector2(2*u-1,1-2*v),view.camera);
        hit=view.raycaster.intersectObject(mesh,false)[0];
        if(!hit?.uv){if(stroke)stroke.center=null;return;}
        u=hit.uv.x; v=hit.uv.y;
        if(pages){
          if(pages.layout.faces[hit.faceIndex]!==pages.id){
            if(stroke)stroke.center=stroke.last=null;
            return;
          }
          [u,v]=tileUV(pages.layout,pages.id,size,u,v);
        }
      }
      if(target===map){
        const crop=tile();
        u=crop.x+u/crop.scale;
        v=crop.y+v/crop.scale;
      }
      if(tool==='pick') {
        const rgb=composite.getImageData(u*size,v*size,1,1).data;
        if(!el('scalar').hidden){
          el('number').value=el('value').value=rgb[0];
          return;
        }
        el('color').value='#'+Array.from(rgb.slice(0,3),x=>x.toString(16).padStart(2,'0')).join('');
        return;
      }
      if(tool==='select'||tool==='seam') {
        const p=new T.Vector3(u,v,0);
        let best=.04,edge;
        for(const [j,faces] of charts.entries()) for(const f of faces) {
          const pts=[0,1,2].map(i=>new T.Vector3(uv[6*f+2*i],uv[6*f+2*i+1],0));
          if(tool==='select'&&new T.Triangle(...pts).containsPoint(p)) selected=j;
          if(tool==='seam') for(let k=0;k<3;k++) {
            const line=new T.Line3(pts[k],pts[(k+1)%3]);
            const dist=line.closestPointToPoint(p,true,new T.Vector3()).distanceTo(p);
            if(dist<best) { best=dist; edge=edgeId(geometry,f,k); }
          }
        }
        if(edge) {
          seams=seams.includes(edge)?seams.filter(s=>s!==edge):[...seams,edge];
          save();
        }
        draw(); return;
      }
      if(!stroke) return;
      if(event.target!==target&&stroke.target!==target)return;
      const stamp=brushStamp({radius:+el('radius').value,flow:+el('flow').value,
        pressure:el('pressure').checked,erase:stroke.erase},event);
      const ctx=stroke.mask?current().mask:current().ctx,r=stamp.radius,mirror=el('mirror').checked;
      const spacing=+el('spacing').value/100;
      const targets=stroke.targets??[{ctx}];
      for(const t of targets){
        t.ctx.save();
        t.ctx.globalAlpha=stamp.opacity;
        t.ctx.globalCompositeOperation=stamp.erase?'destination-out':'source-over';
      }
      try{
        if(hit && el('projection').value==='surface') {
          const center=mesh.worldToLocal(hit.point);
          if(!geometry.boundingSphere) geometry.computeBoundingSphere();
          const radius=geometry.boundingSphere.radius*r/256;
          const last=stroke.center??center;
          const steps=Math.max(1,Math.ceil(last.distanceTo(center)/(spacing*radius)));
          const eye=mesh.worldToLocal(view.camera.getWorldPosition(new T.Vector3()));
          const seen=el('front').checked?visibleProjection(geometry,eye):null;
          eye.x=-eye.x;
          const reflected=mirror&&seen?visibleProjection(geometry,eye):null;
          // Large jumps can cross a silhouette. Don't draw a chord through the object.
          for(let i=steps>12?steps:1;i<=steps;i++){
            const point=last.clone().lerp(center,i/steps);
            project(ctx,geometry,uv,point,radius,size,seen,targets);
            if(mirror){point.x*=-1;project(ctx,geometry,uv,point,radius,size,reflected,targets);}
          }
          stroke.center=center;
        } else {
          const x=u*size,y=v*size;
          const [a,b]=hit?[x,y]:stroke.last??[x,y];
          const count=Math.min(512,Math.max(1,Math.ceil(Math.hypot(x-a,y-b)/(spacing*r))));
          for(let i=1;i<=count;i++) {
            const px=a+(x-a)*i/count,py=b+(y-b)*i/count;
            for(const t of targets){
              dab(t.ctx,px,py,r,t.color);
              if(mirror&&Math.abs(px-size*.5)>.01) dab(t.ctx,size-px,py,r,t.color);
            }
          }
          stroke.last=[x,y];
        }
        stroke.touched=true;
      }finally{for(const t of targets)t.ctx.restore();}
      draw();
    }
    // Releasing a pending capture before the first move can suppress the
    // lostpointercapture event. Check ownership before committing, too.
    function cancelContacts(){for(const contact of contacts)contact.cancelAll();}
    listen(window,'blur',e=>{if(e.target===window)cancelContacts();});
    listen(window,'sculta-native-pause',cancelContacts);
    listen(document,'visibilitychange',()=>{if(document.hidden)cancelContacts();});
    for(const target of [map,view.canvas]) {
      let tapped=null;
      const contact=new EditContactGesture({
        canNavigate:target===view.canvas,
        profile:()=>view.resolveEditGestureProfile?.('texture-'+el('tool').value)||{one:'edit',two:'none',speed:1},
        capture:e=>{try{target.setPointerCapture(e.pointerId);return true;}catch{return false;}},
        release:id=>{try{if(target.hasPointerCapture(id))target.releasePointerCapture(id);}catch{}},
        start:event=>{
          const tool=el('tool').value;
          if(['paint','erase','mask-hide','mask-show'].includes(tool)) {
            if(!shown(current()))return notify('Show the active layer and group first.',true);
            const mask=tool.startsWith('mask-');
            stroke={id:event.pointerId,target,mask,...beginStroke(mask),
              erase:mask?tool==='mask-hide':tool==='erase'||(event.pointerType==='pen'&&!!(event.buttons&32))};
            sample(event,target);
          }else tapped={x:event.clientX,y:event.clientY};
        },
        edit:e=>{
          if(stroke)sample(e,target);
          else if(tapped&&Math.hypot(e.clientX-tapped.x,e.clientY-tapped.y)>7)tapped=null;
        },
        finish:(cancel,end)=>{
          if(stroke)finish(cancel||!stroke.touched);
          if(!cancel&&tapped&&end&&Math.hypot(end.clientX-tapped.x,end.clientY-tapped.y)<=7)sample(end,target);
          tapped=null;
        },
        one:(dx,dy,p)=>{view.navigateSculptMidpoint(p.one,dx,dy,p.speed);view.controls.update();},
        two:(a,b,p)=>view.navigateEditPair(a,b,p),
      });
      contacts.push(contact);
      listen(target,'pointerdown',event=>{
        if(!uv||pending||el('tool').value==='orbit')return;
        event.stopImmediatePropagation();
        if(contacts.some(other=>other!==contact&&other.active))return;
        if(geometry!==mesh.geometry||mesh.material.map!==baseTexture){
          close();notify('Mesh or texture changed. Reopen texture editing.',true);return;
        }
        try{contact.down(event);}catch(e){contact.cancelAll();notify(e.message,true);}
      });
      function own(e){
        if(!contact.contacts.has(e.pointerId))return false;
        e.stopImmediatePropagation();
        return true;
      }
      listen(target,'pointermove',e=>{
        if(!own(e))return;
        try{contact.move(e);}catch(error){contact.cancelAll();notify(error.message,true);}
      });
      listen(target,'pointerup',e=>{
        if(!own(e))return;
        try{contact.up(e,!target.hasPointerCapture(e.pointerId));}catch(error){contact.cancelAll();notify(error.message,true);}
      });
      listen(target,'lostpointercapture',e=>{if(own(e))contact.up(e,true);});
      listen(target,'pointercancel',e=>{if(own(e))contact.up(e,true);});
      // Pending captures may disappear before the browser dispatches lostcapture.
      const checkCapture=e=>{if(contact.contacts.has(e.pointerId)&&!target.hasPointerCapture(e.pointerId))contact.up(e,true);};
      listen(window,'pointermove',checkCapture);
      listen(window,'pointerup',checkCapture);
    }
  }
}
