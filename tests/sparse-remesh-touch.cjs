// Mobile-size Chromium test for the opt-in sparse worker and source restoration.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright-core');
const assets=path.resolve(__dirname,'../app/src/main/assets');
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm'};
const server=http.createServer((req,res)=>{
 const p=path.join(assets,req.url==='/'?'index.html':req.url);
 if(!p.startsWith(assets+path.sep)||!fs.existsSync(p))return res.writeHead(404).end();
 res.setHeader('content-type',mime[path.extname(p)]??'application/octet-stream');
 fs.createReadStream(p).pipe(res);
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const executablePath=process.env.CHROMIUM_EXECUTABLE_PATH??await require('@sparticuz/chromium').executablePath();
 const b=await chromium.launch({executablePath,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
 try{
  const page=await b.newPage({hasTouch:true,viewport:{width:390,height:844}});
  page.setDefaultTimeout(12000);
  const probeTransfer=process.env.SCULTA_REMESH_TRANSFER==='1';
  if(probeTransfer)await page.addInitScript(()=>{
   window.remeshTransfer=[];
   const RealWorker=window.Worker;
   window.Worker=class extends RealWorker{
    constructor(url,options){super(url,options);this.remesher=String(url).endsWith('/remesh-worker.mjs');}
    postMessage(data,transfer){
     const result=super.postMessage(data,transfer);
     if(this.remesher&&data?.parts){
      const part=data.parts[0];
      remeshTransfer.push({positions:part.positions.byteLength,indices:part.indices.byteLength,
       mask:part.mask?.byteLength,colors:part.colors?.byteLength,uv:part.uv?.byteLength});
     }
     return result;
    }
   };
  });
  if(process.env.SCULTA_SPARSE_SHARD_TRANSFER==='1'||process.env.SCULTA_SPARSE_SHARD_CANCEL==='1')await page.addInitScript(()=>{
   const Native=window.Worker;window.qaShardTransfers=[];window.qaHeldSigners=[];
   window.Worker=class extends Native{
    constructor(url,options){
     super(url,options);
     this.qaSign=String(url).endsWith('/sparse-sign-worker.mjs');
    }
    postMessage(data,transfer){
     if(this.qaSign){
      if(window.qaHoldSigning){
       qaHeldSigners.push(this);
       if(qaHeldSigners.length===2)queueMicrotask(()=>document.querySelector('#remesh-cancel').click());
       return;
      }
      const size=data.triangles.byteLength,owned=transfer.includes(data.triangles.buffer);
      const result=super.postMessage(data,transfer);
      qaShardTransfers.push({size,operation:data.settings.operation??"sign",blocks:data.blocks.length,owned,detached:data.triangles.byteLength===0});
      return result;
     }
     return super.postMessage(data,transfer);
    }
    terminate(){this.qaTerminated=true;super.terminate();}
   };
  });
  if(process.env.SCULTA_SPARSE_MESSAGE_ERROR==='1')await page.addInitScript(()=>{
   const Native=window.Worker;
   window.Worker=class extends Native{
    constructor(url,options){
     super(url,options);
     if(String(url).endsWith('/remesh-worker.mjs')){
      (window.qaPreviewWorkers??=[]).push(this);
     }
    }
    terminate(){this.qaTerminated=true;super.terminate();}
   };
  });
  if(process.env.SCULTA_PARALLEL_DEBUG)page.on('console',message=>console.log(message.text()));
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.locator('.scene-item').first().waitFor();
  const probeParallel=process.env.SCULTA_SPARSE_PARALLEL==='1',complex=probeParallel||process.env.SCULTA_SPARSE_COMPLEX==='1';
  const secondary=process.env.SCULTA_SPARSE_UV1==='1',pbr=process.env.SCULTA_SPARSE_PBR==='1';
  const scanline=process.env.SCULTA_SPARSE_SCANLINE==='1';
  await page.evaluate(async ({subdivisions,secondary,pbr,saveSource})=>{
   const T=await import('/vendor/three/build/three.module.js');
   const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
   const {ScultaViewport}=await import('/js/viewport.mjs');
   const old=ScultaViewport.prototype.setSculptMode;
   ScultaViewport.prototype.setSculptMode=function(...a){window.qaView=this;return old.apply(this,a);};
   const apply=ScultaViewport.prototype.applyRemesh;
   ScultaViewport.prototype.applyRemesh=function(job,result){
    window.qaParallelNormals=result.parallelNormals;
    window.remeshSigning={mode:result.signMode,axis:result.scanAxis,rays:result.rayTriangleTests,winding:result.windingEvaluations,alternate:result.alternateQueries};
    window.remeshProjection=result.projectionStats;
    window.remeshFieldStorage=result.fieldStorage;
    window.remeshHierarchy=result.hierarchicalStats;
    const telem=window.remeshRenderWork={workerIndex:result.indices.constructor.name,
     workerNormals:result.normals?.length===result.positions.length,workerBounds:!!result.renderBounds,mainCalls:0};
    const names=['computeVertexNormals','computeBoundingBox','computeBoundingSphere'];
    const old=names.map(name=>T.BufferGeometry.prototype[name]);
    names.forEach((name,i)=>{
     T.BufferGeometry.prototype[name]=function(...args){
      if(this.attributes.position?.array===result.positions)telem.mainCalls++;
      return old[i].apply(this,args);
     };
    });
    try{return apply.call(this,job,result);}finally{names.forEach((name,i)=>T.BufferGeometry.prototype[name]=old[i]);}
   };
   const g=new T.BoxGeometry(2,2,2,subdivisions,subdivisions,subdivisions),p=g.attributes.position, colors=new Float32Array(p.count*4);
   for(let i=0;i<p.count;i++)colors.set([(p.getX(i)+1)/2,(p.getY(i)+1)/2,.25,.25+.25*(p.getZ(i)+1)],4*i);
   g.setAttribute('color',new T.BufferAttribute(colors,4));
   const atlas=document.createElement('canvas');atlas.width=48;atlas.height=8;
   const ctx=atlas.getContext('2d'),hues=['#ee546e','#ad82ff','#528af2','#2da587','#f0bd3b','#fb8d45'];
   for(let side=0;side<6;side++){
    ctx.fillStyle=hues[side];ctx.fillRect(side*8,0,8,8);
    ctx.fillStyle='#242124';ctx.fillRect(side*8,0,3,3);
   }
   const map=new T.CanvasTexture(atlas);map.colorSpace=T.SRGBColorSpace;
   const uv=secondary?g.attributes.uv.clone():g.attributes.uv;
   if(secondary){g.setAttribute('uv1',uv);map.channel=1;}
   for(let i=0;i<uv.count;i++)uv.setX(i,(Math.floor(i/(subdivisions+1)**2)+.08+.84*uv.getX(i))/6);
   const canvasMap=(color,channel)=>{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
    const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,8,8);
    const texture=new T.CanvasTexture(canvas);texture.channel=channel;return texture;
   };
   const surface={color:'#746c58',vertexColors:true,transparent:true,map};
   if(pbr){
    surface.normalMap=canvasMap('#8080ff',0);
    surface.metalnessMap=surface.roughnessMap=canvasMap('#80cc88',secondary?1:0);
    surface.roughness=.66;surface.metalness=.42;
    surface.emissiveMap=canvasMap('#ff7030',0);
    surface.emissive='#2d1304';
   }
   const mesh=new T.Mesh(g,new T.MeshStandardMaterial(surface));
   mesh.name='SparseBox';
   const data=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
   const base64=btoa(String.fromCharCode(...data));
   if(saveSource)window.sparseSourceGlb=base64;
   await onNativeImport('Sparse-box.glb','model/gltf-binary',base64);
  },{subdivisions:complex?4:1,secondary,pbr,saveSource:!!process.env.SCULTA_SPARSE_SOURCE_PATH});
  if(process.env.SCULTA_SPARSE_SOURCE_PATH)fs.writeFileSync(process.env.SCULTA_SPARSE_SOURCE_PATH,
   Buffer.from(await page.evaluate(()=>window.sparseSourceGlb),'base64'));
  await page.tap('#run-button');
  await page.locator('.scene-item').filter({hasText:'SparseBox'}).first().tap();
  await page.selectOption('#workspace','sculpt');await page.tap('#sculpt-mode-toggle');
  if(process.env.SCULTA_DENSE_HISTORY==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const mesh=qaView.selectedObject,g=mesh.geometry=new T.PlaneGeometry(2,2,320,320);
    const p=g.attributes.position,id=50000;
    const before=p.array.slice(id*3,id*3+3);
    p.setZ(id,.125);g.computeVertexNormals();
    const after=p.array.slice(id*3,id*3+3);
    qaView.recordSculptEdit({mesh,vertexIndices:new Uint32Array([id]),before,after});
    window.qaUploads=[];
    const gl=qaView.renderer.getContext(),upload=gl.bufferSubData.bind(gl);
    gl.bufferSubData=(target,offset,data,...rest)=>{
     if(data===p.array)qaUploads.push([offset,rest[1]??data.length]);
     return upload(target,offset,data,...rest);
    };
   });
   for(const action of ['undo','redo','undo']){
    await page.tap('#'+action+'-button');
    await page.waitForFunction(z=>qaView.selectedObject.geometry.attributes.position.getZ(50000)===z,action==='redo'?.125:0);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
   }
   const uploads=await page.evaluate(()=>qaUploads);
   assert.deepEqual(uploads.slice(-2),[[600000,3],[600000,3]]);
   console.log('PASS dense history WebGL position uploads',uploads);
   return;
  }
  await page.evaluate(()=>{
   const v=qaView,p=v.selectedObject.geometry.attributes.position;
   v.replaceMask(Float32Array.from({length:p.count},(_,i)=>(p.getX(i)+1)/2));
   window.NativeBridge={saveExport:(name,mime,bytes)=>window.snapshot=bytes};
  });
  const read=()=>page.evaluate(()=>{
   const m=qaView.selectedObject,g=m.geometry;
   return {p:Array.from(g.attributes.position.array),idx:Array.from(g.index.array),
    mask:Array.from(m.userData.scultaMask??[]),color:m.material.color.getHexString(),colors:Array.from(g.attributes.color?.array??[]),
    channels:g.attributes.color?.itemSize??0,vertexColors:m.material.vertexColors,transparent:m.material.transparent,
    textured:!!m.material.map,channel:m.material.map?.channel??null,normalChannel:m.material.normalMap?.channel??null,
    roughChannel:m.material.roughnessMap?.channel??null,emissiveChannel:m.material.emissiveMap?.channel??null,
    roughness:m.material.roughness,metalness:m.material.metalness,emissive:m.material.emissive.getHexString(),
    uv:Array.from(g.attributes[m.material.map?.channel===1?'uv1':'uv']?.array??[]),
    otherUv:Array.from(g.attributes[m.material.map?.channel===1?'uv':'uv1']?.array??[])};

  });
  const waitSnapshot=async()=>{
   for(let i=0;i<100;i++){
    const bytes=await page.evaluate(()=>window.snapshot??null);
    if(bytes)return bytes;
    await new Promise(r=>setTimeout(r,50));
   }
   throw Error('No export snapshot arrived.');
  };
  if(process.env.SCULTA_REMESH_STALE_GEOMETRY==='1'){
   const baseline=await read(),history=await page.evaluate(()=>qaView.editHistory.length);
   await page.tap('#remesh-open');await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-sign-mode','scanline');await page.selectOption('#remesh-density','16');
   const preview=page.locator('#remesh-result').filter({hasText:/Watertight/});
   for(const field of ['positions','indices']){
    await page.tap('#remesh-preview');await preview.waitFor();
    const version=await page.evaluate(field=>{
     const g=qaView.selectedObject.geometry,attr=field==='positions'?g.attributes.position:g.index;
     const value=attr.array[0],version=attr.version;
     window.qaUndoRawRemeshEdit=()=>{attr.array[0]=value;};
     attr.array[0]=field==='positions'?value+.02:attr.array[1];
     return {before:version,after:attr.version};
    },field);
    assert.equal(version.before,version.after);
    const edited=await read();assert.notDeepEqual(edited,baseline);
    await page.tap('#remesh-apply');
    const error=field==='positions'?/positions changed.*unchanged/i:/triangle indices changed.*unchanged/i;
    await page.locator('#remesh-result').filter({hasText:error}).waitFor();
    assert.deepEqual(await read(),edited);
    assert.equal(await page.evaluate(()=>qaView.editHistory.length),history);
    await page.evaluate(()=>qaUndoRawRemeshEdit());
    assert.deepEqual(await read(),baseline);
   }
   await page.tap('#remesh-preview');await preview.waitFor();
   await page.tap('#remesh-apply');await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   assert.notDeepEqual(await read(),baseline);
   await page.tap('#undo-button');assert.deepEqual(await read(),baseline);
   assert.deepEqual(errors,[]);
   console.log('PASS transferred remesh snapshots refuse unversioned position and index edits before Apply');
   return;
  }
  if(process.env.SCULTA_SPARSE_UNTEXTURED_PBR==='1'){
   await page.evaluate(()=>{
    const m=qaView.selectedObject.material;
    for(const key of ['map','normalMap','roughnessMap','metalnessMap','emissiveMap','aoMap','alphaMap'])m[key]=null;
    m.roughness=.38;m.metalness=.55;m.emissive.set('#492717');m.needsUpdate=true;
   });
   const original=await read();
   await page.tap('#remesh-open');await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-sign-mode','scanline');await page.selectOption('#remesh-density','16');
   await page.tap('#remesh-preview');await page.locator('#remesh-result').filter({hasText:/Watertight/}).waitFor();
   if(process.env.SCULTA_SPARSE_STALE_MATERIAL==='1'){
    await page.evaluate(()=>{qaView.selectedObject.material.roughness=.16;});
    const edited=await read();
    await page.tap('#remesh-apply');
    await page.locator('#remesh-result').filter({hasText:/material settings changed.*unchanged/i}).waitFor({timeout:2500});
    assert.deepEqual(await read(),edited);
    await page.evaluate(()=>{qaView.selectedObject.material.roughness=.38;});
    await page.tap('#remesh-preview');await page.locator('#remesh-result').filter({hasText:/Watertight/}).waitFor();
   }
   await page.tap('#remesh-apply');await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const result=await read();
   assert.notDeepEqual(result.idx,original.idx);
   for(const key of ['color','roughness','metalness','emissive','transparent','vertexColors'])assert.equal(result[key],original[key],key);
   assert.equal(result.textured,false);
   await page.tap('#undo-button');assert.deepEqual(await read(),original);
   await page.tap('#redo-button');assert.deepEqual(await read(),result);
   await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');await waitSnapshot();
   await page.evaluate(()=>onNativeImport('Sparse-plain-PBR.scultaproject','',snapshot));
   const reopened=await read();
   for(const key of ['color','roughness','metalness','emissive','transparent','vertexColors'])
    if(typeof result[key]==='number')assert.ok(Math.abs(result[key]-reopened[key])<1e-7,key);
    else assert.equal(result[key],reopened[key],key);
   if(process.env.SCULTA_SPARSE_EXPORT_PATH){
    await page.evaluate(()=>{window.snapshot=null;});
    await page.selectOption('#export-format','glb');await page.tap('#export-button');
    fs.writeFileSync(process.env.SCULTA_SPARSE_EXPORT_PATH,Buffer.from(await waitSnapshot(),'base64'));
   }
   assert.deepEqual(errors,[]);
   console.log('PASS untextured material preserves PBR values through Sparse apply, undo, redo and reopen');
   return;
  }
  if(process.env.SCULTA_SPARSE_MESSAGE_ERROR==='1'){
   const original=await read(),history=await page.evaluate(()=>qaView.editHistory.length);
   await page.tap('#remesh-open');await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-sign-mode','scanline');await page.selectOption('#remesh-density','16');
   await page.evaluate(()=>{
    document.querySelector('#remesh-preview').click();
    const task=qaPreviewWorkers.at(-1);task.dispatchEvent(new MessageEvent('messageerror'));
   });
   await page.locator('#remesh-result').filter({hasText:/worker data could not be read.*unchanged/i}).waitFor({timeout:2000});
   assert.deepEqual(await read(),original);
   assert.equal(await page.evaluate(()=>qaView.editHistory.length),history);
   assert.equal(await page.evaluate(()=>qaPreviewWorkers[0].qaTerminated),true);
   await page.evaluate(()=>{
    document.querySelector('#remesh-preview').click();
    qaPreviewWorkers[0].dispatchEvent(new MessageEvent('messageerror'));
    qaPreviewWorkers[0].dispatchEvent(new MessageEvent('message',{data:{error:'Stale worker'}}));
   });
   await page.locator('#remesh-result').filter({hasText:/Watertight/}).waitFor();
   await page.tap('#remesh-apply');await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   assert.notDeepEqual(await read(),original);
   await page.tap('#undo-button');assert.deepEqual(await read(),original);
   assert.deepEqual(errors,[]);
   console.log('PASS unreadable preview terminates immediately, ignores stale events, and clean retry undoes');
   return;
  }
  if(process.env.SCULTA_SPARSE_BAD_RENDER_BOUNDS==='1'||process.env.SCULTA_SPARSE_BAD_MASK==='1'){
   const badMask=process.env.SCULTA_SPARSE_BAD_MASK==='1';
   const original=await read();
   const history=await page.evaluate(()=>qaView.editHistory.length);
   await page.evaluate(badMask=>{
    const view=qaView,apply=view.applyRemesh;
    view.applyRemesh=function(job,result){
     view.applyRemesh=apply;
     return apply.call(this,job,badMask?{...result,mask:Float32Array.of(NaN)}:{...result,renderBounds:{...result.renderBounds,radius:0}});
    };
   },badMask);
   await page.tap('#remesh-open');await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-sign-mode','scanline');await page.selectOption('#remesh-density','16');
   await page.tap('#remesh-preview');await page.locator('#remesh-result').filter({hasText:/Watertight/}).waitFor();
   await page.tap('#remesh-apply');
   await page.locator('#remesh-result').filter({hasText:badMask?/invalid sculpt mask.*unchanged/i:/invalid render bounds.*unchanged/i}).waitFor();
   assert.deepEqual(await read(),original);
   assert.equal(await page.evaluate(()=>qaView.editHistory.length),history);
   await page.tap('#remesh-preview');await page.locator('#remesh-result').filter({hasText:/Watertight/}).waitFor();
   await page.tap('#remesh-apply');await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const result=await read();assert.notDeepEqual(result,original);
   await page.tap('#undo-button');assert.deepEqual(await read(),original);
   await page.tap('#redo-button');assert.deepEqual(await read(),result);
   assert.deepEqual(errors,[]);
   console.log('PASS malformed Sparse '+(badMask?'mask':'render bounds')+' refused atomically; clean retry undoes exactly');
   return;
  }
  if(process.env.SCULTA_SPARSE_UV_ISLAND==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const g=new T.BoxGeometry(2,2,2,8,8,8),index=g.index.array;
    const positions=[...g.attributes.position.array],uv=[...g.attributes.uv.array];
    for(let j=102;j<105;j++){
     const id=index[j];index[j]=positions.length/3;
     positions.push(...positions.slice(id*3,id*3+3));uv.push(uv[id*2]+2,uv[id*2+1]);
    }
    g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    g.deleteAttribute('normal');g.computeVertexNormals();
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    g.setAttribute('uv1',new T.Float32BufferAttribute(uv.map((v,i)=>i%2?v:1-v),2));
    const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
    const context=canvas.getContext('2d');context.fillStyle='#366679';context.fillRect(0,0,8,8);
    const map=new T.CanvasTexture(canvas);map.channel=1;
    const source=new T.Mesh(g,new T.MeshStandardMaterial({map}));source.name='TinyUvIsland';
    const data=new Uint8Array(await new GLTFExporter().parseAsync(source,{binary:true}));
    await onNativeImport('TinyUvIsland.glb','model/gltf-binary',btoa(Array.from(data,b=>String.fromCharCode(b)).join('')));
   });
   await page.tap('#run-button');await page.locator('.scene-item').filter({hasText:'TinyUvIsland'}).tap();
   await page.tap('#sculpt-mode-toggle');
   const original=await read();assert.equal(original.channel,1);
   await page.tap('#remesh-open');await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-sign-mode','scanline');
   await page.selectOption('#remesh-density','16');await page.check('#remesh-mixed-cells');
   if(process.env.SCULTA_SPARSE_UV_ISLAND_HIERARCHICAL==='1')await page.check('#remesh-hierarchical');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/kept near attribute boundaries.*Watertight/}).waitFor();
   await page.tap('#remesh-apply');await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const result=await read();
   assert.ok(result.idx.length/3<3072);
   if(process.env.SCULTA_SPARSE_UV_ISLAND_HIERARCHICAL==='1'){
    const stats=await page.evaluate(()=>remeshHierarchy);
    assert.ok(stats?.candidateCells>0&&stats.candidateCellBytes>0,JSON.stringify(stats));
   }
   assert.ok(result.otherUv.some((v,i)=>i%2===0&&v>1.5)&&result.uv.some((v,i)=>i%2===0&&v<-.5));
   await page.tap('#undo-button');assert.deepEqual(await read(),original);
   await page.tap('#redo-button');assert.deepEqual(await read(),result);
   await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');await waitSnapshot();
   await page.evaluate(()=>onNativeImport('Tiny-UV-island.scultaproject','',snapshot));
   assert.deepEqual(await read(),result);
   if(process.env.SCULTA_SPARSE_EXPORT_PATH){
    await page.evaluate(()=>{window.snapshot=null;});
    await page.selectOption('#export-format','glb');await page.tap('#export-button');
    fs.writeFileSync(process.env.SCULTA_SPARSE_EXPORT_PATH,Buffer.from(await waitSnapshot(),'base64'));
   }
   assert.deepEqual(errors,[]);
   console.log('PASS mixed Sparse keeps a tiny independent UV island in both maps',result.idx.length/3);
   return;
  }
  if(process.env.SCULTA_SPARSE_SMALL_FACE_SET==='1'||process.env.SCULTA_SPARSE_FACE_MATERIAL_PAIR==='1'||process.env.SCULTA_SPARSE_KEEP_BOUNDARIES==='1'){
   const guarded=process.env.SCULTA_SPARSE_KEEP_BOUNDARIES==='1';
   const paired=guarded||process.env.SCULTA_SPARSE_FACE_MATERIAL_PAIR==='1';
   const side=guarded?8:12;
   await page.evaluate(async side=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const g=new T.BoxGeometry(2,2,2,side,side,side);
    const source=new T.Mesh(g,new T.MeshStandardMaterial());
    source.name='FaceSetBox';
    const packed=new Uint8Array(await new GLTFExporter().parseAsync(source,{binary:true}));
    await onNativeImport('FaceSetBox.glb','model/gltf-binary',btoa(Array.from(packed,v=>String.fromCharCode(v)).join('')));
   },side);
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'FaceSetBox'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   await page.evaluate(async ({paired,guarded,side})=>{
    const {regions}=await import('/js/regions.mjs');
    const g=qaView.selectedObject.geometry,ids=new Uint8Array(g.index.count/3).fill(2);
    ids[guarded?34:98]=17;
    if(paired){
     const oneSide=side*side*2;
     ids.fill(17,oneSide,2*oneSide);
     const m=qaView.selectedObject,list=m.material.clone();
     list.color.set('#4a8c87'); m.material=[m.material,list];
     g.clearGroups();g.addGroup(0,oneSide*3,0);g.addGroup(oneSide*3,g.index.count-oneSide*3,1);
    }
    if(guarded){
     const T=await import('/vendor/three/build/three.module.js');
     const count=g.attributes.position.count,colors=new Float32Array(4*count);
     for(let i=0;i<count;i++)colors.set([i===121?1:0,.45,.65,i===202?0:1],i*4);
     g.setAttribute('color',new T.BufferAttribute(colors,4));
     for(const material of qaView.selectedObject.material)material.vertexColors=true;
     qaView.replaceMask(Float32Array.from({length:count},(_,i)=>i===40?1:0));
    }
    regions.set(g,{ids,selected:17,hidden:new Set(),only:false});
    window.readFaceSets=()=>{
     const m=qaView.selectedObject,g=m.geometry,state=regions.get(g),groups=g.groups.map(x=>({...x}));
     return {p:Array.from(g.attributes.position.array),idx:Array.from(g.index.array),ids:Array.from(state.ids),groups,mask:Array.from(m.userData.scultaMask??[]),colors:Array.from(g.attributes.color?.array??[])};
    };
   },{paired,guarded,side});
   const capture=()=>page.evaluate(()=>readFaceSets());
   const pairs=state=>new Set(state.groups.flatMap(({start,count,materialIndex})=>
    state.ids.slice(start/3,(start+count)/3).map(label=>label+':'+materialIndex)));
   const original=await capture();
   await page.tap('#remesh-open');await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-sign-mode','scanline');
   await page.selectOption('#remesh-density','16');await page.check('#remesh-mixed-cells');
   await page.tap('#remesh-preview');
   if(guarded){
    await page.locator('#remesh-result').filter({hasText:/[1-9]\d* kept near attribute boundaries.*Watertight/}).waitFor();
   }else{
    await page.locator('#remesh-result').filter({hasText:paired?/changed a face set and material pairing.*unchanged/i:/lost a face set.*unchanged/i}).waitFor();
    assert.ok(await page.locator('#remesh-apply').isHidden());
    assert.deepEqual(await capture(),original);
    await page.selectOption('#remesh-density','24');
    await page.tap('#remesh-preview');await page.locator('#remesh-result').filter({hasText:/Watertight/}).waitFor();
   }
   await page.tap('#remesh-apply');await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const edited=await capture();assert.deepEqual(new Set(edited.ids),new Set([2,17]));
   if(paired)assert.deepEqual(pairs(edited),pairs(original));
   if(guarded){
    assert.ok(Math.max(...edited.mask)>.7);
    assert.ok(edited.colors.some((v,i)=>i%4===0&&v>.7));
    assert.ok(edited.colors.some((v,i)=>i%4===3&&v<.3));
   }
   await page.tap('#undo-button');assert.deepEqual(await capture(),original);
   await page.tap('#redo-button');assert.deepEqual(await capture(),edited);
   await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');await waitSnapshot();
   await page.evaluate(()=>onNativeImport('Sparse-face-sets.scultaproject','',snapshot));
   assert.deepEqual(await capture(),edited);
   assert.deepEqual(errors,[]);
   if(guarded){assert.ok(edited.idx.length/3<3072);console.log('PASS local fine cells keep all material and face-set pairs at 16 cells',edited.idx.length/3);}
   else console.log('PASS '+(paired?'face-set material pairs':'small face set')+': atomic refusal at 16 cells; retained at 24 with exact history and reopen');
   return;
  }
  if(process.env.SCULTA_SPARSE_MIXED_CELLS==='1'||process.env.SCULTA_SPARSE_HIERARCHICAL==='1'){
   if(process.env.SCULTA_SPARSE_RECON_PROGRESS==='1')await page.evaluate(()=>{
    window.reconProgressLabels=[];
    const element=document.querySelector('#remesh-result');
    new MutationObserver(()=>reconProgressLabels.push(element.textContent)).observe(element,{childList:true,subtree:true,characterData:true});
   });
   if(process.env.SCULTA_SPARSE_HIER_PROGRESS==='1')await page.evaluate(()=>{
    window.hierProgressLabels=[];
    const element=document.querySelector('#remesh-result');
    new MutationObserver(()=>hierProgressLabels.push(element.textContent)).observe(element,{childList:true,subtree:true,characterData:true});
   });
   const hierarchical=process.env.SCULTA_SPARSE_HIERARCHICAL==='1';
   const combined=hierarchical&&process.env.SCULTA_SPARSE_MIXED_CELLS==='1';
   const toggle=hierarchical?'#remesh-hierarchical':'#remesh-mixed-cells';
   const keepTexture=process.env.SCULTA_SPARSE_HIERARCHICAL_TEXTURE==='1';
   if(!keepTexture)await page.evaluate(()=>{qaView.selectedObject.material.map=null;qaView.selectedObject.material.needsUpdate=true;});
   const original=await read();
   await page.tap('#remesh-open');
   assert.equal(await page.locator(toggle+'-row').isVisible(),false);
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-density','16');
   await page.check(toggle);
   if(combined)await page.check('#remesh-mixed-cells');
   await page.check('#remesh-adaptive');
   await page.locator('#remesh-result').filter({hasText:/not a combination|cannot combine/i}).waitFor();
   await page.uncheck('#remesh-adaptive');
   const cancelDuringReconstruction=process.env.SCULTA_SPARSE_RECON_CANCEL==='1';
   if(process.env.SCULTA_SPARSE_HIER_CANCEL==='1'||cancelDuringReconstruction){
    assert.equal(hierarchical,true,'Cancellation fixture requires hierarchical sampling.');
    const history=await page.evaluate(()=>qaView.editHistory.length);
    await page.evaluate(reconstruction=>{
     window.hierCancelLabel=null;
     const element=document.querySelector('#remesh-result');
     const expected=reconstruction?/Building surface.*grid cells processed/:/[1-9]\d* blocks checked/;
     const observe=new MutationObserver(()=>{
      if(!expected.test(element.textContent))return;
      window.hierCancelLabel=element.textContent;
      observe.disconnect();document.querySelector('#remesh-cancel').click();
     });
     observe.observe(element,{childList:true,subtree:true,characterData:true});
     document.querySelector('#remesh-preview').click();
    },cancelDuringReconstruction);
    await page.locator('#remesh-dialog').waitFor({state:'hidden'});
    assert.match(await page.evaluate(()=>hierCancelLabel),
     cancelDuringReconstruction?/Building surface.*grid cells processed/:/Sampling triangles.*blocks checked/);
    assert.deepEqual(await read(),original);
    assert.equal(await page.evaluate(()=>qaView.editHistory.length),history);
    await page.tap('#remesh-open');await page.selectOption('#remesh-method','sparse');
    await page.selectOption('#remesh-density','16');await page.check(toggle);
    if(combined)await page.check('#remesh-mixed-cells');
    if(cancelDuringReconstruction)await page.evaluate(()=>{window.reconProgressLabels=[];});
    console.log('PASS cancelled a real hierarchical worker during '+(cancelDuringReconstruction?'surface extraction':'block traversal')+' without touching the scene');
   }
   await page.tap('#remesh-preview');
   const preview=page.locator('#remesh-result').filter({hasText:hierarchical?/Hierarchical field: [1-9]\d* signed samples.*Watertight/:/[1-9]\d* coarse cells.*[1-9]\d* fine cells.*Watertight.*reduced from/});
   await preview.waitFor();
   if(process.env.SCULTA_SPARSE_HIER_PROGRESS==='1'){
    const updates=await page.evaluate(()=>hierProgressLabels.filter(label=>label.includes('blocks checked')));
    assert.ok(updates.some(label=>/[1-9]\d* blocks checked/.test(label)),JSON.stringify(updates));
    assert.ok(updates.length<66);
    console.log('PASS hierarchical worker reports bounded traversal progress',updates.length);
   }
   if(process.env.SCULTA_SPARSE_RECON_PROGRESS==='1'){
    const labels=await page.evaluate(()=>reconProgressLabels);
    const steps=labels.map(label=>label.match(/Building surface.*?([0-9,]+)\/([0-9,]+) grid cells processed/)).filter(Boolean);
    const numeric=value=>Number(value.replaceAll(',',''));
    assert.ok(steps.length>=2&&steps.length<=8,JSON.stringify(labels));
    assert.ok(steps.every((entry,i)=>numeric(entry[1])>(i?numeric(steps[i-1][1]):0)&&numeric(entry[1])<numeric(entry[2])));
    console.log('PASS bounded hierarchical reconstruction progress',steps.length,steps.at(-1)[0]);
   }
   const previewText=await preview.textContent();
   if(combined)assert.match(previewText,/[1-9]\d* coarse cells.*[1-9]\d* fine cells.*reduced from/);
   if(process.env.SCULTA_REQUIRE_CERTIFIED_PLANES==='1')
    assert.ok(Number(previewText.match(/(\d+) from certified planes/)?.[1])>=500,previewText);
   console.log(previewText);
   assert.deepEqual(await read(),original);
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const result=await read();
   assert.ok(result.idx.length>original.idx.length);
   if(hierarchical)assert.equal(result.idx.length/3,combined?1164:3072);
   if(process.env.SCULTA_REQUIRE_PACKED_CELLS==='1'){
    const stats=await page.evaluate(()=>remeshHierarchy);
    const cells=stats.candidateCells,bytes=stats.candidateCellBytes;
    assert.ok(cells>512&&bytes>=cells*4&&bytes<(cells+512)*4,JSON.stringify(stats));
    console.log('Hierarchical crossing cells:',cells,'packed in',bytes,'bytes');
   }
   if(process.env.SCULTA_REQUIRE_COMPACT_FIELD==='1'){
    const stats=await page.evaluate(()=>remeshHierarchy);
    assert.ok(stats.compactedBlocks>0&&stats.fieldBytes<stats.rawFieldBytes*.7,JSON.stringify(stats));
    console.log('Adaptive field bytes:',stats.rawFieldBytes,'to',stats.fieldBytes);
   }
   assert.ok(result.mask.length===result.p.length/3&&result.channels===4);
   assert.ok(result.mask.every((m,i)=>Math.abs(m-(result.p[3*i]+1)/2)<.01));
   if(keepTexture){
    assert.ok(result.textured&&result.channel===1&&result.normalChannel===0);
    assert.equal(result.uv.length,result.p.length/3*2);
    assert.equal(result.otherUv.length,result.uv.length);
    assert.equal(result.emissiveChannel,original.emissiveChannel);
   }
   await page.tap('#undo-button');assert.deepEqual(await read(),original);
   await page.tap('#redo-button');assert.deepEqual(await read(),result);
   await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');await waitSnapshot();
   await page.evaluate(()=>onNativeImport('Sparse-mixed-cells.scultaproject','',snapshot));
   assert.deepEqual(await read(),result);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.selectOption('#export-format','glb');await page.tap('#export-button');
   if(process.env.SCULTA_SPARSE_EXPORT_PATH)fs.writeFileSync(process.env.SCULTA_SPARSE_EXPORT_PATH,Buffer.from(await waitSnapshot(),'base64'));
   assert.deepEqual(errors,[]);
   console.log('PASS connected adaptive sparse preview, exact undo/redo and project reopen');
   return;
  }
  if(process.env.SCULTA_SPARSE_MATERIALS==='1'){
   const textured=process.env.SCULTA_SPARSE_MATERIAL_TEXTURES==='1';
   await page.evaluate(async(textured)=>{
    const {MeshStandardMaterial,CanvasTexture,SRGBColorSpace}=await import('/vendor/three/build/three.module.js');
    const m=qaView.selectedObject;
    m.material=[new MeshStandardMaterial({color:'#b23949',roughness:.67}),new MeshStandardMaterial({color:'#279ba8',roughness:.26,metalness:.53})];
    m.geometry.clearGroups();
    m.geometry.addGroup(0,6,0);
    m.geometry.addGroup(6,m.geometry.index.count-6,1);
    if(textured){
     const g=m.geometry,uv1=g.attributes.uv.clone();
     for(let i=0;i<uv1.count;i++)uv1.setXY(i,.15+.7*uv1.getX(i),.15+.7*uv1.getY(i));
     g.setAttribute('uv1',uv1);
     const map=(color,channel)=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
      const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,8,8);
      ctx.fillStyle='#111111';ctx.fillRect(0,0,2,2);
      const t=new CanvasTexture(canvas);t.channel=channel;t.colorSpace=SRGBColorSpace;return t;
     };
     m.material[0].map=map('#fff08a',0);m.material[1].map=map('#83aecc',1);
    }
   },textured);
   const readMaterials=()=>page.evaluate(()=>{
    const m=qaView.selectedObject,g=m.geometry;
    return {groups:g.groups,index:Array.from(g.index.array),positions:Array.from(g.attributes.position.array),
     materials:m.material.map(x=>[x.color.getHexString(),x.roughness,x.metalness,x.map?.channel??null])};
   });
   const original=await readMaterials();
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-density','16');
   await page.evaluate(()=>{qaView.selectedObject.geometry.groups[1].start=3;qaView.selectedObject.geometry.groups[1].count+=3;
    document.querySelector('#remesh-method').dispatchEvent(new Event('input',{bubbles:true}));
   });
   await page.locator('#remesh-result').filter({hasText:/groups overlap/i}).waitFor();
   await page.evaluate(()=>{qaView.selectedObject.geometry.groups[1].start=6;qaView.selectedObject.geometry.groups[1].count-=3;
    document.querySelector('#remesh-method').dispatchEvent(new Event('input',{bubbles:true}));
   });
   const preview=async()=>{
    await page.tap('#remesh-preview');
    await page.locator('#remesh-result').filter({hasText:/Sparse preview.*Watertight/}).waitFor();
   };
   await preview();
   await page.evaluate(()=>qaView.selectedObject.geometry.groups.forEach(g=>{g.materialIndex=1-g.materialIndex;}));
   await page.tap('#remesh-apply');
   await page.locator('#remesh-result').filter({hasText:/Material slots or groups changed/i}).waitFor();
   await page.evaluate(()=>qaView.selectedObject.geometry.groups.forEach(g=>{g.materialIndex=1-g.materialIndex;}));
   assert.deepEqual(await readMaterials(),original);
   if(textured){
    await preview();
    await page.evaluate(()=>{qaView.selectedObject.material[1].map.channel=0;});
    await page.tap('#remesh-apply');
    await page.locator('#remesh-result').filter({hasText:/material maps.*changed/i}).waitFor();
    await page.evaluate(()=>{qaView.selectedObject.material[1].map.channel=1;});
    assert.deepEqual(await readMaterials(),original);
   }
   await preview();
   await page.tap('#remesh-apply');
   try{await page.locator('#remesh-dialog').waitFor({state:'hidden',timeout:3000});}
   catch(e){throw Error(await page.locator('#remesh-result').textContent(),{cause:e});}
   const result=await readMaterials();
   assert.deepEqual(result.materials,original.materials);
   assert.deepEqual(result.groups.map(g=>g.materialIndex),[0,1]);
   assert.equal(result.groups[1].start,result.groups[0].count);
   assert.equal(result.groups[1].start+result.groups[1].count,result.index.length);
   assert.ok(result.groups[0].count>6&&result.groups[1].count>result.groups[0].count);
   await page.tap('#undo-button');assert.deepEqual(await readMaterials(),original);
   await page.tap('#redo-button');assert.deepEqual(await readMaterials(),result);
   await page.selectOption('#export-format','glb');await page.tap('#export-button');
   const glb=Buffer.from(await waitSnapshot(),'base64');
   if(process.env.SCULTA_SPARSE_EXPORT_PATH)fs.writeFileSync(process.env.SCULTA_SPARSE_EXPORT_PATH,glb);
   const gltf=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());
   assert.equal(new Set(gltf.meshes.flatMap(m=>m.primitives.map(p=>p.material))).size,2);
   if(textured){
    assert.deepEqual(gltf.materials.map(m=>m.pbrMetallicRoughness.baseColorTexture.texCoord??0),[0,1]);
    assert.equal(new Set(gltf.materials.map(m=>m.pbrMetallicRoughness.baseColorTexture.index)).size,2);
   }
   const restoreGroups=process.env.SCULTA_PROJECT_RESTORE_GROUPS==='1';
   if(restoreGroups)await page.evaluate(async()=>{
    const {regions}=await import('/js/regions.mjs');
    const mesh=qaView.selectedObject,g=mesh.geometry;
    const ids=Uint8Array.from({length:g.index.count/3},(_,i)=>1+i%2);
    const mask=Float32Array.from({length:g.attributes.position.count},(_,i)=>(i%5)*.125);
    regions.set(g,{ids,selected:2,hidden:new Set(),only:false});
    mesh.userData.scultaMask=mask;
    qaView.updateSculptMaskDisplay(mesh);
    window.groupedSnapshot={name:mesh.name,ids:Array.from(ids),mask:Array.from(mask),groups:g.groups.map(g=>({...g})),index:Array.from(g.index.array)};
   });
   await page.evaluate(()=>{window.snapshot=null;});
   await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');await waitSnapshot();
   await page.evaluate(()=>onNativeImport('Sparse-materials.scultaproject','',snapshot));
   if(restoreGroups){
    const restored=await page.evaluate(async()=>{
     const {regions}=await import('/js/regions.mjs');
     const m=qaView.modelRoot.getObjectByName(groupedSnapshot.name),g=m?.geometry;
     if(!m?.isMesh||!Array.isArray(m.material)||!g?.index)return null;
     const state=regions.get(g);
     return {name:m.name,ids:Array.from(state.ids),mask:Array.from(m.userData.scultaMask),groups:g.groups.map(g=>({...g})),index:Array.from(g.index.array)};
    });
    assert.deepEqual(restored,await page.evaluate(()=>groupedSnapshot),'A grouped project mesh must reopen as one editable mesh with its exact groups, indices and sculpt data.');
    if(process.env.SCULTA_GROUPED_REOPEN_EXPORT_PATH){
     await page.evaluate(()=>{window.snapshot=null;});
     await page.selectOption('#export-format','glb');await page.tap('#export-button');
     fs.writeFileSync(process.env.SCULTA_GROUPED_REOPEN_EXPORT_PATH,Buffer.from(await waitSnapshot(),'base64'));
    }
    console.log('PASS reopened one mesh with exact material groups, triangles, sculpt masks and face sets');
   }
   const reopened=await page.evaluate(()=>{
    const surfaces=[];qaView.modelRoot.traverse(m=>{
     if(m.isMesh&&!m.userData.componentOverlay)surfaces.push(...(Array.isArray(m.material)?m.material:[m.material]).map(x=>x.color.getHexString()+':'+(x.map?.channel??null)));
    });
    return [...new Set(surfaces)].sort();
   });
   assert.deepEqual(reopened,result.materials.map(x=>x[0]+':'+x[3]).sort());
   assert.deepEqual(errors,[]);
   console.log('PASS sparse '+(textured?'dual-UV textured':'untextured')+' material assignment, stale-group refusal, exact undo/redo, project reopen, and two GLB materials');
   return;
  }
  const original=await read();
  if(process.env.SCULTA_SPARSE_PROJECT_PATH){
   await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');
   fs.writeFileSync(process.env.SCULTA_SPARSE_PROJECT_PATH,Buffer.from(await waitSnapshot(),'base64'));
   await page.evaluate(()=>{window.snapshot=null;});
  }
  await page.tap('#remesh-open');
  assert.equal(await page.locator('#remesh-method').count(),1,'Sparse remesh must be an explicit preview option.');
  assert.equal(await page.locator('#remesh-method').inputValue(),'standard');
  await page.selectOption('#remesh-method','sparse');
  if(!secondary){
   await page.evaluate(()=>{
    qaView.selectedObject.material.map.channel=2;
    document.querySelector('#remesh-method').dispatchEvent(new Event('input',{bubbles:true}));
   });
   await page.locator('#remesh-result').filter({hasText:/on UV0 or UV1 with matching coordinates/i}).waitFor();
   assert.equal(await page.locator('#remesh-preview').isDisabled(),true);
   await page.evaluate(()=>{
    qaView.selectedObject.material.map.channel=0;
    document.querySelector('#remesh-method').dispatchEvent(new Event('input',{bubbles:true}));
   });
  }else{
   assert.equal(original.channel,1);
   assert.equal(await page.locator('#remesh-preview').isDisabled(),false,'Sparse preview must accept a base texture using UV1.');
  }
  await page.selectOption('#remesh-scope','all');
  await page.locator('#remesh-result').filter({hasText:/one closed mesh.*fusion/i}).waitFor();
  assert.equal(await page.locator('#remesh-preview').isDisabled(),true);
  await page.selectOption('#remesh-scope','one');
  await page.evaluate(()=>{
   document.querySelector('#remesh-preview').click();
   document.querySelector('#remesh-cancel').click();
  });
  assert.deepEqual(await read(),original);
  await page.tap('#remesh-open');
  assert.equal(await page.locator('#remesh-method').inputValue(),'standard');
  assert.equal(await page.locator('#remesh-apply').isHidden(),true);
  await page.selectOption('#remesh-method','sparse');
  if(scanline){
   assert.equal(await page.locator('#remesh-sign-mode').inputValue(),'winding');
   await page.selectOption('#remesh-sign-mode','scanline');
   assert.equal(await page.locator('#remesh-parallel-row').isVisible(),true,'Scanline supports parallel signing.');
   assert.equal(await page.locator('#remesh-parallel').isChecked(),false,'Parallel signing remains opt-in.');
  }
  await page.selectOption('#remesh-density','16');
  await page.fill('#remesh-budget','1000');await page.tap('#remesh-preview');
  await page.locator('#remesh-result').filter({hasText:/triangle budget.*unchanged/i}).waitFor().catch(async error=>{
   throw Error(await page.locator('#remesh-result').textContent(),{cause:error});
  });
  assert.deepEqual(await read(),original);
  assert.equal(await page.locator('#remesh-density option[value=auto]').count(),1,'Auto grid must be selectable in Sparse preview.');
  assert.equal(await page.locator('#remesh-parallel').isChecked(),false);
  if(probeParallel)await page.check('#remesh-parallel');
  await page.selectOption('#remesh-density','auto');
  await page.fill('#remesh-budget','4000');
  await page.evaluate(()=>{
   window.remeshProgress=[];
   const status=document.querySelector('#remesh-result');
   window.observeProgress=new MutationObserver(()=>remeshProgress.push(status.textContent));
   observeProgress.observe(status,{childList:true,characterData:true,subtree:true});
  });
  await page.tap('#remesh-preview');
  await page.locator('#remesh-result').filter({hasText:/Sparse preview.*16 cells.*Watertight/i}).waitFor();
  if(probeParallel)assert.match(await page.locator('#remesh-result').textContent(),/2 signing workers/);
  if(scanline)assert.match(await page.locator('#remesh-result').textContent(),/Scanline signing/);
  const progress=await page.evaluate(()=>{observeProgress.disconnect();return remeshProgress;});
  assert.ok(progress.some(text=>/Classifying sparse blocks.*\d+\/\d+/i.test(text)),'Worker must report actual signed blocks.');
  assert.deepEqual(await read(),original);
  await page.selectOption('#remesh-density','16');
  await page.fill('#remesh-budget','20000');
  if(probeParallel){
   await page.evaluate(()=>{
    const RealWorker=window.Worker;
    window.signCancellation={RealWorker,created:0,stopped:0};
    window.Worker=class extends RealWorker{
     constructor(url,options){
      super(url,options);
      this.signer=String(url).endsWith('/sparse-sign-worker.mjs');
      if(this.signer&&++signCancellation.created===2)
       queueMicrotask(()=>document.querySelector('#remesh-cancel').click());
     }
     terminate(){
      if(this.signer)signCancellation.stopped++;
      return super.terminate();
     }
    };
   });
   await page.tap('#remesh-preview');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const counts=await page.evaluate(()=>{
    const {RealWorker,created,stopped}=signCancellation;
    window.Worker=RealWorker;return {created,stopped};
   });
   assert.deepEqual(counts,{created:2,stopped:2});
   assert.deepEqual(await read(),original);
   await page.tap('#remesh-open');
   assert.equal(await page.locator('#remesh-parallel').isChecked(),false);
   await page.selectOption('#remesh-method','sparse');
   await page.check('#remesh-parallel');
   await page.selectOption('#remesh-density','16');
  }
  await page.tap('#remesh-preview');
  await page.locator('#remesh-result').filter({hasText:/Sparse preview.*Watertight/}).waitFor();
  assert.deepEqual(await read(),original);
  if(process.env.SCULTA_REMESH_SCREENSHOT)await page.screenshot({path:process.env.SCULTA_REMESH_SCREENSHOT});
  await page.evaluate(()=>{
   const v=qaView,mask=v.selectedObject.userData.scultaMask.slice();
   mask[0]=.25;v.replaceMask(mask);
  });
  await page.tap('#remesh-apply');
  await page.locator('#remesh-result').filter({hasText:/mask changed.*preview again/i}).waitFor();
  assert.deepEqual(await read(),{...original,mask:original.mask.map((x,i)=>i===0?.25:x)});
  await page.evaluate(mask=>qaView.replaceMask(Float32Array.from(mask)),original.mask);
  await page.tap('#remesh-preview');
  await page.locator('#remesh-result').filter({hasText:/Sparse preview.*Watertight/}).waitFor();
  await page.evaluate(()=>{
   const attr=qaView.selectedObject.geometry.attributes.color;
   attr.setW(0,.125);attr.needsUpdate=true;
  });
  await page.tap('#remesh-apply');
  await page.locator('#remesh-result').filter({hasText:/vertex colors changed.*preview again/i}).waitFor();
  assert.deepEqual(await read(),{...original,colors:original.colors.map((x,i)=>i===3?.125:x)});
  await page.evaluate(w=>{
   const attr=qaView.selectedObject.geometry.attributes.color;
   attr.setW(0,w);attr.needsUpdate=true;
  },original.colors[3]);
  await page.tap('#remesh-preview');
  await page.locator('#remesh-result').filter({hasText:/Sparse preview.*Watertight/}).waitFor();
  await page.evaluate(()=>{
   const m=qaView.selectedObject,uv=m.geometry.attributes[m.material.map.channel===1?'uv1':'uv'];
   uv.setX(0,.125);uv.needsUpdate=true;
  });
  await page.tap('#remesh-apply');
  await page.locator('#remesh-result').filter({hasText:/UV[01].*changed.*preview again/i}).waitFor();
  assert.deepEqual(await read(),{...original,uv:original.uv.map((x,i)=>i===0?.125:x)});
  await page.evaluate(u=>{
   const m=qaView.selectedObject,uv=m.geometry.attributes[m.material.map.channel===1?'uv1':'uv'];
   uv.setX(0,u);uv.needsUpdate=true;
  },original.uv[0]);
  if(pbr&&secondary){
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/Sparse preview.*Watertight/}).waitFor();
   await page.evaluate(()=>{qaView.selectedObject.material.normalMap.channel=1;});
   await page.tap('#remesh-apply');
   await page.locator('#remesh-result').filter({hasText:/material maps.*changed.*preview again/i}).waitFor();
   assert.deepEqual(await read(),{...original,normalChannel:1});
   await page.evaluate(()=>{qaView.selectedObject.material.normalMap.channel=0;});
  }
  if(secondary){
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/Sparse preview.*Watertight/}).waitFor();
   await page.evaluate(()=>{const attr=qaView.selectedObject.geometry.attributes.uv;attr.setY(0,.0625);attr.needsUpdate=true;});
   await page.tap('#remesh-apply');
   await page.locator('#remesh-result').filter({hasText:/UV[01].*changed.*preview again/i}).waitFor();
   assert.deepEqual(await read(),{...original,otherUv:original.otherUv.map((x,i)=>i===1?.0625:x)});
   await page.evaluate(y=>{const attr=qaView.selectedObject.geometry.attributes.uv;attr.setY(0,y);attr.needsUpdate=true;},original.otherUv[1]);
  }
  await page.tap('#remesh-preview');
  await page.locator('#remesh-result').filter({hasText:/Sparse preview.*Watertight/}).waitFor();
  await page.tap('#remesh-apply');
  await page.locator('#remesh-dialog').waitFor({state:'hidden'});
  if(process.env.SCULTA_REMESH_PROJECTION==='1'){
   const stats=await page.evaluate(()=>remeshProjection);
   assert.equal(stats.globalTrees,1,'Worker builds one global surface lookup for mask, paint and UVs.');
   assert.ok(stats.triangleChecks>0 && stats.triangleChecks<=2500000,JSON.stringify(stats));
   console.log('Shared source projection:',JSON.stringify(stats));
  }
  const result=await read();  if(probeTransfer){
   const records=await page.evaluate(()=>remeshTransfer);
   assert.ok(records.length>0);
   assert.ok(records.every(x=>x.indices===0&&x.positions===0&&x.mask>0&&x.colors>0&&x.uv>0),
    'Move mesh snapshot buffers to the worker; retain attribute copies on the page for stale checks.');
  }
  if(scanline){
   const metrics=await page.evaluate(()=>remeshSigning);
   assert.equal(metrics.mode,'scanline');assert.ok(metrics.rays>0);
   console.log(JSON.stringify(metrics));
  }

  assert.ok(result.idx.length>original.idx.length);assert.equal(result.color,original.color);
  if(process.env.SCULTA_SPARSE_PACKED_FIELD==='1'){
   const storage=await page.evaluate(()=>remeshFieldStorage);
   assert.ok(storage.compactedBlocks>0&&storage.fieldBytes<storage.rawFieldBytes*.5,JSON.stringify(storage));
   console.log('PASS packed signed field retained bytes',JSON.stringify(storage));
  }
  const renderWork=await page.evaluate(()=>({...remeshRenderWork,gpuIndex:qaView.selectedObject.geometry.index.array.constructor.name}));
  assert.deepEqual(renderWork,{workerIndex:'Uint16Array',workerNormals:true,workerBounds:true,mainCalls:0,gpuIndex:'Uint16Array'});
  assert.equal(result.mask.length,result.p.length/3);
  assert.ok(result.mask.every((m,i)=>Math.abs(m-(result.p[i*3]+1)/2)<.001));
  assert.equal(result.channels,4);assert.ok(result.vertexColors&&result.transparent);
  assert.ok(result.textured,'Sparse preview must retain an eligible base texture.');
  assert.equal(result.uv.length,result.p.length/3*2);
  assert.equal(result.channel,secondary?1:0);
  if(pbr){
   assert.equal(result.normalChannel,0);
   assert.equal(result.roughChannel,secondary?1:0);
   assert.equal(result.emissiveChannel,0);
   for(const name of ['roughness','metalness','emissive'])assert.equal(result[name],original[name]);
  }
  if(secondary){
   assert.equal(result.otherUv.length,result.uv.length);
   assert.ok(result.otherUv.some((v,i)=>Math.abs(v-result.uv[i])>.05));
  }
  assert.ok(result.p.length/3>1538,'Hard UV island boundaries should split render vertices.');
  assert.equal(result.colors.length,result.p.length/3*4);
  assert.ok(result.colors.every((v,i)=>{
   const j=Math.floor(i/4)*3,k=i%4;
   const expected=k===0?(result.p[j]+1)/2:k===1?(result.p[j+1]+1)/2:k===2?.25:.25+.25*(result.p[j+2]+1);
   return Math.abs(v-expected)<.001;
  }));
  await page.tap('#undo-button');assert.deepEqual(await read(),original);
  await page.tap('#redo-button');assert.deepEqual(await read(),result);
  await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');
  await waitSnapshot();
  await page.evaluate(()=>onNativeImport('sparse-roundtrip.scultaproject','',snapshot));
  assert.deepEqual(await read(),result);
  await page.evaluate(()=>{window.snapshot=null;});
  await page.selectOption('#export-format','glb');await page.tap('#export-button');
  const glb=Buffer.from(await waitSnapshot(),'base64');
  const gltf=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)));
  const primitive=gltf.meshes[0].primitives[0],accessor=gltf.accessors[primitive.attributes.COLOR_0];
  assert.equal(accessor.type,'VEC4');assert.equal(accessor.count,result.p.length/3);
  assert.equal(gltf.accessors[primitive.indices].componentType,5123);
  assert.equal(gltf.materials[primitive.material].alphaMode,'BLEND');
  assert.ok(primitive.attributes.TEXCOORD_0>=0);
  const tex=gltf.materials[primitive.material].pbrMetallicRoughness.baseColorTexture;
  assert.equal(tex.texCoord??0,secondary?1:0);
  if(secondary)assert.ok(primitive.attributes.TEXCOORD_1>=0);
  if(pbr){
   const m=gltf.materials[primitive.material];
   assert.ok(m.normalTexture&&m.emissiveTexture&&m.pbrMetallicRoughness.metallicRoughnessTexture);
   assert.equal(m.normalTexture.texCoord??0,0);
   assert.equal(m.pbrMetallicRoughness.metallicRoughnessTexture.texCoord??0,secondary?1:0);
  }
  assert.ok(gltf.images[0].bufferView>=0);
  if(process.env.SCULTA_SPARSE_EXPORT_PATH)fs.writeFileSync(process.env.SCULTA_SPARSE_EXPORT_PATH,glb);
  if(process.env.SCULTA_SPARSE_ROUNDED_BOX==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const mesh=new T.Mesh(new T.BoxGeometry(2,1.6,1.5,8,8,8),new T.MeshStandardMaterial());
    mesh.name='RoundedBox';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    await onNativeImport('RoundedBox.glb','',btoa(Array.from(bytes,x=>String.fromCharCode(x)).join('')));
   });
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'RoundedBox'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const before=await read();
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-density','40');
   await page.selectOption('#remesh-sign-mode','scanline');
   await page.fill('#remesh-budget','40000');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/Watertight/i}).waitFor();
   assert.deepEqual(await read(),before);
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const after=await read();
   assert.notDeepEqual(after.idx,before.idx);
   await page.tap('#undo-button');assert.deepEqual(await read(),before);
   await page.tap('#redo-button');assert.deepEqual(await read(),after);
   console.log('PASS 40-cell rectangular scanline remesh applies with exact undo and redo');
  }
  if(process.env.SCULTA_SPARSE_TINY_SHELL==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const big=new T.BoxGeometry(2,2,2),small=new T.BoxGeometry(.0625,.0625,.0625);
    small.translate(1.5,.217,.387);
    const g=new T.BufferGeometry(),p=big.attributes.position;
    g.setAttribute('position',new T.Float32BufferAttribute([...p.array,...small.attributes.position.array],3));
    g.setIndex([...big.index.array,...Array.from(small.index.array,i=>i+p.count)]);
    const mesh=new T.Mesh(g,new T.MeshStandardMaterial());mesh.name='TinyShell';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    await onNativeImport('TinyShell.glb','',btoa(Array.from(bytes,x=>String.fromCharCode(x)).join('')));
   });
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'TinyShell'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const before=await read();
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-density','16');
   await page.selectOption('#remesh-sign-mode','scanline');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/would change the closed shell topology.*Original scene unchanged/i}).waitFor();
   assert.equal(await page.locator('#remesh-apply').isHidden(),true);
   assert.deepEqual(await read(),before);
   assert.match(await page.locator('#remesh-result').textContent(),/Try Separate shell grids/);
   await page.check('#remesh-local-shells');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/2 separate grids.*Watertight/i}).waitFor();
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const after=await read();
   assert.ok(after.p.some((v,i)=>i%3===0&&v>1.45));
   await page.tap('#undo-button');assert.deepEqual(await read(),before);
   await page.tap('#redo-button');assert.deepEqual(await read(),after);
   console.log('PASS tiny-shell preview refuses the global grid and preserves both with separate grids');
  }
  if(process.env.SCULTA_SPARSE_EIGHT_SHELLS==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const geometry=new T.BufferGeometry(),positions=[],indices=[];
    for(let i=0;i<8;i++){
     const box=new T.BoxGeometry(2,2,2);box.translate(3*(i%4),3*Math.floor(i/4),0);
     indices.push(...Array.from(box.index.array,v=>v+positions.length/3));
     positions.push(...box.attributes.position.array);
    }
    geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.setIndex(indices);
    const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial());mesh.name='EightShells';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    await onNativeImport('EightShells.glb','',btoa(Array.from(bytes,x=>String.fromCharCode(x)).join('')));
   });
   await page.tap('#run-button');await page.locator('.scene-item').filter({hasText:'EightShells'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const before=await read();
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-density','16');
   await page.selectOption('#remesh-sign-mode','scanline');
   await page.check('#remesh-local-shells');
   await page.fill('#remesh-budget','26000');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/8 separate grids.*Watertight/i}).waitFor();
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const after=await read();
   assert.ok(after.idx.length/3<=26000);
   await page.tap('#undo-button');assert.deepEqual(await read(),before);
   await page.tap('#redo-button');assert.deepEqual(await read(),after);
   console.log('PASS eight detached solids use bounded independent grids');
  }
  if(process.env.SCULTA_SPARSE_CURVED_MATCH==='1'){
   const shape=process.env.SCULTA_CURVED_SPHERE==='1'?'sphere':process.env.SCULTA_CURVED_CAPSULE==='1'?'capsule':'torus';
   const source=await page.evaluate(async shape=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const g=shape==='sphere'?new T.SphereGeometry(1,24,12):shape==='capsule'?new T.CapsuleGeometry(.5,1,6,24):new T.TorusGeometry(.73,.27,12,28),p=g.attributes.position,uv=g.attributes.uv;
    // Keep exact neutral seam coordinates for the sparse weld.
    for(let i=0;i<p.count;i++)for(let k=0;k<3;k++)if(Math.abs(p.array[3*i+k])<1e-7)p.array[3*i+k]=0;
    let other=uv.clone();
    for(let i=0;i<uv.count;i++)other.setXY(i,1-uv.getX(i),uv.getY(i));
    g.setAttribute('uv1',other);
    const color=new Float32Array(p.count*4);
    for(let i=0;i<p.count;i++)color.set([.5+p.getX(i)*.4,.5+p.getY(i)*.4,.25,.5+p.getZ(i)*(shape==='sphere'?.4:.7)],4*i);
    g.setAttribute('color',new T.BufferAttribute(color,4));
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=16;
    const ctx=canvas.getContext('2d');
    for(let j=0;j<4;j++)for(let i=0;i<8;i++){ctx.fillStyle='hsl('+((i*41+j*64)%360)+' 72% 55%)';ctx.fillRect(i*4,j*4,4,4);}
    const texture=new T.CanvasTexture(canvas);texture.channel=1;texture.colorSpace=T.SRGBColorSpace;
    const mesh=new T.Mesh(g,new T.MeshStandardMaterial({map:texture,vertexColors:true,transparent:true}));
    mesh.name='CurvedMatchedTorus';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    const encoded=btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
    await onNativeImport('CurvedMatchedTorus.glb','',encoded);
    return encoded;
   },shape);
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'CurvedMatchedTorus'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const before=await read();
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   const curvedDensity=process.env.SCULTA_CURVED_DENSITY??'24';
   await page.selectOption('#remesh-density',curvedDensity);
   await page.selectOption('#remesh-sign-mode','scanline');
   if(process.env.SCULTA_CURVED_HIERARCHICAL==='1')await page.check('#remesh-hierarchical');
   if(process.env.SCULTA_CURVED_MIXED==='1')await page.check('#remesh-mixed-cells');
   if(process.env.SCULTA_CURVED_MIXED_LIMIT)await page.fill('#remesh-budget',process.env.SCULTA_CURVED_MIXED_LIMIT);
   if(process.env.SCULTA_CURVED_BUDGET){
    await page.fill('#remesh-budget',process.env.SCULTA_CURVED_BUDGET);
    await page.check('#remesh-adaptive');
   }
   if(process.env.SCULTA_CURVED_REJECT_UV==='1'){
    await page.fill('#remesh-budget','1800');
    await page.check('#remesh-adaptive');
    await page.tap('#remesh-preview');
    await page.locator('#remesh-result').filter({hasText:/collapsed UV triangles.*Original scene unchanged/i}).waitFor();
    assert.equal(await page.locator('#remesh-apply').isHidden(),true);
    assert.deepEqual(await read(),before);
    await page.fill('#remesh-budget',process.env.SCULTA_CURVED_BUDGET??'3000');
    console.log('PASS 1800-triangle budget refuses collapsed UVs without changing the source');
   }
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/Watertight/i}).waitFor().catch(async error=>{
    throw Error(await page.locator('#remesh-result').textContent(),{cause:error});
   });
   if(process.env.SCULTA_WRAPPED_HINT==='1'){
    const advisory=await page.locator('#remesh-result').textContent();
    assert.match(advisory,/Wrapped UV seams detected/);
    const capFallback=shape==='capsule'&&process.env.SCULTA_CURVED_HIERARCHICAL==='1'&&
     process.env.SCULTA_CURVED_MIXED==='1'&&(!process.env.SCULTA_CURVED_MIXED_LIMIT||process.env.SCULTA_CURVED_MIXED_LIMIT==='1200');
    if(capFallback||(shape==='torus'&&process.env.SCULTA_CURVED_MIXED==='1'&&!process.env.SCULTA_CURVED_MIXED_LIMIT)){
     assert.match(advisory,/Used regular surface cells to prevent flattened UVs/);
     assert.doesNotMatch(advisory,/flattened UVs and may smear/);
    }else{
     if(process.env.SCULTA_CURVED_MIXED==='1')assert.match(advisory,/Mixed cells can shift textures/);
     if(shape==='capsule'&&process.env.SCULTA_CURVED_HIERARCHICAL==='1'){
      if(process.env.SCULTA_CURVED_MIXED_LIMIT)assert.match(advisory,/[1-9]\d* (?:face has|faces have) flattened UVs/);
      else assert.doesNotMatch(advisory,/flattened UVs/);
     }
    }
    if(process.env.SCULTA_CURVED_BUDGET){
     assert.match(advisory,/Detail reduction can shift the seam/);
     if(process.env.SCULTA_STRETCH_NOTICE==='1')assert.match(advisory,/[1-9]\d* faces span over half a UV unit/);
    }
    assert.equal(await page.locator('#remesh-apply').isEnabled(),true);
   }
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const after=await read();
   assert.equal(after.channel,1);
   assert.notEqual(after.idx.length,before.idx.length);
   if(process.env.SCULTA_CURVED_BUDGET)assert.equal(after.idx.length/3,Number(process.env.SCULTA_CURVED_BUDGET));
   if(process.env.SCULTA_CURVED_MIXED_LIMIT)assert.ok(after.idx.length/3<=Number(process.env.SCULTA_CURVED_MIXED_LIMIT));
   await page.tap('#undo-button');assert.deepEqual(await read(),before);
   await page.tap('#redo-button');assert.deepEqual(await read(),after);
   if(process.env.SCULTA_CURVED_HIERARCHICAL==='1'){
    const stats=await page.evaluate(()=>remeshHierarchy);
    assert.ok(stats?.candidateCells>0&&stats.candidateCellBytes>0,JSON.stringify(stats));
    await page.evaluate(()=>{window.snapshot=null;});
    await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');await waitSnapshot();
    await page.evaluate(()=>onNativeImport('Curved-hierarchical.scultaproject','',snapshot));
    assert.deepEqual(await read(),after);
   }
   await page.evaluate(()=>{window.snapshot=null;});
   await page.selectOption('#export-format','glb');await page.tap('#export-button');
   const result=await waitSnapshot();
   if(process.env.SCULTA_CURVED_SOURCE_PATH)fs.writeFileSync(process.env.SCULTA_CURVED_SOURCE_PATH,Buffer.from(source,'base64'));
   if(process.env.SCULTA_CURVED_EXPORT_PATH)fs.writeFileSync(process.env.SCULTA_CURVED_EXPORT_PATH,Buffer.from(result,'base64'));
   console.log('PASS curved textured '+shape+' remesh and exact editor undo/redo',curvedDensity,after.idx.length/3);
  }
  if(process.env.SCULTA_SPARSE_DENSITY==='1'){
   const texturedDensity=process.env.SCULTA_SPARSE_TEXTURED_DENSITY==='1';
   await page.evaluate(async textured=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const box=new T.Mesh(new T.BoxGeometry(2,2,2),new T.MeshStandardMaterial());box.name='DensityTest';
    if(textured){
     const atlas=document.createElement('canvas');atlas.width=48;atlas.height=8;
     const ctx=atlas.getContext('2d');
     const uv=box.geometry.attributes.uv.clone();
     for(let i=0;i<24;i++)uv.setX(i,(Math.floor(i/4)+.08+.84*uv.getX(i))/6);
     box.geometry.setAttribute('uv1',uv);
     for(const [i,color] of ['#aa4747','#b8ad53','#44745c','#435494','#604182','#b77844'].entries()){
      ctx.fillStyle=color;ctx.fillRect(8*i,0,8,8);
     }
     box.material.map=new T.CanvasTexture(atlas);box.material.map.channel=1;
    }
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(box,{binary:true}));
    await onNativeImport('DensityTest.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
   },texturedDensity);
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'DensityTest'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const base=await read();
   if(process.env.SCULTA_DENSITY_PROJECT_PATH){
    await page.evaluate(()=>{window.snapshot=null;});
    await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');
    fs.writeFileSync(process.env.SCULTA_DENSITY_PROJECT_PATH,Buffer.from(await waitSnapshot(),'base64'));
   }
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-density','16');
   const budget=texturedDensity?1300:1000;
   await page.fill('#remesh-budget',String(budget));
   await page.check('#remesh-adaptive');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/Watertight.*reduced from/}).waitFor();
   assert.match(await page.locator('#remesh-result').textContent(),/sampled deviation/);
   assert.deepEqual(await read(),base);
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const compact=await read();
   assert.ok(compact.idx.length/3<=budget);
   await page.tap('#undo-button');assert.deepEqual(await read(),base);
   await page.tap('#redo-button');assert.deepEqual(await read(),compact);
   if(texturedDensity){
    await page.evaluate(()=>{window.snapshot=null;});
    await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');await waitSnapshot();
    await page.evaluate(()=>onNativeImport('Textured-density.scultaproject','',snapshot));
    assert.deepEqual(await read(),compact);
   }
   if(process.env.SCULTA_DENSITY_EXPORT_PATH){
    await page.evaluate(()=>{window.snapshot=null;});
    await page.selectOption('#export-format','glb');await page.tap('#export-button');
    const data=Buffer.from(await waitSnapshot(),'base64');
    if(texturedDensity){
     const json=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
     const primitive=json.meshes[0].primitives[0];
     assert.ok(primitive.attributes.TEXCOORD_0>=0&&primitive.attributes.TEXCOORD_1>=0);
     assert.equal(json.materials[primitive.material].pbrMetallicRoughness.baseColorTexture.texCoord,1);
    }
    fs.writeFileSync(process.env.SCULTA_DENSITY_EXPORT_PATH,data);
   }
   console.log('PASS detail-aware Sparse output stays watertight inside a budget the original reconstruction exceeds');
  }

  const shared=process.env.SCULTA_SPARSE_SHARED_SHELLS==='1';
  if(shared||process.env.SCULTA_SPARSE_LOCAL_SHELLS==='1'){
   const reduce=process.env.SCULTA_SPARSE_SHELL_BUDGET==='1',mixed=process.env.SCULTA_SPARSE_MIXED_SHELLS==='1';
   const hierarchical=process.env.SCULTA_SPARSE_HIERARCHICAL_SHELLS==='1';
   const wrapped=process.env.SCULTA_SPARSE_WRAPPED_SHELLS==='1';
   const textured=wrapped||!reduce||process.env.SCULTA_SPARSE_TEXTURED_SHELL_BUDGET==='1';
   console.log('Checking separate shell grids in the touch editor');
   await page.evaluate(async ({textured,wrapped,shared})=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const big=wrapped?new T.TorusGeometry(.73,.27,12,28):new T.BoxGeometry(2,2,2);
    if(wrapped)for(let i=0;i<big.attributes.position.array.length;i++){
     const a=big.attributes.position.array;
     if(Math.abs(a[i])<1e-7)a[i]=0;
    }
    const small=(wrapped?big.clone().scale(.25,.25,.25):shared?new T.BoxGeometry(1,1,1):new T.BoxGeometry(.25,.25,.25)).translate(3,0,0);
    const g=new T.BufferGeometry(),material=new T.MeshStandardMaterial(),uv0=[],uv1=[];
    for(const shape of [big,small])for(let i=0;i<shape.attributes.uv.count;i++){
     const u=shape.attributes.uv.getX(i),v=shape.attributes.uv.getY(i);
     uv0.push(u,v);uv1.push(.1+.8*u,.1+.8*v);
    }
    g.setAttribute('position',new T.Float32BufferAttribute([...big.attributes.position.array,...small.attributes.position.array],3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv0,2));g.setAttribute('uv1',new T.Float32BufferAttribute(uv1,2));
    g.setIndex([...big.index.array,...Array.from(small.index.array,id=>id+big.attributes.position.count)]);
    g.computeVertexNormals();
    const atlas=document.createElement('canvas');atlas.width=atlas.height=8;
    const ctx=atlas.getContext('2d');ctx.fillStyle='#a2d9aa';ctx.fillRect(0,0,8,8);
    if(textured){material.map=new T.CanvasTexture(atlas);material.map.channel=1;}
    const mesh=new T.Mesh(g,material);mesh.name='SeparateShells';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    window.shellSource=btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
    await onNativeImport('SeparateShells.glb','model/gltf-binary',shellSource);
   },{textured,wrapped,shared});
   if(process.env.SCULTA_SHELL_SOURCE_PATH)fs.writeFileSync(process.env.SCULTA_SHELL_SOURCE_PATH,Buffer.from(await page.evaluate(()=>shellSource),'base64'));
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'SeparateShells'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   await page.evaluate(()=>{
    const g=qaView.selectedObject.geometry;
    qaView.replaceMask(Float32Array.from({length:g.attributes.position.count},(_,i)=>g.attributes.position.getX(i)>2?.9:.1));
   });
   const base=await read();
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-density',shared?'24':'16');
   const budget=shared?10000:wrapped?Number(process.env.SCULTA_WRAPPED_SHELL_BUDGET??6000):mixed?2600:reduce?(textured?2600:2400):8000;
   await page.fill('#remesh-budget',String(budget));
   if(wrapped)await page.selectOption('#remesh-sign-mode','scanline');
   if(!shared)await page.check('#remesh-local-shells');
   if(reduce)await page.check('#remesh-adaptive');
   if(mixed)await page.check('#remesh-mixed-cells');
   if(hierarchical)await page.check('#remesh-hierarchical');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:shared?/2 solids on one grid.*Watertight/:/2 separate grids.*Watertight/}).waitFor();
   if(!shared)assert.match(await page.locator('#remesh-result').textContent(),wrapped?/0\.125.*0\.0313/:/0\.125.*0\.0156/);
   assert.deepEqual(await read(),base);
   const report=await page.locator('#remesh-result').textContent();
   if(reduce)assert.match(report,wrapped?/reduced from.*sampled deviation/:/reduced from 6144 triangles.*sampled deviation/);
   if(wrapped&&process.env.SCULTA_WRAPPED_SHELL_RETRY==='1')assert.match(report,/Used a 3220-triangle target to avoid collapsed UVs/);
   if(mixed&&!shared)assert.match(report,/768 coarse cells.*400 fine cells.*reduced from 6936 triangles/);
   if(hierarchical&&!shared)assert.match(report,/Hierarchical field: 18358 signed samples/);
   console.log(report);
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const result=await read();assert.ok(result.idx.length/3<=budget);
   if(mixed&&!shared)assert.equal(result.idx.length/3,2328);
   assert.ok(result.mask.some(m=>Math.abs(m-.9)<1e-6)&&result.mask.some(m=>Math.abs(m-.1)<1e-6));
   assert.ok(result.p.some((v,i)=>i%3===0&&v>3),'The smaller solid survives.');
   await page.tap('#undo-button');assert.deepEqual(await read(),base);
   await page.tap('#redo-button');assert.equal(JSON.stringify(await read())===JSON.stringify(result),true,'Restored separate shell buffers must be exact.');
   await page.evaluate(()=>{window.snapshot=null;});
   await page.selectOption('#export-format','scultaproject');await page.tap('#export-button');await waitSnapshot();
   await page.evaluate(()=>onNativeImport('SeparateShells.scultaproject','',snapshot));
   assert.equal(JSON.stringify(await read())===JSON.stringify(result),true,'Restored separate shell buffers must be exact.');
   await page.evaluate(()=>{window.snapshot=null;});
   await page.selectOption('#export-format','glb');await page.tap('#export-button');
   const glb=Buffer.from(await waitSnapshot(),'base64');
   const gltf=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)));
   const prim=gltf.meshes[0].primitives[0];
   if(textured){
    assert.ok(prim.attributes.TEXCOORD_0>=0&&prim.attributes.TEXCOORD_1>=0);
    assert.equal(gltf.materials[prim.material].pbrMetallicRoughness.baseColorTexture.texCoord,1);
   }
   if(process.env.SCULTA_SHELL_EXPORT_PATH)fs.writeFileSync(process.env.SCULTA_SHELL_EXPORT_PATH,glb);
   console.log((shared?'PASS shared grid':'PASS separate sparse grids')+' keep both solids, exact history and reopen'+(reduce?' under a shared tight budget':' with UV1 material'));
  }

  if(process.env.SCULTA_SPARSE_AXIS==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const mesh=new T.Mesh(new T.BoxGeometry(.7,3.8,.9),new T.MeshStandardMaterial());
    mesh.name='LongSparseAxis';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    await onNativeImport('LongSparseAxis.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
   });
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'LongSparseAxis'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const old=await read();
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-sign-mode','scanline');
   await page.selectOption('#remesh-density','16');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/Scanline signing \(Y\).*Watertight/}).waitFor();
   assert.deepEqual(await read(),old);
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const work=await page.evaluate(()=>remeshSigning);
   assert.equal(work.axis,'y');
   assert.ok(work.rays>0&&work.rays<200);
   const geometry=await read();
   await page.tap('#undo-button');assert.deepEqual(await read(),old);
   await page.tap('#redo-button');assert.deepEqual(await read(),geometry);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.selectOption('#export-format','glb');await page.tap('#export-button');
   const data=Buffer.from(await waitSnapshot(),'base64');
   if(process.env.SCULTA_AXIS_GLB)fs.writeFileSync(process.env.SCULTA_AXIS_GLB,data);
   console.log('PASS auto scanline axis on a long solid',JSON.stringify(work));
  }

  if(process.env.SCULTA_SPARSE_ALTERNATE==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const base=new T.BoxGeometry(4,2,2),geometry=new T.BufferGeometry(),s=2**-17*.25;
    const corners=base.attributes.position.count;
    geometry.setAttribute('position',new T.Float32BufferAttribute([...base.attributes.position.array,2,s,s*Math.SQRT2],3));
    geometry.setIndex([0,2,corners,2,3,corners,3,1,corners,1,0,corners,...base.index.array.slice(6)]);
    geometry.computeVertexNormals();
    const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial());mesh.name='CrossingRayBox';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    await onNativeImport('CrossingRayBox.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
   });
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'CrossingRayBox'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const old=await read();
   await page.tap('#remesh-open');
   await page.selectOption('#remesh-method','sparse');
   await page.selectOption('#remesh-sign-mode','scanline');
   await page.selectOption('#remesh-density','16');
   await page.tap('#remesh-preview');
   await page.locator('#remesh-result').filter({hasText:/Scanline signing \(X\).*Watertight/}).waitFor();
   assert.deepEqual(await read(),old);
   await page.tap('#remesh-apply');
   await page.locator('#remesh-dialog').waitFor({state:'hidden'});
   const work=await page.evaluate(()=>remeshSigning);
   assert.ok(work.alternate>0&&work.winding===0);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.selectOption('#export-format','glb');await page.tap('#export-button');
   const data=Buffer.from(await waitSnapshot(),'base64');
   if(process.env.SCULTA_ALTERNATE_GLB)fs.writeFileSync(process.env.SCULTA_ALTERNATE_GLB,data);
   console.log('PASS ambiguous worker scanline retried a second direction',JSON.stringify(work));
  }

  if(process.env.SCULTA_SPARSE_PARALLEL_SCANLINE==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const mesh=new T.Mesh(new T.BoxGeometry(2,2,2,6,6,6),new T.MeshStandardMaterial());
    mesh.name='ParallelScanSolid';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    await onNativeImport('ParallelScanSolid.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
   });
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'ParallelScanSolid'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const old=await read();
   if(process.env.SCULTA_SPARSE_SHARD_TRANSFER==='1')await page.evaluate(()=>{qaShardTransfers.length=0;});
   if(process.env.SCULTA_SPARSE_SHARD_CANCEL==='1'){
    const history=await page.evaluate(()=>qaView.editHistory.length);
    await page.evaluate(()=>{window.qaHoldSigning=true;});
    await page.tap('#remesh-open');await page.selectOption('#remesh-method','sparse');
    await page.selectOption('#remesh-sign-mode','scanline');await page.selectOption('#remesh-density','24');
    await page.check('#remesh-parallel');await page.tap('#remesh-preview');
    await page.locator('#remesh-dialog').waitFor({state:'hidden'});
    const cancelled=await page.evaluate(()=>{
     window.qaHoldSigning=false;
     return {terminated:qaHeldSigners.map(x=>x.qaTerminated),history:qaView.editHistory.length};
    });
    assert.deepEqual(cancelled,{terminated:[true,true],history});
    assert.deepEqual(await read(),old);
    await page.evaluate(()=>qaHeldSigners.forEach(x=>x.dispatchEvent(new MessageEvent('message',{data:{error:'Expired shard'}}))));
    console.log('PASS cancellation terminates both active signing siblings without altering history');
   }
   let serial,serialWork;
   const times=[];
   for(const parallel of [false,true]){
    await page.tap('#remesh-open');
    await page.selectOption('#remesh-method','sparse');
    await page.selectOption('#remesh-sign-mode','scanline');
    await page.selectOption('#remesh-density','24');
    if(parallel)await page.check('#remesh-parallel');
    const start=performance.now();
    await page.tap('#remesh-preview');
    await page.locator('#remesh-result').filter({hasText:parallel?/Scanline signing.*2 signing workers.*Watertight/:/Scanline signing.*Watertight/}).waitFor();
    times.push(Math.round(performance.now()-start));
    await page.tap('#remesh-apply');
    await page.locator('#remesh-dialog').waitFor({state:'hidden'});
    const result=await read(),work=await page.evaluate(()=>remeshSigning);
    const normalCheck=await page.evaluate(()=>({parallel:qaParallelNormals,values:Array.from(qaView.selectedObject.geometry.attributes.normal.array)}));
    assert.equal(normalCheck.parallel,parallel);result.normals=normalCheck.values;
    if(parallel){
     assert.equal(JSON.stringify(result)===JSON.stringify(serial),true,'Parallel scanline mesh must match serial exactly.');
     assert.deepEqual(work,serialWork);
    }else{
     serial=result;serialWork=work;
     await page.tap('#undo-button');assert.deepEqual(await read(),old);
    }
   }
   if(process.env.SCULTA_PARALLEL_GLB){
    await page.evaluate(()=>{window.snapshot=null;});
    await page.selectOption('#export-format','glb');await page.tap('#export-button');
    fs.writeFileSync(process.env.SCULTA_PARALLEL_GLB,Buffer.from(await waitSnapshot(),'base64'));
   }
   if(process.env.SCULTA_SPARSE_SHARD_TRANSFER==='1'){
    const transferred=await page.evaluate(()=>qaShardTransfers);
    assert.equal(transferred.filter(t=>t.operation==="sign").length,2);
    assert.equal(transferred.filter(t=>t.operation==="normals").length,1);
    assert.ok(transferred.every(t=>t.blocks>0&&t.blocks<=32),JSON.stringify(transferred));
    assert.ok(transferred.every(t=>t.size>0&&t.owned&&t.detached),JSON.stringify(transferred));
    console.log('PASS owned triangle buffers transferred to sibling signing workers',JSON.stringify(transferred));
   }
   console.log('PASS both scanline workers match serial without repeating primary ray tests',JSON.stringify({serialWork,times}));
  }

  assert.deepEqual(errors,[]);
  console.log('PASS sparse worker preview, cancellation, budget refusal, stale mask/color/UV refusal, RGBA and textured UV projection, undo/redo, and project reopening');
 }finally{await b.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
