// Browser smoke test; supply playwright-core and CHROMIUM_EXECUTABLE_PATH externally.
const assert=require('node:assert/strict'), http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const assets=path.resolve(__dirname,'../app/src/main/assets');
const uv1=process.env.SCULTA_ADAPTIVE_UV1==="1";
const uv2=process.env.SCULTA_ADAPTIVE_UV2==="1";
const tangent=process.env.SCULTA_ADAPTIVE_TANGENT==='1';
const uv3=process.env.SCULTA_ADAPTIVE_UV3==="1";
assert.ok([uv1,uv2,uv3].filter(Boolean).length<=1,'Choose one adaptive UV texture channel per browser fixture.');
const textured=uv1||uv2||uv3||process.env.SCULTA_ADAPTIVE_UV==="1";
const rgba=process.env.SCULTA_ADAPTIVE_RGBA==="1";
const rgb=rgba||process.env.SCULTA_ADAPTIVE_RGB==="1";
const width=rgba?4:3;
const profile=process.env.SCULTA_ADAPTIVE_PROFILE==="1";
const trackWorkerWarm=process.env.SCULTA_TOPOLOGY_PREWARM==="1";
const segments=Number(process.env.SCULTA_ADAPTIVE_SEGMENTS??4);
assert.ok(Number.isInteger(segments)&&segments>=4&&segments<=140);
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm'};
const server=http.createServer((req,res)=>{
 const p=path.join(assets,req.url==='/'?'index.html':req.url);
 if(!p.startsWith(assets+path.sep)||!fs.existsSync(p))return res.writeHead(404).end();
 res.setHeader('content-type',mime[path.extname(p)]??'application/octet-stream');
 fs.createReadStream(p).pipe(res);
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const exe=process.env.CHROMIUM_EXECUTABLE_PATH??await require('@sparticuz/chromium').executablePath();
 const b=await chromium.launch({executablePath:exe,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
 try{
  const page=await b.newPage({hasTouch:true,viewport:{width:390,height:844}});
  page.setDefaultTimeout(12000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.locator('.scene-item').first().waitFor();
  await page.evaluate(async ({segments,profile,trackWorkerWarm,rgb,textured,width,uv1,uv2,uv3,tangent,packedWire})=>{
   const T=await import('/vendor/three/build/three.module.js');
   const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
   const {ScultaViewport}=await import('/js/viewport.mjs');
   if(packedWire){
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(packet,transfer){
     if(packet?.mesh?.indices&&packet?.options?.targetLength){
      const indices=packet.mesh.indices;
      window.adaptiveWire={bytes:indices.byteLength,length:indices.length,owned:transfer.includes(indices.buffer)};
     }
     return post.call(this,packet,transfer);
    };
   }
   if(trackWorkerWarm){
    const Native=window.Worker;
    window.topologyPrewarm={created:0,packets:0};
    window.Worker=class extends Native{
     constructor(...args){
      super(...args);this.isTopology=String(args[0]).endsWith('/sculpt-topology-worker.mjs');
      if(this.isTopology)topologyPrewarm.created++;
     }
     postMessage(...args){
      if(this.isTopology)topologyPrewarm.packets++;
      return super.postMessage(...args);
     }
    };
   }
   if(profile){
    window.adaptiveTasks={};
    const {SculptTopologyWorker}=await import('/js/sculpt-topology-client.mjs');
    const invoke=SculptTopologyWorker.prototype.run;
    SculptTopologyWorker.prototype.run=async function(...args){
     const started=performance.now();
     const result=await invoke.apply(this,args);
     window.adaptiveTasks.workerRoundTripMs=performance.now()-started;
     return result;
    };
    window.adaptiveBreakdown={};
    for(const name of ['applyAdaptiveMesh','replaceMeshBuffers','updateSculptMaskDisplay','describeEditState','recordSculptEdit']){
     const f=ScultaViewport.prototype[name];
     ScultaViewport.prototype[name]=function(...args){
      const t=performance.now();try{return f.apply(this,args);}
      finally{adaptiveBreakdown[name]=(adaptiveBreakdown[name]??0)+performance.now()-t;}
     };
    }
   }
   const applyAdaptive=ScultaViewport.prototype.applyAdaptiveMesh;
   ScultaViewport.prototype.applyAdaptiveMesh=function(mesh,...args){
    if(!args[1])return applyAdaptive.call(this,mesh,...args);
    const original=this.updateSculptMaskDisplay;
    const geometry=mesh.geometry,context=this.renderer.getContext(),originalDelete=context.deleteBuffer;
    const stats={maskRefreshes:0,disposed:0,gpuDeletes:0};
    const priorMask=mesh.children.find(child=>child.name==='Sculta Sculpt Mask Preview');
    const priorMaterial=priorMask?.material;
    const recordDispose=()=>stats.disposed++;
    geometry.addEventListener('dispose',recordDispose);
    this.updateSculptMaskDisplay=function(...a){stats.maskRefreshes++;return original.apply(this,a);};
    context.deleteBuffer=function(...a){stats.gpuDeletes++;return originalDelete.apply(this,a);};
    try{return applyAdaptive.call(this,mesh,...args);}
    finally{
     stats.indexBytes=geometry.index.array.BYTES_PER_ELEMENT;
     const nextMask=mesh.children.find(child=>child.name==='Sculta Sculpt Mask Preview');
     stats.sameMaskShader=Boolean(priorMaterial&&nextMask?.material===priorMaterial);
     this.updateSculptMaskDisplay=original;context.deleteBuffer=originalDelete;
     geometry.removeEventListener('dispose',recordDispose);
     window.adaptiveGpuSwap=stats;
    }
   };
   const replace=ScultaViewport.prototype.replaceMeshBuffers;
   ScultaViewport.prototype.replaceMeshBuffers=function(...a){
    if(!a[4])return replace.apply(this,a);
    const compute=T.BufferGeometry.prototype.computeVertexNormals;
    window.adaptivePrepared={used:true,recomputed:0};
    T.BufferGeometry.prototype.computeVertexNormals=function(...p){adaptivePrepared.recomputed++;return compute.apply(this,p);};
    try{return replace.apply(this,a);}finally{T.BufferGeometry.prototype.computeVertexNormals=compute;}
   };
   const set=ScultaViewport.prototype.setSculptMode;
   ScultaViewport.prototype.setSculptMode=function(...a){window.qaView=this;return set.apply(this,a);};
   window.loadAdaptiveFixture=async (withUV,n=4,painted=false,defect)=>{
    const g=new T.PlaneGeometry(2,2,n,n);if(!withUV)g.deleteAttribute('uv');
    if(defect==='curved'){
     const p=g.attributes.position;
     for(let i=0;i<p.count;i++)p.setZ(i,.62*(1-Math.abs(p.getX(i))));
     g.computeVertexNormals();
    }

    if(defect){
     const indices=Array.from(g.index.array),positions=Array.from(g.attributes.position.array);
     if(defect==='winding')[indices[0],indices[1]]=[indices[1],indices[0]];
     if(defect==='edge')indices.push(...indices.slice(0,3));
     if(defect==='duplicate'||defect==='fan'){
      const base=positions.length/3;
      positions.push(-1.1,1,0,-1.15,.8,0);
      if(defect==='duplicate'){
       positions.push(-1.2,1.1,0);
       indices.push(base,base+1,base+2,base,base+1,base+2);
      }else indices.push(0,base,base+1);
      g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
     }
     g.setIndex(indices);g.deleteAttribute('normal');g.computeVertexNormals();
    }
    if(painted){
     const color=new Float32Array(g.attributes.position.count*width);
     for(let i=0;i<g.attributes.position.count;i++){
      color[i*width]=(g.attributes.position.getX(i)+1)/2;
      color[i*width+1]=(g.attributes.position.getY(i)+1)/2; color[i*width+2]=.25;
      if(width===4)color[i*width+3]=.25+.5*color[i*width];
     }
     g.setAttribute('color',new T.BufferAttribute(color,width));
    }
    const material=new T.MeshStandardMaterial({side:T.DoubleSide,vertexColors:painted,transparent:painted&&width===4});
     if(withUV==='texture'||withUV==='secondary'||withUV==='tertiary'||withUV==='quaternary'||withUV==='gap'){
     const image=document.createElement('canvas');image.width=image.height=8;
     const ctx=image.getContext('2d');ctx.fillStyle='#6ac8af';ctx.fillRect(0,0,8,8);
     ctx.fillStyle='#294471';ctx.fillRect(0,0,4,4);ctx.fillRect(4,4,4,4);
     material.map=new T.CanvasTexture(image);material.map.colorSpace=T.SRGBColorSpace;
     if(withUV==='secondary'||withUV==='tertiary'||withUV==='quaternary'||withUV==='gap'){
      const extra=g.attributes.uv.clone();
      for(let i=0;i<extra.count;i++)extra.setXY(i,1-extra.getX(i),extra.getY(i));
      const channel=withUV==='secondary'?1:withUV==='tertiary'?2:3;
      if(withUV==='quaternary')g.setAttribute('uv2',g.attributes.uv.clone());
      if(channel===2||withUV==='quaternary')g.setAttribute('uv1',g.attributes.uv.clone());
      g.setAttribute('uv'+channel,extra);material.map.channel=channel;
     }
    }
    if(tangent&&withUV&&withUV!=='gap')g.computeTangents();
    const mesh=new T.Mesh(g,material);mesh.name='Adaptive fixture';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    if(packedWire)window.adaptiveSourceGlb=Array.from(bytes);
    const ascii=Array.from(bytes,x=>String.fromCharCode(x)).join('');
    await window.onNativeImport('Adaptive.glb','model/gltf-binary',btoa(ascii));
   };
   window.loadAdaptiveInterleavedFixture=async()=>{
    const g=new T.PlaneGeometry(2,2,4,4),n=g.attributes.position.count;
    const floats=new Float32Array(n*8);
    for(let i=0;i<n;i++){
     const p=g.attributes.position,q=g.attributes.normal,u=g.attributes.uv;
     floats.set([p.getX(i),p.getY(i),p.getZ(i),q.getX(i),q.getY(i),q.getZ(i),u.getX(i),u.getY(i)],8*i);
    }
    const idx=g.index.array,total=floats.byteLength+idx.byteLength;
    const json={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:'Adaptive interleaved'}],
     meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:3}]}],
     buffers:[{byteLength:total}],bufferViews:[
      {buffer:0,byteOffset:0,byteLength:floats.byteLength,byteStride:32,target:34962},
      {buffer:0,byteOffset:floats.byteLength,byteLength:idx.byteLength,target:34963}],
     accessors:[
      {bufferView:0,byteOffset:0,componentType:5126,count:n,type:'VEC3',min:[-1,-1,0],max:[1,1,0]},
      {bufferView:0,byteOffset:12,componentType:5126,count:n,type:'VEC3'},
      {bufferView:0,byteOffset:24,componentType:5126,count:n,type:'VEC2'},
      {bufferView:1,byteOffset:0,componentType:5123,count:idx.length,type:'SCALAR'}]};
    const encoded=new TextEncoder().encode(JSON.stringify(json));
    const textBytes=Math.ceil(encoded.length/4)*4,binBytes=Math.ceil(total/4)*4;
    const bytes=new Uint8Array(28+textBytes+binBytes),view=new DataView(bytes.buffer);
    for(const [offset,value] of [[0,0x46546c67],[4,2],[8,bytes.length],[12,textBytes],[16,0x4e4f534a],
     [20+textBytes,binBytes],[24+textBytes,0x004e4942]])view.setUint32(offset,value,true);
    bytes.fill(32,20,20+textBytes);bytes.set(encoded,20);
    bytes.set(new Uint8Array(floats.buffer),28+textBytes);
    bytes.set(new Uint8Array(idx.buffer,idx.byteOffset,idx.byteLength),28+textBytes+floats.byteLength);
    await window.onNativeImport('Adaptive-interleaved.glb','model/gltf-binary',btoa(String.fromCharCode(...bytes)));
   };
   window.loadSmoothTetra=async()=>{
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute([1,1,1,-1,-1,1,-1,1,-1,1,-1,-1],3));
    g.setIndex([0,2,1,0,1,3,0,3,2,1,2,3]);g.computeVertexNormals();
    const mesh=new T.Mesh(g,new T.MeshStandardMaterial({color:'#6a9b91'}));mesh.name='SmoothTetra';
    const data=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    await onNativeImport('Smooth-tetra.glb','model/gltf-binary',btoa(String.fromCharCode(...data)));
   };
   await loadAdaptiveFixture(uv3?'quaternary':uv2?'tertiary':uv1?'secondary':textured?'texture':false,segments,rgb);
  },{segments,profile,trackWorkerWarm,rgb,textured,width,uv1,uv2,uv3,tangent,packedWire:process.env.SCULTA_ADAPTIVE_PACKED_WIRE==='1'});
  await page.tap('#run-button');
  await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
  await page.selectOption('#workspace','sculpt');
  assert.equal(await page.locator('#sculpt-adaptive').count(),1,'Adaptive refine control is missing.');
  await page.tap('#sculpt-mode-toggle');
  const dab=async()=>{
   const c=page.locator('#viewport-canvas');
   await c.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const box=await c.boundingBox();await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
  };
  const mesh=()=>page.evaluate(()=>{
   const m=qaView.selectedObject,g=m.geometry;
   return {p:Array.from(g.attributes.position.array),idx:Array.from(g.index.array),mask:Array.from(m.userData.scultaMask??[]),
    tangent:Array.from(g.attributes.tangent?.array??[]),colors:Array.from(g.attributes.color?.array??[]),colorMaterial:m.material.vertexColors,uv:Array.from(g.attributes.uv?.array??[]),uv1:Array.from(g.attributes.uv1?.array??[]),uv3:Array.from(g.attributes.uv3?.array??[]),uv2:Array.from(g.attributes.uv2?.array??[]),textured:!!m.material.map,channel:m.material.map?.channel??null};
  });
  await page.evaluate(()=>{
   const selected=qaView.selectedObject;
   selected.userData.scultaMask=new Float32Array(selected.geometry.attributes.position.count);
   selected.userData.scultaMask[0]=1;qaView.updateSculptMaskDisplay(selected);
  });
  if(process.env.SCULTA_ADAPTIVE_CORNERS==='1'){
   // The importer normally indexes meshes. Exercise a live triangle-list
   // geometry supplied directly by an editor operation instead.
   await page.evaluate(()=>{
    const m=qaView.selectedObject,g=m.geometry;
    m.geometry=g.toNonIndexed();g.dispose();
    qaView.topologyByObject.delete(m.uuid);
    qaView.replaceMask(new Float32Array(m.geometry.attributes.position.count));
   });
   await dab();
   const readCorners=()=>page.evaluate(()=>{
    const g=qaView.selectedObject.geometry;
    return {idx:g.index?Array.from(g.index.array):null,
     attributes:Object.fromEntries(Object.entries(g.attributes).map(([name,a])=>[name,Array.from(a.array)]))};
   });
   const before=await readCorners();
   assert.equal(before.idx,null);
   await page.tap('#sculpt-adaptive');
   await page.waitForFunction(()=>!qaView.adaptiveJob);
   assert.match(await page.locator("#sculpt-adaptive-status").textContent(),/Applied/,JSON.stringify(errors));
   const edited=await readCorners();
   assert.ok(edited.idx.length>before.attributes.position.length/3);
   await page.tap('#undo-button');assert.deepEqual(await readCorners(),before);
   await page.tap('#redo-button');assert.deepEqual(await readCorners(),edited);
   assert.deepEqual(errors,[]);
   console.log('PASS live nonindexed corners refine, exact undo and indexed redo');
   return;
  }
  if(process.env.SCULTA_SPATIAL_COMPARE==='1'){
   await page.tap('[data-view=front]');
   const canvas=page.locator('#viewport-canvas');
   await canvas.scrollIntoViewIfNeeded();
   const original=await mesh();
   assert.ok(original.p.length>=4096*3);
   const capture=process.env.SCULTA_SPATIAL_PATH, records=[];
   for(const brush of ['draw','grab','clay']){
    await page.selectOption('#sculpt-brush',brush);
    if(brush==='grab')await page.check('#sculpt-symmetry-x');
    let reference;
    for(const indexed of [false,true]){
     const stats=await canvas.evaluate(async(el,{indexed,capture})=>{
      const {SculptSpatialCache}=await import('/js/sculpt-spatial.mjs');
      const cache=new SculptSpatialCache();
      let queries=0;
      const samples=[];
      const acquire=cache.acquire.bind(cache);
      cache.acquire=(...args)=>{
       if(!indexed)return null;
       const grid=acquire(...args),query=grid.query.bind(grid);
       grid.query=(center,radius)=>{
        queries++;
        const ids=query(center,radius);
        if(capture)samples.push({center:[...center],radius,positions:Array.from(grid.positions),ids:[...ids]});
        return ids;
       };
       return grid;
      };
      qaView.sculptSpatialCache=cache;
      const {x,y,width,height}=el.getBoundingClientRect();
      const start=performance.now();
      try{
       for(let i=0;i<=9;i++){
        const type=i===0?'pointerdown':i===9?'pointerup':'pointermove';
        el.dispatchEvent(new PointerEvent(type,{pointerId:91,pointerType:'pen',isPrimary:true,
         button:0,buttons:i===9?0:1,pressure:i===9?0:.8,bubbles:true,
         clientX:x+width/2+Math.min(i,8)*3-12,clientY:y+height/2}));
       }
       return {queries,ms:performance.now()-start,samples};
      }finally{qaView.sculptSpatialCache=new SculptSpatialCache();}
     },{indexed,capture:!!capture});
     if(indexed&&capture)records.push({brush,samples:stats.samples});
     delete stats.samples;
     assert.equal(stats.queries>0,indexed);
     const edited=await mesh();
     assert.ok(edited.p.some((v,i)=>v!==original.p[i]),brush);
     if(indexed)assert.deepEqual(edited,reference);
     else reference=edited;
     await page.tap('#undo-button');assert.deepEqual(await mesh(),original);
     await page.tap('#redo-button');assert.deepEqual(await mesh(),edited);
     await page.tap('#undo-button');assert.deepEqual(await mesh(),original);
     console.log('Spatial comparison',original.p.length/3,brush,indexed,stats);
    }
    if(brush==='grab')await page.uncheck('#sculpt-symmetry-x');
   }
   assert.deepEqual(errors,[]);
   if(capture)fs.writeFileSync(capture,JSON.stringify(records));
   return;
  }
  if(process.env.SCULTA_PEN_PALM==='1'){
   const c=page.locator('#viewport-canvas');
   await c.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const plain=await mesh();
   const contact=async (type,pointerType,pointerId,pressure,x=0,buttons,primary=true)=>c.evaluate((el,args)=>{
    const [type,pointerType,pointerId,pressure,x,buttons,primary]=args,box=el.getBoundingClientRect();
    const event=new PointerEvent(type,{pointerType,pointerId,pressure,isPrimary:primary,button:0,
     buttons:buttons??(type==='pointerup'||type==='pointercancel'?0:1),bubbles:true,clientX:box.x+box.width/2+x,clientY:box.y+box.height/2});
    // Untrusted pointer IDs have no browser capture for OrbitControls to release.
    if(type==='pointercancel')qaView.handlePointerCancel(event);
    else el.dispatchEvent(event);
   },[type,pointerType,pointerId,pressure,x,buttons,primary]);
   for(const mode of ['sculpt','paint']){
    await page.selectOption('#sculpt-mode',mode);
    const prior=await mesh();
    await contact('pointerdown','pen',79,.8);
    assert.notDeepEqual(await mesh(),prior);
    // The WebView missed the end of the previous contact and reused its id.
    await contact('pointerdown','pen',79,.6,24);
    await contact('pointercancel','pen',79,0);
    assert.deepEqual(await mesh(),prior,'Reused pen ID leaked a '+mode+' dab');
    await contact('pointerdown','pen',79,.8);
    await contact('pointerup','pen',79,0);
    const committed=await mesh();assert.notDeepEqual(committed,prior);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),prior);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),committed);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),prior);
   }
   await page.selectOption('#sculpt-mode','sculpt');
   console.log('PASS reused pen contact cancellation and exact shape/mask history');
   await contact('pointerdown','pen',31,0);
   assert.deepEqual(await mesh(),plain,'Zero pressure must leave geometry unchanged');
   await contact('pointermove','pen',31,.35);
   const low=await mesh();assert.notDeepEqual(low,plain,'A stationary pen can start writing as pressure rises');
   await contact('pointerdown','touch',43,1,20);
   await contact('pointermove','touch',43,1,45);
   assert.deepEqual(await mesh(),low,'Palm contact must not cancel or alter the pen stroke');
   await contact('pointerup','touch',43,0,45);
   await contact('pointerup','pen',31,0);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
   await contact('pointerdown','touch',44,1);
   assert.notDeepEqual(await mesh(),plain);
   await contact('pointerdown','pen',32,0);
   assert.deepEqual(await mesh(),plain,'The pen can take over and roll back a palm-first mark');
   await contact('pointermove','pen',32,1);
   const high=await mesh();
   const strength=(m)=>Math.max(...m.p.map((value,i)=>Math.abs(value-plain.p[i])));
   assert.ok(strength(high)>strength(low)*1.5);
   await contact('pointercancel','pen',32,0);
   await contact('pointerup','touch',44,0);
   assert.deepEqual(await mesh(),plain);
   if(process.env.SCULTA_PEN_HOVER_RECOVERY==='1'){
    const history=()=>page.evaluate(()=>qaView.sculptUndoHistory.length);
    const count=await history();
    await contact('pointerdown','pen',63,.7);
    assert.notDeepEqual(await mesh(),plain);
    await contact('pointermove','pen',63,0,10,0); // no pointerup arrived
    assert.deepEqual(await mesh(),plain,'An interrupted contact must roll back when the pen is hovering.');
    await contact('pointermove','pen',63,1,12); // a stale contact sample
    assert.deepEqual(await mesh(),plain);
    await contact('pointerdown','touch',64,1);
    assert.notDeepEqual(await mesh(),plain,'A fresh finger must not be blocked by an old pen ID.');
    await contact('pointerup','touch',64,0);
    assert.equal(await history(),count+1);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.selectOption('#mask-shape','box');
    await contact('pointerdown','pen',65,.7,-20);
    await contact('pointermove','pen',65,.7,20);
    assert.equal(await page.locator('.mask-outline').count(),1);
    await contact('pointermove','pen',65,0,25,0);
    assert.equal(await page.locator('.mask-outline').count(),0);
    await contact('pointerup','pen',65,0,25);
    assert.deepEqual(await mesh(),plain);
    assert.equal(await history(),count);
    await page.selectOption('#mask-shape','brush');
    await page.selectOption('#sculpt-mode','sculpt');
    console.log('PASS pen hover without pointerup rolls back sculpt and box mask');
   }
   if(process.env.SCULTA_PEN_AFTER_PINCH==='1'){
    const count=await page.evaluate(()=>qaView.sculptUndoHistory.length);
    await contact('pointerdown','touch',66,1,-20);
    await contact('pointerdown','touch',67,1,20,undefined,false);
    await contact('pointermove','touch',67,1,34,undefined,false);
    assert.deepEqual(await mesh(),plain,'Starting a pinch rolls back the first finger dab.');
    await contact('pointerdown','pen',68,.6,0,1,false);
    assert.notDeepEqual(await mesh(),plain,'A contacting non-primary pen takes over after the pinch.');
    await contact('pointerup','touch',66,0,-20);
    await contact('pointerup','touch',67,0,34,undefined,false);
    await contact('pointerup','pen',68,0,0,0,false);
    assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.length),count+1);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    console.log('PASS non-primary pen takes over pinch with one undoable stroke');
   }
   if(process.env.SCULTA_PEN_COALESCED==='1'){
    await contact('pointerdown','pen',39,0);
    const coalesced=async(points)=>c.evaluate((el,points)=>{
     const {x,y,width,height}=el.getBoundingClientRect();
     const options={pointerType:'pen',clientX:x+width/2,clientY:y+height/2,isPrimary:true,button:0,buttons:1,bubbles:true};
     const event=new PointerEvent('pointermove',{...options,pointerId:39,pressure:0});
     Object.defineProperty(event,'getCoalescedEvents',{value:()=>points.map(([pointerId,pressure])=>
       new PointerEvent('pointermove',{...options,pointerId,pressure}))});
     el.dispatchEvent(event);
    },points);
    await coalesced([[81,1],[39,0]]);
    assert.deepEqual(await mesh(),plain,'Ignore samples from another pen.');
    await coalesced([[39,.75],[39,0]]);
    assert.notDeepEqual(await mesh(),plain,'The coalesced pressure peak must reach the live stroke.');
    await contact('pointerup','pen',39,0);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await contact('pointerdown','pen',39,0);
    await coalesced([[39,0],[81,1],[39,.75],[39,0],[39,0],[39,0],[39,0],[39,0]]);
    assert.notDeepEqual(await mesh(),plain,'A noncentral pressure peak must survive bounded coalescing.');
    await contact('pointerup','pen',39,0);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    console.log('PASS coalesced pen pressure peak, wrong-pointer refusal and single-stroke undo');
   }
   if(process.env.SCULTA_SCULPT_MODE_INTERRUPT==='1'){
    await contact('pointerdown','pen',54,1);
    assert.notDeepEqual(await mesh(),plain,'The first dab must have really changed the mesh.');
    await page.selectOption('#sculpt-mode','paint');
    assert.deepEqual(await mesh(),plain,'Switching modes must roll back an unfinished stroke.');
    await contact('pointermove','pen',54,1,20);
    await contact('pointerup','pen',54,0,20);
    assert.deepEqual(await mesh(),plain);
    await page.selectOption('#sculpt-mode','sculpt');
    await contact('pointerdown','pen',55,1);
    assert.notDeepEqual(await mesh(),plain);
    await page.check('#sculpt-symmetry-x');
    assert.deepEqual(await mesh(),plain,'Changing symmetry must roll back the unfinished asymmetric stroke.');
    await contact('pointerup','pen',55,0);
    await page.uncheck('#sculpt-symmetry-x');
    console.log('PASS mode and symmetry edits cancel uncommitted pen dabs');
   }
   if(process.env.SCULTA_DENSE_IDLE_BRUSH==='1'){
    const info=await page.evaluate(async()=>{
     const {SculptSpatialIndex}=await import('/js/sculpt-spatial.mjs');
     const query=SculptSpatialIndex.prototype.query,strength=qaView.sculptSettings.strength;
     window.qaIdleQueries=0;
     SculptSpatialIndex.prototype.query=function(...args){qaIdleQueries++;return query.apply(this,args);};
     window.qaRestoreIdle=()=>{SculptSpatialIndex.prototype.query=query;qaView.updateSculptSettings({strength});};
     qaView.updateSculptSettings({strength:0});
     return {count:qaView.selectedObject.geometry.attributes.position.count,history:qaView.sculptUndoHistory.length};
    });
    assert.ok(info.count>=4096);
    await contact('pointerdown','pen',79,1);
    await contact('pointermove','pen',79,1,25);
    await contact('pointerup','pen',79,0,25);
    assert.deepEqual(await mesh(),plain);
    const stats=await page.evaluate(()=>{
     qaRestoreIdle();return {queries:qaIdleQueries,history:qaView.sculptUndoHistory.length};
    });
    assert.deepEqual(stats,{queries:0,history:info.history});
    console.log('PASS dense zero-strength stroke performs no candidate queries or edits');
   }
   if(process.env.SCULTA_COINCIDENT_BRUSH_CENTERS==='1'){
    await page.tap('[data-view=front]');
    await page.check('#sculpt-symmetry-x');
    await page.check('#sculpt-symmetry-y');
    await page.evaluate(async()=>{
     const {SculptSpatialIndex}=await import('/js/sculpt-spatial.mjs'),view=qaView;
     const query=SculptSpatialIndex.prototype.query,hit=view.sculptHitFromEvent;
     window.qaCoincidentQueries=0;
     SculptSpatialIndex.prototype.query=function(...args){qaCoincidentQueries++;return query.apply(this,args);};
     // Use the exact symmetry intersection; screen projection can land a few
     // ulps off-axis in the synthetic input fixture.
     view.sculptHitFromEvent=e=>{
      const sample=hit.call(view,e);
      if(sample)sample.localPoint.set(0,0,0);
      return sample;
     };
     window.qaRestoreCoincident=()=>{SculptSpatialIndex.prototype.query=query;view.sculptHitFromEvent=hit;};
    });
    await contact('pointerdown','pen',80,1);
    await contact('pointerup','pen',80,0);
    const raised=await mesh();
    assert.notDeepEqual(raised,plain);
    assert.equal(await page.evaluate(()=>{return qaCoincidentQueries;}),1);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),raised);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.selectOption('#sculpt-brush','rotate');
    await contact('pointerdown','pen',81,1);
    await contact('pointerup','pen',81,0);
    const rotated=await mesh();
    assert.notDeepEqual(rotated,plain);
    const pairs=new Map();
    for(let i=0;i<plain.p.length;i+=3){
     const x=plain.p[i],y=plain.p[i+1],key=Math.abs(x)+':'+Math.abs(y);
     const point=[Math.abs(rotated.p[i]),Math.abs(rotated.p[i+1]),rotated.p[i+2]];
     if(pairs.has(key))assert.deepEqual(point,pairs.get(key));
     pairs.set(key,point);
    }
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),rotated);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.selectOption('#sculpt-brush','draw');
    await page.evaluate(()=>qaRestoreCoincident());
    await page.uncheck('#sculpt-symmetry-x');
    await page.uncheck('#sculpt-symmetry-y');
    console.log('PASS coincident mirror stamps share one active dense query and exact history');
   }
   if(process.env.SCULTA_GRAB_MIRROR_SEAM==='1'){
    await page.tap('[data-view=front]');
    await page.check('#sculpt-symmetry-x');
    await page.selectOption('#sculpt-brush','grab');
    await contact('pointerdown','pen',78,1,5);
    await contact('pointermove','pen',78,1,25);
    await contact('pointerup','pen',78,0,25);
    const grabbed=await mesh();
    assert.notDeepEqual(grabbed,plain);
    const seam=plain.p.filter((v,i)=>i%3===0&&v===0);
    assert.ok(seam.length>0);
    assert.ok(plain.p.every((x,i)=>i%3!==0||x!==0||grabbed.p[i]===0),
      'Mirrored Grab must not pull the original seam off the symmetry plane.');
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),grabbed);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.selectOption('#sculpt-brush','draw');
    await page.uncheck('#sculpt-symmetry-x');
    console.log('PASS live mirrored Grab keeps the center seam and exact history');
   }
   if(process.env.SCULTA_SHAPE_PRESSURE_BRIDGE==='1'){
    assert.ok(segments>=32,'Use a dense mesh to measure the pressure ramp.');
    await page.tap('[data-view=front]');
    const settings=await page.evaluate(()=>{
     const {radius,spacing}=qaView.sculptSettings;
     qaView.updateSculptSettings({radius:.16,spacing:.7});
     return {radius,spacing};
    });
    async function travel(id,pressure) {
     await contact('pointerdown','pen',id,pressure,-32);
     await contact('pointermove','pen',id,1,32);
     await contact('pointerup','pen',id,0,32);
     const result=await mesh();
     await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
     return result;
    }
    const ramp=await travel(74,.1),flat=await travel(75,1);
    const delta=(x,m)=>Math.max(...m.p.map((v,i)=>i%3===2&&Math.abs(plain.p[i-2]-x)<.031
      ?Math.abs(v-plain.p[i]):0));
    const early=delta(-.1875,ramp)/delta(-.1875,flat);
    const late=delta(.1875,ramp)/delta(.1875,flat);
    assert.ok(early>.1&&early<.65&&late>early+.15&&late<=1,JSON.stringify({early,late}));
    await page.evaluate(()=>{
     const hit=qaView.sculptHitFromEvent;
     window.qaRestorePressureHit=()=>{qaView.sculptHitFromEvent=hit;};
     qaView.sculptHitFromEvent=e=>e instanceof PointerEvent?hit.call(qaView,e):null;
    });
    const separatedRamp=await travel(76,.1),separatedFlat=await travel(77,1);
    assert.ok(delta(-.375,separatedRamp)<delta(-.375,separatedFlat));
    assert.ok(delta(.375,separatedRamp)>0);
    assert.equal(delta(.375,separatedRamp),delta(.375,separatedFlat),'A gap must not weaken the real endpoint.');
    assert.equal(delta(0,separatedRamp),0,'No bridge may be painted across a missed hit.');
    await page.evaluate(()=>qaRestorePressureHit());
    await page.evaluate(settings=>qaView.updateSculptSettings(settings),settings);
    console.log('PASS live Draw interpolates pressure between pen hits',JSON.stringify({early,late}));
   }
   if(process.env.SCULTA_BRUSH_SWITCH_INTERRUPT==='1'){
    const count=await page.evaluate(()=>qaView.sculptUndoHistory.length);
    await contact('pointerdown','pen',71,1);
    assert.notDeepEqual(await mesh(),plain,'The first draw dab must change the mesh.');
    await page.selectOption('#sculpt-brush','smooth');
    assert.deepEqual(await mesh(),plain,'Switching kernels must roll back the interrupted stroke.');
    await contact('pointermove','pen',71,1,20);
    await contact('pointerup','pen',71,0,20);
    assert.deepEqual(await mesh(),plain);
    assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.length),count);
    await page.selectOption('#sculpt-brush','draw');
    await contact('pointerdown','pen',72,1);
    await contact('pointerup','pen',72,0);
    const drawn=await mesh();
    assert.notDeepEqual(drawn,plain);
    await page.selectOption('#sculpt-brush','smooth');
    await contact('pointerdown','pen',73,1);
    await contact('pointerup','pen',73,0);
    const smoothed=await mesh();
    assert.notDeepEqual(smoothed,drawn,'A fresh Smooth stroke must use prepared neighbors.');
    await page.tap('#undo-button');assert.deepEqual(await mesh(),drawn);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),smoothed);
    await page.tap('#undo-button');await page.tap('#undo-button');
    assert.deepEqual(await mesh(),plain);
    await page.selectOption('#sculpt-brush','draw');
    console.log('PASS changing sculpt kernels cancels stale contact; fresh Smooth has exact history');
   }
   if(process.env.SCULTA_MASK_SHAPE_INTERRUPT==='1'){
    const history=()=>page.evaluate(()=>qaView.sculptUndoHistory.length);
    const count=await history();
    await page.selectOption('#mask-shape','box');
    await contact('pointerdown','pen',56,1,-30);
    await contact('pointermove','pen',56,1,30);
    assert.equal(await page.locator('.mask-outline').count(),1);
    await page.selectOption('#mask-shape','lasso');
    assert.equal(await page.locator('.mask-outline').count(),0,'Selecting lasso must cancel the previous box.');
    await contact('pointerup','pen',56,0,45);
    assert.deepEqual(await mesh(),plain);
    assert.equal(await history(),count);
    await contact('pointerdown','pen',57,1,-20);
    assert.equal(await page.evaluate(()=>qaView.shapeDrag.shape),'lasso');
    await contact('pointercancel','pen',57,0);
    assert.equal(await page.locator('.mask-outline').count(),0);
    await page.selectOption('#mask-shape','brush');
    await page.selectOption('#sculpt-mode','sculpt');
    console.log('PASS switching mask shapes clears stale outlines and does not add undo');
   }
   if(process.env.SCULTA_SCULPT_RAY_GAP==='1'){
    await page.tap('[data-view=front]');
    await page.evaluate(()=>{
     const radius=document.querySelector('#sculpt-radius');
     window.qaOldRayRadius=radius.value;radius.value='.16';
     window.qaOldShapeSpacing=qaView.sculptSettings.spacing;qaView.updateSculptSettings({spacing:.7});
     radius.dispatchEvent(new Event('input',{bubbles:true}));
     const hit=qaView.sculptHitFromEvent.bind(qaView);
     window.qaShapeGap=false;
     qaView.sculptHitFromEvent=(e)=>qaShapeGap&&!(e instanceof PointerEvent)?null:hit(e);
    });
    const center=plain.p.findIndex((v,i)=>i%3===0&&Math.abs(v)<.001&&Math.abs(plain.p[i+1])<.001);
    assert.ok(center>=0);
    await contact('pointerdown','pen',60,1,-35);
    await contact('pointermove','pen',60,1,35);
    await contact('pointerup','pen',60,0,35);
    assert.notEqual((await mesh()).p[center+2],plain.p[center+2],'A continuous sculpt stroke should fill the center.');
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.evaluate(()=>{qaShapeGap=true;});
    await contact('pointerdown','pen',60,1,-35);
    await contact('pointermove','pen',60,1,35);
    await contact('pointerup','pen',60,0,35);
    const after=await mesh();
    assert.equal(after.p[center+2],plain.p[center+2],'A shape stroke must not bridge a missed ray.');
    assert.notDeepEqual(after,plain,'Both real pointer dabs still apply.');
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    if(process.env.SCULTA_GRAB_RAY_GAP==='1'){
     await page.selectOption('#sculpt-brush','grab');
     await page.evaluate(()=>{qaShapeGap=false;});
     await contact('pointerdown','pen',62,1,-35);
     await contact('pointermove','pen',62,1,35);
     await contact('pointerup','pen',62,0,35);
     assert.notDeepEqual(await mesh(),plain,'A continuous Grab must move geometry.');
     await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
     const before=await page.evaluate(()=>qaView.sculptUndoHistory.length);
     await page.evaluate(()=>{qaShapeGap=true;});
     await contact('pointerdown','pen',62,1,-35);
     await contact('pointermove','pen',62,1,35);
     await contact('pointerup','pen',62,0,35);
     assert.deepEqual(await mesh(),plain,'Grab cannot apply displacement across the break.');
     assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.length),before);
     await page.selectOption('#sculpt-brush','draw');
     console.log('PASS Grab resets displacement at a missed intermediate ray');
    }
    if(process.env.SCULTA_MIRRORED_RAY_GAP==='1'){
     await page.check('#sculpt-symmetry-x');
     await page.evaluate(()=>{qaShapeGap=true;});
     await contact('pointerdown','pen',69,1,-35);
     await contact('pointermove','pen',69,1,35);
     await contact('pointerup','pen',69,0,35);
     const mirrored=await mesh();
     assert.equal(mirrored.p[center+2],plain.p[center+2]);
     const changed=mirrored.p.filter((v,i)=>v!==plain.p[i]);
     assert.ok(changed.length>=2,'The real dabs must still deform both reflected sides.');
     const pairs=await page.evaluate(()=>{
      const pos=qaView.selectedObject.geometry.attributes.position.array;
      return Array.from({length:pos.length/3},(_,i)=>[pos[3*i],pos[3*i+1],pos[3*i+2]]);
     });
     const positive=pairs.filter(([x])=>x>1e-6);
     assert.ok(positive.length>0&&positive.every(([x,y,z])=>pairs.some(([u,v,w])=>
      Math.abs(u+x)<1e-6&&Math.abs(v-y)<1e-6&&Math.abs(w-z)<1e-6)),'The interrupted result stays reflected.');
     await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
     await page.uncheck('#sculpt-symmetry-x');
     console.log('PASS mirrored sculpt keeps both sides exact across a missed intermediate ray');
    }
    await page.evaluate(()=>{
     qaShapeGap=false;
     qaView.updateSculptSettings({spacing:qaOldShapeSpacing});
     const radius=document.querySelector('#sculpt-radius');radius.value=qaOldRayRadius;
     radius.dispatchEvent(new Event('input',{bubbles:true}));
    });
    console.log('PASS shape stroke bridges continuous surface but not a missed intermediate ray');
   }
   if(process.env.SCULTA_MASK_STROKE_GAP==='1'){
    await page.tap('[data-view=front]');
    await page.selectOption('#sculpt-mode','paint');
    await page.evaluate(()=>{
     const input=document.querySelector('#sculpt-radius');
     window.qaGapRadius=input.value;
     input.value='.16';input.dispatchEvent(new Event('input',{bubbles:true}));
     window.qaGapSteps=qaView.sculptSettings.spacing;
     qaView.updateSculptSettings({spacing:.7});
    });
    await contact('pointerdown','pen',58,1,-35);
    await contact('pointermove','pen',58,1,35);
    await contact('pointerup','pen',58,0,35);
    const masked=await mesh();
    assert.ok(masked.mask.some((m,i)=>Math.abs(masked.p[i*3])<.001&&Math.abs(masked.p[i*3+1])<.001&&m>0),
      'The center vertex between the two fast samples must receive mask paint.');
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    if(process.env.SCULTA_MASK_SURFACE_JUMP==='1'){
     await page.evaluate(()=>{
      const hit=qaView.sculptHitFromEvent.bind(qaView);
      window.qaRestoreJump=()=>{qaView.sculptHitFromEvent=hit;};
      qaView.sculptHitFromEvent=(event)=>{
       const found=hit(event);
       // An intermediate ray briefly hits a folded-back section of the same mesh.
       if(found&&!(event instanceof PointerEvent))found.localPoint.z+=3;
       return found;
      };
     });
     await contact('pointerdown','pen',59,1,-35);
     await contact('pointermove','pen',59,1,35);
     await contact('pointerup','pen',59,0,35);
     await page.evaluate(()=>qaRestoreJump());
     const interrupted=await mesh();
     if(segments!==4){
      await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
      await contact('pointerdown','pen',60,1,-35);
      await contact('pointerup','pen',60,0,-35);
      await contact('pointerdown','pen',61,1,35);
      await contact('pointerup','pen',61,0,35);
      assert.deepEqual(await mesh(),interrupted,'A discontinuity must paint only the two endpoint footprints.');
      await page.tap('#undo-button');
     }else
     assert.equal(interrupted.mask.filter((v,i)=>v!==plain.mask[i]).length,2,
      'Out-of-reach intermediate hits must not stamp fallback faces.');
     await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
     console.log('PASS mask stroke refuses an intermediate surface jump without dropping endpoints');
    }
    await page.evaluate(()=>{
     const radius=document.querySelector('#sculpt-radius');
     radius.value=qaGapRadius;radius.dispatchEvent(new Event('input',{bubbles:true}));
     qaView.updateSculptSettings({spacing:qaGapSteps});
    });
    await page.selectOption('#sculpt-mode','sculpt');
    console.log('PASS fast mask stroke fills the middle with one undo entry');
   }
   if(process.env.SCULTA_MASK_FILTER_INTERRUPT==='1'){
    await contact('pointerdown','pen',61,1);
    assert.notDeepEqual(await mesh(),plain);
    await page.tap('#sculpt-mask-invert');
    await contact('pointerup','pen',61,0);
    const filtered=await mesh();
    assert.deepEqual(filtered.p,plain.p);
    assert.deepEqual(filtered.mask,plain.mask.map(v=>1-v));
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    console.log('PASS mask filter cancels pending sculpt stroke before replacing protection');
   }
   if(process.env.SCULTA_SCULPT_LOST_CAPTURE==='1'){
    await contact('pointerdown','pen',33,1);
    assert.notDeepEqual(await mesh(),plain);
    await contact('lostpointercapture','pen',33,0);
    assert.deepEqual(await mesh(),plain,'Losing pen capture must roll back an uncommitted stroke.');
    await contact('pointermove','pen',33,1,20);
    assert.deepEqual(await mesh(),plain,'Stale pen samples after capture loss must be ignored.');
   }
   if(process.env.SCULTA_SCULPT_BACKGROUND==='1'){
    const interrupt=async(kind)=>page.evaluate(kind=>{
     if(kind!=='hidden'){window.dispatchEvent(new Event(kind));return;}
     Object.defineProperty(document,'hidden',{value:true,configurable:true});
     try{document.dispatchEvent(new Event('visibilitychange'));}
     finally{delete document.hidden;}
    },kind);
    const history=()=>page.evaluate(()=>qaView.sculptUndoHistory.length);
    const count=await history();
    for(const [pointer,kind] of [[71,'blur'],[72,'hidden'],[75,'sculta-native-pause']]){
     await contact('pointerdown','pen',pointer,1);
     assert.notDeepEqual(await mesh(),plain);
     await interrupt(kind);
     assert.deepEqual(await mesh(),plain,'Backgrounding must roll back an unfinished pen stroke.');
     await contact('pointermove','pen',pointer,1,25);
     await contact('pointerup','pen',pointer,0,25);
     assert.deepEqual(await mesh(),plain,'Stale samples cannot revive an interrupted gesture.');
     assert.equal(await history(),count);
    }
    await page.selectOption('#sculpt-mode','paint');
    await contact('pointerdown','pen',73,1);
    assert.notDeepEqual(await mesh(),plain);
    await interrupt('hidden');
    assert.deepEqual(await mesh(),plain,'Backgrounding must restore the exact prior mask.');
    await contact('pointerup','pen',73,0);
    assert.equal(await history(),count);
    await page.selectOption('#mask-shape','box');
    await contact('pointerdown','pen',74,1);
    assert.equal(await page.locator('.mask-outline').count(),1);
    await interrupt('blur');
    assert.equal(await page.locator('.mask-outline').count(),0);
    await contact('pointerup','pen',74,0,35);
    assert.equal(await history(),count);
    assert.deepEqual(await mesh(),plain);
    await page.selectOption('#mask-shape','brush');
    await page.selectOption('#sculpt-mode','sculpt');
    console.log('PASS focus/visibility loss restores unfinished pen and mask edits without adding history');
   }
   await dab();assert.notDeepEqual(await mesh(),plain,'A fresh finger works again after pen cancellation');
   await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
   console.log('PASS simulated pen pressure, palm-first takeover, palm rejection, and finger recovery');
  }
  if(process.env.SCULTA_MASK_NOOP==='1'){
   const originalMask=await page.evaluate(()=>{
    const view=qaView,m=view.selectedObject,g=m.geometry,attr=g.attributes.position;
    const before=Array.from(m.userData.scultaMask);
    view.replaceMask(new Float32Array(attr.count).fill(1));
    window.noop={geometry:g,normal:g.computeVertexNormals,bounds:g.computeBoundingSphere,
      normalCalls:0,boundsCalls:0,version:attr.version};
    g.computeVertexNormals=function(...args){noop.normalCalls++;return noop.normal.apply(this,args);};
    g.computeBoundingSphere=function(...args){noop.boundsCalls++;return noop.bounds.apply(this,args);};
    return before;
   });
   const covered=await mesh();await dab();
   assert.deepEqual(await mesh(),covered);
   const work=await page.evaluate(()=>{
    const {geometry:g,normal,bounds,normalCalls,boundsCalls,version}=noop;
    g.computeVertexNormals=normal;g.computeBoundingSphere=bounds;
    return {normalCalls,boundsCalls,positionWrites:g.attributes.position.version-version};
   });
   assert.deepEqual(work,{normalCalls:0,boundsCalls:0,positionWrites:0},'A fully masked dab must not rebuild normals, bounds or GPU positions.');
   await page.evaluate(mask=>qaView.replaceMask(Float32Array.from(mask)),originalMask);
   console.log('PASS fully protected dab performs no normal, sphere or position-buffer updates');
  }
  if(process.env.SCULTA_LOCAL_MASK_UPLOADS==='1'){
   await page.selectOption('#sculpt-mode','paint');
   const trackRay=process.env.SCULTA_MASK_RAY_INDEX==='1';
   if(trackRay){
    const ready=()=>page.evaluate(()=>qaView.sculptMaskRays?.entry?.mesh===qaView.selectedObject);
    for(let attempt=0;attempt<150&&!await ready();attempt++)await page.waitForTimeout(50);
    assert.ok(await ready(),'The dense mask ray cache must warm while the editor is idle.');
    await page.evaluate(()=>{
     const cache=qaView.sculptMaskRays,find=cache.find;
     window.maskRayChecks=[];
     cache.find=function(mesh,ray,allowed){
      const result=find.call(this,mesh,ray,allowed);
      if(result!==undefined){
       const reference=ray.intersectObject(mesh,false).find(hit=>allowed(hit.faceIndex));
       window.maskRayChecks.push({matches:result?.faceIndex===reference?.faceIndex&&
        (!result||result.point.distanceTo(reference.point)<1e-6),triangles:cache.triangleTests,
        result:result?.faceIndex,reference:reference?.faceIndex,
        position:result?.point?.toArray(),target:reference?.point?.toArray(),
        near:ray.near,far:Number.isFinite(ray.far)?ray.far:null,side:mesh.material.side});
      }
      return result;
     };
    });
   }
   const canvas=page.locator('#viewport-canvas');
   await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const box=await canvas.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
   const touch=await page.context().newCDPSession(page);
   const original=await mesh();
   const priorRadius=await page.evaluate(()=>{
    const radius=document.querySelector('#sculpt-radius'),old=radius.value;
    radius.value=.13;radius.dispatchEvent(new Event('input',{bubbles:true}));
    const source=qaView.selectedObject;
    const attribute=source.children.find(x=>x.name==='Sculta Sculpt Mask Preview').geometry.attributes.scultaMask;
    if(attribute.count<4096)throw Error('Use a dense indexed mask fixture.');
    const context=qaView.renderer.getContext(),upload=context.bufferSubData,records=[],frames=[];
    context.bufferSubData=function(...args){
     if(args[2]===attribute.array)records.push((args[4]??attribute.count)*4);
     return upload.apply(this,args);
    };
    window.localMaskUploads={records,frames,total:attribute.array.byteLength,restore:()=>{context.bufferSubData=upload;}};
    return old;
   });
   await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   for(const delta of [8,16,24,32,40]){
    await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+delta,y}]});
    await page.evaluate(async()=>{
     await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
     localMaskUploads.frames.push(localMaskUploads.records.length);
    });
   }
   const report=await page.evaluate(()=>{
    const {records,frames,total,restore}=localMaskUploads;restore();
    return {total,updates:frames.slice(1).map((end,i)=>records.slice(frames[i],end).reduce((a,b)=>a+b,0))};
   });
   assert.ok(report.updates.filter(bytes=>bytes>0&&bytes<report.total*.25).length>=2,
    JSON.stringify({report,checks:await page.evaluate(()=>window.maskRayChecks),changed:(await mesh()).mask.filter((v,i)=>v!==original.mask[i]).length,errors}));
   assert.notDeepEqual((await mesh()).mask,original.mask);
   if(trackRay){
    const checks=await page.evaluate(()=>maskRayChecks);
    assert.ok(checks.length>=4&&checks.every(c=>c.matches&&c.triangles<150),JSON.stringify(checks));
    console.log('PASS warm mask ray checks:',JSON.stringify(checks));
   }
   await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await page.tap('#undo-button');assert.deepEqual(await mesh(),original);
   await page.selectOption('#sculpt-mode','sculpt');
   await page.evaluate(prior=>{
    const radius=document.querySelector('#sculpt-radius');radius.value=prior;radius.dispatchEvent(new Event('input',{bubbles:true}));
   },priorRadius);
   console.log('PASS localized dense mask paint with exact undo:',JSON.stringify(report));
  }
  if(process.env.SCULTA_RAY_CACHE_MISS==='1'){
   const canvas=page.locator('#viewport-canvas');
   await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const misses=await page.evaluate(async()=>{
    const {SculptMaskRayCache}=await import('/js/sculpt-mask-ray.mjs');
    const pending=[],cache=new SculptMaskRayCache(fn=>pending.push(fn)),mesh=qaView.selectedObject;
    cache.warm(mesh);while(pending.length)pending.shift()();
    if(!cache.entry)throw Error('Use an eligible dense test fixture.');
    const oldCache=qaView.sculptMaskRays,native=qaView.raycaster.intersectObject;
    let fallbacks=0;
    qaView.sculptMaskRays=cache;
    qaView.raycaster.intersectObject=function(...args){fallbacks++;return native.apply(this,args);};
    const rect=qaView.canvas.getBoundingClientRect(),point={clientX:rect.left-50,clientY:rect.top-50};
    const miss=qaView.sculptHitFromEvent(point);
    const warmCalls=fallbacks;
    cache.clear();
    const cold=qaView.sculptHitFromEvent(point);
    qaView.raycaster.intersectObject=native;qaView.sculptMaskRays=oldCache;
    return {miss:miss===null,cold:cold===null,warmCalls,coldCalls:fallbacks-warmCalls};
   });
   assert.deepEqual(misses,{miss:true,cold:true,warmCalls:0,coldCalls:1});
   console.log('PASS cached sculpt miss avoids a second full raycast');
  }
  if(process.env.SCULTA_LOCAL_NORMALS==='1'){
   const canvas=page.locator('#viewport-canvas');
   await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const rect=await canvas.boundingBox(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;
   const session=await page.context().newCDPSession(page);
   const prior=await mesh();
   const previous=await page.evaluate(()=>{
    const radius=document.querySelector('#sculpt-radius'),previous=radius.value;
    radius.value=.15;radius.dispatchEvent(new Event('input',{bubbles:true}));
    const g=qaView.selectedObject.geometry;
    assertFixture(g.attributes.position.count>=4096&&g.index);
    window.normalWork={g,full:g.computeVertexNormals,calls:0};
    g.computeVertexNormals=function(...a){normalWork.calls++;return normalWork.full.apply(this,a);};
    function assertFixture(ok){if(!ok)throw Error('Use a dense indexed sculpt fixture');}
    return previous;
   });
   const trackRefit=process.env.SCULTA_SCULPT_RAY_REFIT==='1';
   if(trackRefit){
    await page.evaluate(()=>qaView.sculptMaskRays.warm(qaView.selectedObject));
    const ready=()=>page.evaluate(()=>qaView.sculptMaskRays?.entry?.mesh===qaView.selectedObject);
    for(let attempt=0;attempt<150&&!await ready();attempt++)await page.waitForTimeout(50);
    assert.ok(await ready());
    await page.evaluate(()=>{
     const cache=qaView.sculptMaskRays,find=cache.find,refit=cache.refit;
     window.shapePickChecks={picks:[],refits:[]};
     cache.find=function(mesh,ray,allowed){
      const result=find.call(this,mesh,ray,allowed);
      if(result!==undefined){
       const reference=ray.intersectObject(mesh,false).find(hit=>allowed(hit.faceIndex));
       shapePickChecks.picks.push({matches:result?.faceIndex===reference?.faceIndex&&
        (!result||result.point.distanceTo(reference.point)<1e-6),triangles:cache.triangleTests});
      }
      return result;
     };
     cache.refit=function(mesh,moved){
      const result=refit.call(this,mesh,moved);
      shapePickChecks.refits.push({result,leaves:cache.refittedLeaves});
      return result;
     };
    });
   }
   const trackUploads=process.env.SCULTA_SCULPT_UPLOADS==='1';
   if(trackUploads)await page.evaluate(()=>{
    const {g}=normalWork,context=qaView.renderer.getContext(),original=context.bufferSubData,records=[];
    context.bufferSubData=function(...args){
     const view=args[2],attrs=g.attributes;
     const kind=view===attrs.position.array?'position':view===attrs.normal.array?'normal':null;
     if(kind)records.push({kind,total:view.byteLength,bytes:(args[4]??view.length)*view.BYTES_PER_ELEMENT});
     return original.apply(this,args);
    };
    window.localSculptUpload={records,frames:[],restore:()=>{context.bufferSubData=original;}};
   });
   await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   for(const shift of [7,14,21,28,35]){
     await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+shift,y}]});
     if(trackUploads)await page.evaluate(async()=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      localSculptUpload.frames.push(localSculptUpload.records.length);
     });
   }
   if(trackUploads){
    const {records,frames}=await page.evaluate(()=>{
     localSculptUpload.restore();return localSculptUpload;
    });
    const warmed=[];
    for(let i=1;i<frames.length;i++){
     const frame=records.slice(frames[i-1],frames[i]);
     const positions=frame.filter(r=>r.kind==='position'),normals=frame.filter(r=>r.kind==='normal');
     if(positions.length&&normals.length){
      const sum=items=>items.reduce((s,r)=>s+r.bytes,0);
      const full=positions[0].total+normals[0].total;
      const bytes=sum(positions)+sum(normals);
      if(bytes<full*.5)warmed.push({bytes,full});
     }
    }
    assert.ok(warmed.length>=2,JSON.stringify({frames,records}));
    console.log('Warm GPU upload totals:',JSON.stringify(warmed));
   }
   if(trackRefit){
    const checks=await page.evaluate(()=>shapePickChecks);
    assert.ok(checks.picks.length>=4&&checks.picks.every(p=>p.matches&&p.triangles<150),JSON.stringify(checks));
    assert.ok(checks.refits.length>=4&&checks.refits.every(r=>r.result&&r.leaves>0&&r.leaves<1000),JSON.stringify(checks));
    console.log('PASS dense sculpt ray queries and leaf refits:',JSON.stringify(checks));
   }
   assert.notDeepEqual(await mesh(),prior);
   const result=await page.evaluate(()=>{
    const {g,full,calls}=normalWork;
    const reference=g.clone();full.call(reference);
    const exact=g.attributes.normal.array.every((v,i)=>Math.abs(v-reference.attributes.normal.array[i])<2e-7);
    reference.dispose();return {calls,exact};
   });
   assert.deepEqual(result,{calls:1,exact:true},'Only the cold dab may use a full rebuild; local normals match Three.js.');
   await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await page.tap('#undo-button');
   assert.deepEqual(await mesh(),prior);
   if(process.env.SCULTA_RAY_AFTER_HISTORY==='1'){
    const valid=()=>page.evaluate(()=>{
     const {canvas,selectedObject,raycaster,sculptMaskRays}=qaView,rect=canvas.getBoundingClientRect();
     const event={clientX:rect.left+rect.width*.55,clientY:rect.top+rect.height*.52};
     const chosen=qaView.sculptHitFromEvent(event);
     const indexed=sculptMaskRays.find(selectedObject,raycaster,()=>true);
     const exact=raycaster.intersectObject(selectedObject,false)[0];
     return !!chosen&&!!indexed&&indexed.faceIndex===exact.faceIndex&&indexed.point.distanceTo(exact.point)<1e-6;
    });
    assert.equal(await valid(),true,'The warm sculpt index must survive undo with the exact pick.');
    await page.tap('#redo-button');assert.equal(await valid(),true);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),prior);
    console.log('PASS warm sculpt ray index survives exact undo and redo');
   }
   await page.evaluate(previous=>{
    normalWork.g.computeVertexNormals=normalWork.full;
    const radius=document.querySelector('#sculpt-radius');
    radius.value=previous;radius.dispatchEvent(new Event('input',{bubbles:true}));
   },previous);
   console.log('PASS dense touch stroke uses local normals equivalent to a whole mesh rebuild');
  }
  if(process.env.SCULTA_SCULPT_BOUNDS==='1'){
   const canvas=page.locator('#viewport-canvas');
   await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const rect=await canvas.boundingBox(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;
   const session=await page.context().newCDPSession(page);
   const prior=await mesh();
   await page.evaluate(()=>{
    const g=qaView.selectedObject.geometry;
    window.boundsWork={g,box:g.computeBoundingBox,sphere:g.computeBoundingSphere,boxCalls:0,sphereCalls:0};
    g.computeBoundingBox=function(...a){boundsWork.boxCalls++;return boundsWork.box.apply(this,a);};
    g.computeBoundingSphere=function(...a){boundsWork.sphereCalls++;return boundsWork.sphere.apply(this,a);};
   });
   await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   for(const shift of [12,24,36])await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+shift,y}]});
   assert.notDeepEqual(await mesh(),prior,'The bounded test stroke must actually move vertices.');
   const dragging=await page.evaluate(async()=>{
    const {Vector3}=await import('/vendor/three/build/three.module.js');
    const {g,boxCalls,sphereCalls}=boundsWork,attr=g.attributes.position,p=new Vector3();
    const covered=Array.from({length:attr.count},(_,i)=>p.fromBufferAttribute(attr,i).clone()).every(v=>
      g.boundingBox.containsPoint(v)&&v.distanceTo(g.boundingSphere.center)<=g.boundingSphere.radius+1e-7);
    return {boxCalls,sphereCalls,covered};
   });
   assert.deepEqual(dragging,{boxCalls:1,sphereCalls:0,covered:true},'Use conservative bounds without rescanning the mesh on each dab.');
   await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   const finished=await page.evaluate(async()=>{
    const {BufferGeometry}=await import('/vendor/three/build/three.module.js');
    const {g,box,sphere,boxCalls,sphereCalls}=boundsWork;
    g.computeBoundingBox=box;g.computeBoundingSphere=sphere;
    const fresh=new BufferGeometry();fresh.setAttribute('position',g.attributes.position);
    fresh.computeBoundingBox();fresh.computeBoundingSphere();
    return {boxCalls,sphereCalls,exact:g.boundingBox.equals(fresh.boundingBox)&&g.boundingSphere.equals(fresh.boundingSphere)};
   });
   assert.deepEqual(finished,{boxCalls:2,sphereCalls:1,exact:true});
   await page.tap('#undo-button');
   await page.waitForFunction(values=>qaView.selectedObject.geometry.attributes.position.array.every((n,i)=>n===values[i]),prior.p);
   assert.deepEqual(await mesh(),prior);
   console.log('PASS local stroke bounds contain moved vertices and settle exactly once on release');
  }
  if(process.env.SCULTA_NEIGHBOR_STAGE==='1'){
   const base=await mesh();
   await page.selectOption('#sculpt-brush','draw');
   await dab();
   const bumped=await mesh();
   assert.notDeepEqual(bumped.p,base.p);
   await page.selectOption('#sculpt-brush','smooth');
   await dab();
   const smooth=await mesh();
   assert.notDeepEqual(smooth.p,bumped.p);
   await page.evaluate(()=>{window.qaNeighbors=qaView.getSculptNeighbors(qaView.selectedObject);});
   await dab();
   assert.ok(await page.evaluate(()=>qaView.getSculptNeighbors(qaView.selectedObject)===window.qaNeighbors));
   await page.tap('#undo-button');assert.deepEqual(await mesh(),smooth);

   await page.tap('#undo-button');assert.deepEqual(await mesh(),bumped);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),smooth);
   await page.tap('#undo-button');await page.tap('#undo-button');assert.deepEqual(await mesh(),base);
   await page.selectOption('#sculpt-brush','draw');
   console.log('PASS dense indexed Smooth commits and undoes exactly');
  }
  if(process.env.SCULTA_MIRROR_MASK_SHAPE==='1'){
   await page.tap('[data-view=front]');
   await page.check('#sculpt-symmetry-x');
   const old=await mesh();
   await page.selectOption('#mask-shape','box');
   const canvas=page.locator('#viewport-canvas');
   await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   let [x,y,a,b]=await page.evaluate(async()=>{
    const {Vector3}=await import('/vendor/three/build/three.module.js');
    const v=qaView,m=v.selectedObject,r=v.canvas.getBoundingClientRect();
    const p=m.geometry.attributes.position;
    const find=x=>Array.from({length:p.count},(_,i)=>i).find(i=>p.getX(i)===x&&p.getY(i)===0);
    const a=find(.5),b=find(-.5);
    const point=new Vector3(p.getX(a),p.getY(a),p.getZ(a)).applyMatrix4(m.matrixWorld).project(v.camera);
    return [r.x+(point.x+1)*r.width/2,r.y+(1-point.y)*r.height/2,a,b];
   });
   const session=await page.context().newCDPSession(page);
   const dispatch=async(type,sx=0,sy=0)=>session.send('Input.dispatchTouchEvent',{
    type,touchPoints:type==='touchEnd'?[]:[{x:x+sx,y:y+sy}]
   });
   await dispatch('touchStart',-5,-5);await dispatch('touchMove',5,5);await dispatch('touchEnd');
   let masked=await mesh();
   assert.equal(masked.mask[a],1);
   assert.equal(masked.mask[b],1,'A box mask should also cover the reflected vertex.');
   if(process.env.SCULTA_MASK_SPARSE_HISTORY==='1'){
    const sizes=await page.evaluate(()=>{
     const e=qaView.sculptUndoHistory.at(-1);
     return {ids:e.vertexIndices.length,bytes:e.vertexIndices.byteLength+e.before.byteLength+e.after.byteLength};
    });
    const changed=masked.mask.filter((v,i)=>v!==old.mask[i]).length;
    assert.deepEqual(sizes,{ids:changed,bytes:changed*12});
    await page.tap('#undo-button');assert.deepEqual(await mesh(),old);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),masked);
    console.log('PASS small mirrored box retains only changed mask weights',sizes);
   }
   await page.selectOption('#mask-shape','lasso');
   await page.selectOption('#sculpt-mode','erase');
   await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   [x,y]=await page.evaluate(async index=>{
    const {Vector3}=await import('/vendor/three/build/three.module.js');
    const v=qaView,m=v.selectedObject,r=v.canvas.getBoundingClientRect(),p=m.geometry.attributes.position;
    const q=new Vector3().fromBufferAttribute(p,index).applyMatrix4(m.matrixWorld).project(v.camera);
    return [r.x+(q.x+1)*r.width/2,r.y+(1-q.y)*r.height/2];
   },a);
   await dispatch('touchStart',-6,-6);
   await dispatch('touchMove',6,-6);await dispatch('touchMove',6,6);await dispatch('touchMove',-6,6);
   await dispatch('touchEnd');
   assert.deepEqual(await mesh(),old,'Mirrored lasso erase restores only those two unprotected vertices.');
   await page.selectOption('#mask-shape','brush');
   await page.selectOption('#sculpt-mode','paint');
   await page.touchscreen.tap(x,y);
   masked=await mesh();
   assert.ok(masked.mask[a]>0&&Math.abs(masked.mask[a]-masked.mask[b])<1e-6,'Brush masking mirrors pressure without double painting.');
   await page.evaluate(mask=>qaView.replaceMask(Float32Array.from(mask)),old.mask);
   await page.uncheck('#sculpt-symmetry-x');
   await page.selectOption('#mask-shape','brush');await page.selectOption('#sculpt-mode','sculpt');
   console.log('PASS mirrored box mask and lasso erase on both sides');
  }
  if(process.env.SCULTA_ADAPTIVE_HISTORY_BYTE_CAP==='1'){
   await page.evaluate(async()=>{window.qaHistoryTools=await import('/js/history.mjs');});
   const preserved=await mesh();
   const report=await page.evaluate(()=>{
    const view=qaView,saved=view.sculptUndoHistory,redo=view.sculptRedoHistory;
    const {resetUndoFloor,canUndoEntry}=window.qaHistoryTools;
    view.sculptUndoHistory=[];view.sculptRedoHistory=[];
    try{
     const first={mesh:qaView.selectedObject,id:0,adaptiveDelta:[['sample',{runs:[{
      before:new Uint8Array(512*1024),after:new Uint8Array(512*1024)
     }]}]]};
     view.recordSculptEdit(first);
     for(let id=1;id<10;id++){
      const run={before:new Uint8Array(512*1024),after:new Uint8Array(512*1024)};
      view.recordSculptEdit({mesh:qaView.selectedObject,id,adaptiveDelta:[['sample',{runs:[run]}]]});
     }
     return {ids:view.sculptUndoHistory.map(entry=>entry.id),expired:!canUndoEntry(view,first)};
    }finally{view.sculptUndoHistory=saved;view.sculptRedoHistory=redo;resetUndoFloor(view);view.onHistoryChange?.();}
   });
   assert.deepEqual(report,{ids:[2,3,4,5,6,7,8,9],expired:true});
   assert.deepEqual(await mesh(),preserved);
   console.log('PASS adaptive byte cap evicts old history and leaves current geometry alone');
  }
  const original=await mesh();await dab();
  const before=await mesh();assert.notDeepEqual(before.p,original.p);
  if(process.env.SCULTA_TOPOLOGY_TIMEOUT==='1'){
   await page.evaluate(async ()=>{
    const {SculptTopologyWorker}=await import('/js/sculpt-topology-client.mjs');
    qaView.adaptiveWorker?.dispose();
    let first=true;
    qaView.adaptiveWorker=new SculptTopologyWorker(()=>{
     if(first){
      first=false;
      const silent=new EventTarget();
      silent.postMessage=()=>{};silent.terminate=()=>{window.silentTopologyWorkerStopped=true;};
      return silent;
     }
     return new Worker('/js/sculpt-topology-worker.mjs',{type:'module'});
    },{timeoutMs:2000});
    window.beforeTimeoutHistory=qaView.sculptUndoHistory.length;
   });
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:/timed out/i}).waitFor();
   assert.deepEqual(await mesh(),before);
   assert.equal(await page.evaluate(()=>silentTopologyWorkerStopped&&qaView.sculptUndoHistory.length===beforeTimeoutHistory),true);
   console.log('PASS silent adaptive worker timeout leaves the mesh and undo history unchanged');
  }
  await page.evaluate(()=>{
   const btn=document.querySelector('#sculpt-adaptive'), status=document.querySelector('#sculpt-adaptive-status');
   btn.addEventListener('click',()=>{
    if(window.adaptiveBreakdown)window.adaptiveBreakdown={};
    const start=performance.now(), gaps=[];let last=start,id;
    const frame=()=>{const t=performance.now();gaps.push(t-last);last=t;id=requestAnimationFrame(frame);};
    id=requestAnimationFrame(frame);
    const observer=new MutationObserver(()=>{
     if(!status.textContent.startsWith('Applied'))return;
     const end=performance.now();cancelAnimationFrame(id);observer.disconnect();gaps.push(end-last);
     window.adaptiveTiming={elapsedMs:end-start,maxGapMs:Math.max(...gaps),frameCallbacks:gaps.length-1,breakdown:window.adaptiveBreakdown,...window.adaptiveTasks};
    });
    observer.observe(status,{childList:true,subtree:true,characterData:true});
   },{capture:true,once:true});
  });
  if(process.env.SCULTA_TOPOLOGY_COLD_WARM==='1'){
   const counts=trackWorkerWarm?await page.evaluate(()=>({...topologyPrewarm})):null;
   const summary=await page.evaluate(async ()=>{
    const {SculptTopologyWorker}=await import('/js/sculpt-topology-client.mjs');
    const mesh=qaView.adaptiveMeshData(qaView.selectedObject,{packed:true});
    const anchor=qaView.adaptiveAnchor;
    const options={center:anchor.position,radius:anchor.radius,targetLength:anchor.radius*.55,maxOperations:4};
    const times=[[],[]],out=[];
    for(let i=-1;i<7;i++)for(const warm of (i%2?[1,0]:[0,1])){
     const worker=new SculptTopologyWorker();
     if(warm){
      worker.prewarm();
      await new Promise(done=>setTimeout(done,350));
     }
     const start=performance.now();
     try{out[warm]=await worker.run(mesh,options);}
     finally{worker.dispose();}
     if(i>=0)times[warm].push(performance.now()-start);
    }
    function identical(a,b){
     if(ArrayBuffer.isView(a))return a.constructor===b?.constructor&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
     if(a===null||typeof a!=='object')return Object.is(a,b);
     return b&&typeof b==='object'&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>identical(a[k],b[k]));
    }
    return {exact:identical(out[0],out[1]),operations:out[1].operations,
     medianMs:times.map(values=>+values.sort((a,b)=>a-b)[3].toFixed(2))};
   });
   assert.ok(summary.exact&&summary.operations>0,JSON.stringify(summary));
   if(counts)await page.evaluate(saved=>Object.assign(topologyPrewarm,saved),counts);
   console.log('PASS paired cold/prestarted topology worker',JSON.stringify(summary));
  }
  if(trackWorkerWarm){
   for(let i=0;i<80&&!await page.evaluate(()=>topologyPrewarm.created);i++)await page.waitForTimeout(25);
   assert.deepEqual(await page.evaluate(()=>topologyPrewarm),{created:1,packets:0});
  }
  await page.tap('#sculpt-adaptive');
  const result=page.locator('#sculpt-adaptive-status').filter({hasText:/Applied|indexed static mesh|undo budget|timed out/});
  await result.waitFor();
  assert.match(await result.textContent(),/Applied/,JSON.stringify(await page.evaluate(()=>{
   const m=qaView.selectedObject,g=m.geometry;return {attributes:Object.fromEntries(Object.entries(g.attributes).map(([k,a])=>[k,[a.itemSize,a.count,a.array?.constructor?.name]])),index:!!g.index,morph:Object.keys(g.morphAttributes),stack:qaView.modifierStacks.get(m.uuid)?.length,faces:qaView.constructor.name};
  })));
  if(trackWorkerWarm){
   assert.deepEqual(await page.evaluate(()=>topologyPrewarm),{created:1,packets:1});
   console.log('PASS topology worker prewarms without sending mesh data before refine');
  }
  if(process.env.SCULTA_ADAPTIVE_PACKED_WIRE==='1'){
   if(process.env.SCULTA_ADAPTIVE_SOURCE_PATH)fs.writeFileSync(process.env.SCULTA_ADAPTIVE_SOURCE_PATH,
     Buffer.from(await page.evaluate(()=>window.adaptiveSourceGlb)));
   const wire=await page.evaluate(()=>window.adaptiveWire);
   assert.deepEqual(wire,{bytes:before.idx.length*2,length:before.idx.length,owned:true});
   console.log('PASS packed adaptive worker request bytes',wire.bytes);
  }
  assert.equal(await page.evaluate(()=>qaView.topologyByObject.has(qaView.selectedObject.uuid)),false,
   'adaptive apply must defer rebuilding component adjacency');
  const counts=await page.evaluate(()=>{
   const m=qaView.selectedObject, t=qaView.getEditableTopology(m);
   return [t.faceCount,qaView.topologyByObject.has(m.uuid),m.geometry.index.count/3];
  });
  assert.equal(counts[0],counts[2]);assert.equal(counts[1],true);
  const prepared=await page.evaluate(async()=>{
   const T=await import('/vendor/three/build/three.module.js');
   const g=qaView.selectedObject.geometry, oracle=new T.BufferGeometry();
   oracle.setAttribute('position',g.attributes.position);
   oracle.setIndex(g.index);oracle.computeVertexNormals();oracle.computeBoundingBox();oracle.computeBoundingSphere();
   const normalDiff=oracle.attributes.normal.array.reduce((max,x,i)=>Math.max(max,Math.abs(x-g.attributes.normal.array[i])),0);
   return {...window.adaptivePrepared,normalDiff,min:g.boundingBox.min.equals(oracle.boundingBox.min),
     max:g.boundingBox.max.equals(oracle.boundingBox.max),radius:g.boundingSphere.radius,
     referenceRadius:oracle.boundingSphere.radius};
  });
  assert.equal(prepared.used,true,'Viewport must use the worker render buffers.');
  assert.equal(prepared.recomputed,0);
  const gpuSwap=await page.evaluate(()=>window.adaptiveGpuSwap);
  assert.equal(gpuSwap.maskRefreshes,1,JSON.stringify(gpuSwap));
  assert.equal(gpuSwap.disposed,1,JSON.stringify(gpuSwap));
  assert.ok(gpuSwap.gpuDeletes>=4,JSON.stringify(gpuSwap));
  assert.equal(gpuSwap.indexBytes,2,JSON.stringify(gpuSwap));
  assert.equal(gpuSwap.sameMaskShader,true,JSON.stringify(gpuSwap));
  assert.ok(prepared.normalDiff<1e-6&&prepared.min&&prepared.max&&Math.abs(prepared.radius-prepared.referenceRadius)<1e-8,JSON.stringify(prepared));
  const refined=await mesh();assert.notEqual(refined.idx.length,before.idx.length);
  if(tangent){
   assert.equal(before.tangent.length,before.p.length/3*4);
   assert.equal(refined.tangent.length,refined.p.length/3*4);
   for(let i=0;i<refined.tangent.length;i+=4){
    assert.ok(Math.abs(Math.hypot(...refined.tangent.slice(i,i+3))-1)<1e-4);
    assert.equal(Math.abs(refined.tangent[i+3]),1);
   }
  }
  if(rgb){
   assert.ok(before.colorMaterial&&refined.colorMaterial);
   assert.equal(refined.colors.length,refined.p.length/3*width);
   assert.deepEqual(refined.colors.slice(0,width),before.colors.slice(0,width));
   assert.ok(refined.colors.every((value,i)=>i%width!==2||value===.25));
   if(rgba)assert.ok(refined.colors.every((value,i)=>i%width!==3||value>=.25&&value<=.75));
  }
  if(segments===4)assert.ok(refined.idx.length>before.idx.length);
  else if(segments>=48)assert.ok(refined.idx.length<before.idx.length);
  if(textured){
   assert.ok(before.textured&&refined.textured);
   assert.equal(refined.uv.length,refined.p.length/3*2);
   if(uv1){assert.equal(refined.uv1.length,refined.uv.length);assert.equal(refined.channel,1);}
   if(uv3){assert.equal(refined.channel,3);assert.equal(refined.uv3.length,refined.uv.length);}
   if(uv2){assert.equal(refined.uv1.length,refined.uv.length);assert.equal(refined.uv2.length,refined.uv.length);assert.equal(refined.channel,2);}
   if(segments===4)for(let i=0;i<25;i++)if(i<5||i>=20||i%5===0||i%5===4){
    assert.deepEqual(refined.uv.slice(i*2,i*2+2),before.uv.slice(i*2,i*2+2));
    if(uv1)assert.deepEqual(refined.uv1.slice(i*2,i*2+2),before.uv1.slice(i*2,i*2+2));
    if(uv3)assert.deepEqual(refined.uv3.slice(i*2,i*2+2),before.uv3.slice(i*2,i*2+2));
    if(uv2){assert.deepEqual(refined.uv1.slice(i*2,i*2+2),before.uv1.slice(i*2,i*2+2));assert.deepEqual(refined.uv2.slice(i*2,i*2+2),before.uv2.slice(i*2,i*2+2));}
    assert.deepEqual(refined.p.slice(i*3,i*3+3),before.p.slice(i*3,i*3+3));
   }
  }
  assert.equal(refined.mask[0],1);assert.deepEqual(refined.p.slice(0,3),before.p.slice(0,3));
  if(process.env.SCULTA_ADAPTIVE_STALE_UNDO==='1'){
   const blocked=await page.evaluate(()=>{
    const view=qaView,g=view.selectedObject.geometry,p=g.attributes.position;
    const last=view.sculptUndoHistory.at(-1),count=view.sculptUndoHistory.length;
    g.morphAttributes.position=[p.clone()];
    let message='';
    try{view.stepHistory('undo');}catch(error){message=error.message;}
    finally{delete g.morphAttributes.position;}
    return {message,retained:view.sculptUndoHistory.length===count&&view.sculptUndoHistory.at(-1)===last,
     unchanged:g.attributes.position===p};
   });
   assert.match(blocked.message,/indexed static mesh/);
   assert.ok(blocked.retained&&blocked.unchanged);
   console.log('PASS adaptive undo preserved a new morph target and history');
   const rejected=await page.evaluate(()=>{
    const view=qaView,p=view.selectedObject.geometry.attributes.position,at=p.count*3-1;
    const original=p.array[at], entry=view.sculptUndoHistory.at(-1), count=view.sculptUndoHistory.length;
    p.array[at]+=1;p.needsUpdate=true;
    const newer=p.array[at];let message='';
    try{view.stepHistory('undo');}catch(error){message=error.message;}
    const unchanged=view.selectedObject.geometry.attributes.position===p&&p.array[at]===newer;
    const retained=view.sculptUndoHistory.length===count&&view.sculptUndoHistory.at(-1)===entry&&view.sculptRedoHistory.length===0;
    p.array[at]=original;p.needsUpdate=true;
    return {message,unchanged,retained};
   });
   assert.match(rejected.message,/no longer matches/i);
   assert.ok(rejected.unchanged&&rejected.retained);
   assert.deepEqual(await mesh(),refined);
   if(process.env.SCULTA_ADAPTIVE_STALE_OUTSIDE==='1'){
    const stale=await page.evaluate(()=>{
     const view=qaView,g=view.selectedObject.geometry,p=g.attributes.position;
     const entry=view.sculptUndoHistory.at(-1),delta=entry.adaptiveDelta.find(([key])=>key==='positions')[1];
     const at=p.array.findIndex((_,i)=>!delta.runs.some(run=>i>=run.start&&i<run.start+run.after.length));
     if(at<0)throw Error('Need a vertex outside saved position blocks.');
     const original=p.array[at],count=view.sculptUndoHistory.length;
     p.array[at]=original+.125;p.needsUpdate=true;
     const newer=p.array[at];let message='';
     try{view.stepHistory('undo');}catch(error){message=error.message;}
     const retained=view.sculptUndoHistory.length===count&&view.sculptUndoHistory.at(-1)===entry;
     const unchanged=g.attributes.position===p&&p.array[at]===newer;
     p.array[at]=original;p.needsUpdate=true;
     return {message,retained,unchanged};
    });
    assert.match(stale.message,/no longer matches.*positions/i);
    assert.ok(stale.retained&&stale.unchanged);
    assert.deepEqual(await mesh(),refined);
    console.log('PASS topology undo refuses stale geometry outside its saved blocks');
   }
   if(process.env.SCULTA_ADAPTIVE_STALE_ATTRIBUTES==='1'){
    const failures=await page.evaluate(()=>{
     const view=qaView,m=view.selectedObject,g=m.geometry,entry=view.sculptUndoHistory.at(-1);
     return [['mask',m.userData.scultaMask],['uv',g.attributes.uv.array],['uv1',g.attributes.uv1.array],
      ...['uv2','uv3'].filter(key=>g.attributes[key]).map(key=>[key,g.attributes[key].array]),
      ['colors',g.attributes.color.array]].map(([key,array])=>{
      const delta=entry.adaptiveDelta.find(([name])=>name===key)[1];
      const at=array.findIndex((_,i)=>!delta.runs.some(run=>i>=run.start&&i<run.start+run.after.length));
      if(at<0)throw Error('Need an unchanged '+key+' block.');
      const original=array[at],count=view.sculptUndoHistory.length;
      array[at]=original>.5?0:1;const newer=array[at];let message='';
      try{view.stepHistory('undo');}catch(error){message=error.message;}
      const unchanged=m.geometry===g&&array[at]===newer&&view.sculptUndoHistory.length===count;
      array[at]=original;
      return {key,message,unchanged};
     });
    });
    for(const {key,message,unchanged} of failures){
     assert.match(message,new RegExp('no longer matches.*'+key));
     assert.equal(unchanged,true);
    }
    assert.deepEqual(await mesh(),refined);
    console.log('PASS topology history refuses changes outside saved blocks',failures.map(f=>f.key));
   }
   if(process.env.SCULTA_ADAPTIVE_STALE_INDEX==='1'){
    const stale=await page.evaluate(()=>{
     const view=qaView,g=view.selectedObject.geometry,idx=g.index,entry=view.sculptUndoHistory.at(-1);
     const delta=entry.adaptiveDelta.find(([key])=>key==='indices')[1];
     const at=idx.array.findIndex((_,i)=>!delta.runs.some(run=>i>=run.start&&i<run.start+run.after.length));
     if(at<0)throw Error('Wrong fixture: need a triangle block outside the delta.');
     const value=idx.array[at],count=view.sculptUndoHistory.length;
     idx.array[at]=(value+1)%g.attributes.position.count;idx.needsUpdate=true;
     const newer=idx.array[at];let message='';
     try{view.stepHistory('undo');}catch(error){message=error.message;}
     const unchanged=view.selectedObject.geometry.index===idx&&idx.array[at]===newer;
     const retained=view.sculptUndoHistory.length===count&&view.sculptUndoHistory.at(-1)===entry&&view.sculptRedoHistory.length===0;
     idx.array[at]=value;idx.needsUpdate=true;
     return {message,unchanged,retained};
    });
    assert.match(stale.message,/no longer matches.*indices/i);
    assert.ok(stale.unchanged&&stale.retained);
    assert.deepEqual(await mesh(),refined);
   }
   console.log('PASS stale topology undo refused without consuming history');
  }
  if(process.env.SCULTA_ADAPTIVE_MIXED==='1'){
   await dab();
   const brushed=await mesh();assert.notDeepEqual(brushed.p,refined.p);assert.deepEqual(brushed.idx,refined.idx);
   await page.tap('#sculpt-mask-invert');
   const masked=await mesh();assert.deepEqual(masked.p,brushed.p);assert.notDeepEqual(masked.mask,brushed.mask);
   await page.tap('#sculpt-mode-toggle');await page.selectOption('#workspace','model');
   const xpos=()=>page.evaluate(()=>qaView.selectedObject.position.x);
   const origin=await xpos();
   await page.fill('#transform-x','.4');await page.tap('#apply-transform');
   assert.ok(Math.abs(await xpos()-origin-.4)<1e-6);
   await page.tap('#undo-button');assert.equal(await xpos(),origin);assert.deepEqual(await mesh(),masked);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),brushed);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),refined);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),before);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),refined);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),brushed);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),masked);
   await page.tap('#redo-button');assert.ok(Math.abs(await xpos()-origin-.4)<1e-6);
   for(let i=0;i<3;i++)await page.tap('#undo-button');
   assert.equal(await xpos(),origin);assert.deepEqual(await mesh(),refined);
   await page.selectOption('#workspace','sculpt');
   console.log('PASS mixed brush, mask, refine and object history in both directions');
  }
  await page.tap('#undo-button');assert.deepEqual(await mesh(),before);
  await page.tap('#redo-button');assert.deepEqual(await mesh(),refined);
  await page.evaluate(()=>{window.NativeBridge={saveExport:(name,mime,bytes)=>window.snapshot=bytes};});
  await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
  for(let i=0;i<50&&!await page.evaluate(()=>!!window.snapshot);i++)await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>!!window.snapshot),true);
  await page.evaluate(()=>onNativeImport('adaptive.scultaproject','',snapshot));
  assert.deepEqual(await mesh(),refined);
  if(textured){
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(v=>{document.querySelector('#export-format').value=v;},'glb');await page.evaluate(()=>document.querySelector('#export-button').click());
   for(let i=0;i<50&&!await page.evaluate(()=>!!window.snapshot);i++)await page.waitForTimeout(100);
   const file=Buffer.from(await page.evaluate(()=>window.snapshot),'base64');
   const json=JSON.parse(file.toString('utf8',20,20+file.readUInt32LE(12)));
   const primitive=json.meshes[0].primitives[0];
   assert.ok(primitive.attributes.TEXCOORD_0>=0);
   if(tangent)assert.equal(json.accessors[primitive.attributes.TANGENT].count,refined.p.length/3);
   if(rgb)assert.equal(json.accessors[primitive.attributes.COLOR_0].type,rgba?"VEC4":"VEC3");
   const tex=json.materials[primitive.material].pbrMetallicRoughness.baseColorTexture;
   assert.ok(tex.index>=0);assert.equal(tex.texCoord??0,uv3?3:uv2?2:uv1?1:0);
   if(uv1)assert.ok(primitive.attributes.TEXCOORD_1>=0);
   if(uv3)for(let i=0;i<=3;i++)assert.ok(primitive.attributes["TEXCOORD_"+i]>=0);
   if(uv2)assert.ok(primitive.attributes.TEXCOORD_1>=0&&primitive.attributes.TEXCOORD_2>=0);
   assert.ok(json.images[0].bufferView>=0);
   if(process.env.SCULTA_ADAPTIVE_EXPORT_PATH)fs.writeFileSync(process.env.SCULTA_ADAPTIVE_EXPORT_PATH,file);
  }
  await page.tap('#sculpt-mode-toggle');await dab();
  if(uv3){
   const beforeRace=await mesh();
   const race=await page.evaluate(async()=>{
    const view=qaView,g=view.selectedObject.geometry,attr=g.attributes.uv3;
    const history=view.sculptUndoHistory.length,original=attr.array[0];
    const pending=view.refineLastSculptStroke();
    const started=!!view.adaptiveJob;
    attr.array[0]=original===0?1:0;
    const newer=attr.array[0];
    let error;
    try{await pending;}catch(e){error=e.name;}
    const preserved=g.attributes.uv3===attr&&attr.array[0]===newer;
    attr.array[0]=original;
    return {started,error,preserved,retained:history===view.sculptUndoHistory.length};
   });
   assert.deepEqual(race,{started:true,error:'AbortError',preserved:true,retained:true});
   assert.deepEqual(await mesh(),beforeRace);
   console.log('PASS concurrent UV3 write survived pending worker without a version bump');
  }
  const beforeCancel=await mesh();
  await page.evaluate(()=>{
   document.querySelector('#sculpt-adaptive').click();
   document.querySelector('#sculpt-adaptive-cancel').click();
  });
  await page.locator('#sculpt-adaptive-status').filter({hasText:'cancelled'}).waitFor();
  assert.deepEqual(await mesh(),beforeCancel);
  await dab();
  const beforeMode=await mesh();
  const modeSwitch=await page.evaluate(()=>{
   document.querySelector('#sculpt-adaptive').click();
   const started=!!qaView.adaptiveJob;
   const mode=document.querySelector('#sculpt-mode');
   mode.value='paint';mode.dispatchEvent(new Event('change',{bubbles:true}));
   return {started,pending:!!qaView.adaptiveJob,anchor:!!qaView.adaptiveAnchor};
  });
  assert.deepEqual(modeSwitch,{started:true,pending:false,anchor:false},'Tool change must cancel the pending worker synchronously.');
  await page.locator('#sculpt-adaptive-status').filter({hasText:'cancelled'}).waitFor();
  assert.deepEqual(await mesh(),beforeMode);
  await page.selectOption('#sculpt-mode','sculpt');await dab();
  const beforeMask=await mesh();
  const maskEdit=await page.evaluate(()=>{
   document.querySelector('#sculpt-adaptive').click();
   const started=!!qaView.adaptiveJob;
   document.querySelector('#sculpt-mask-invert').click();
   return {started,pending:!!qaView.adaptiveJob,anchor:!!qaView.adaptiveAnchor};
  });
  assert.deepEqual(maskEdit,{started:true,pending:false,anchor:false},'A mask edit must cancel without overwriting the new mask.');
  await page.locator('#sculpt-adaptive-status').filter({hasText:'cancelled'}).waitFor();
  const changedMask=await mesh();assert.deepEqual(changedMask.idx,beforeMask.idx);assert.deepEqual(changedMask.p,beforeMask.p);
  assert.equal(changedMask.mask[0],1-beforeMask.mask[0]);
  if(rgb){
   await page.tap('#sculpt-mask-invert');await dab();
   const beforePaintedEdit=await mesh();
   const started=await page.evaluate(()=>{
    document.querySelector('#sculpt-adaptive').click();
    const att=qaView.selectedObject.geometry.attributes.color;
    att.setXYZ(0,.125,.25,.5);att.needsUpdate=true;
    return !!qaView.adaptiveJob;
   });
   assert.equal(started,true);
   await page.locator('#sculpt-adaptive-status').filter({hasText:'cancelled'}).waitFor();
   const afterPaintedEdit=await mesh();
   assert.deepEqual(afterPaintedEdit.p,beforePaintedEdit.p);
   assert.deepEqual(afterPaintedEdit.idx,beforePaintedEdit.idx);
   assert.deepEqual(afterPaintedEdit.colors.slice(0,3),[.125,.25,.5]);
  }
  if(process.env.SCULTA_ADAPTIVE_INVALID==='1'){
   await dab();
   const beforeInvalid=await mesh();
   await page.evaluate(()=>{
    const view=qaView;view.adaptiveWorker?.dispose();
    view.adaptiveWorker={async run(source){
     const indices=source.indices.slice();indices[0]=999999;
     return {operations:1,mesh:{...source,indices}};
    },cancel(){},dispose(){}};
   });
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:/invalid triangle index/i}).waitFor();
   assert.deepEqual(await mesh(),beforeInvalid);
   await page.evaluate(()=>{qaView.adaptiveWorker=null;});
   console.log('PASS: malformed worker result refused before changing geometry');
  }
  if(process.env.SCULTA_ADAPTIVE_BAD_BOUNDS==='1'){
   await dab();
   const beforeBounds=await mesh(),history=await page.evaluate(()=>qaView.sculptUndoHistory.length);
   await page.evaluate(async()=>{
    const {runTopologyJob}=await import('/js/sculpt-topology-worker.mjs'),view=qaView;
    view.adaptiveWorker?.dispose();
    view.adaptiveWorker={async run(source,options){
     const result=runTopologyJob({mesh:source,options});
     if(!result.operations)throw Error('The bounds fixture needs a real topology change.');
     result.render.radius=0;
     return result;
    },cancel(){},dispose(){}};
   });
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:/invalid render bounds/i}).waitFor();
   assert.deepEqual(await mesh(),beforeBounds);
   assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.length),history);
   await page.evaluate(()=>{qaView.adaptiveWorker=null;});
   console.log('PASS finite but undersized worker bounds rejected before mesh or history changes');
  }
  await page.evaluate(()=>loadAdaptiveFixture('gap'));await page.tap('#run-button');
  await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
  await page.tap('#sculpt-mode-toggle');await dab();
  const beforeGuard=await mesh();await page.tap('#sculpt-adaptive');
  await page.locator('#sculpt-adaptive-status').filter({hasText:/untextured static mesh|UV set|UV coordinate set/}).waitFor();
  assert.deepEqual(await mesh(),beforeGuard);
  if(process.env.SCULTA_SCULPT_BRUSH_LIBRARY==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const listed=await page.locator('#sculpt-brush option').evaluateAll(options=>options.map(o=>o.value));
   const library=await page.evaluate(async()=>(await import('/js/sculpt-brush-library.mjs')).SCULPT_BRUSH_LIBRARY.map(x=>x.id));
   assert.deepEqual(listed,library);
   await page.selectOption('#sculpt-brush','spread');
   await page.evaluate(()=>{
    const radius=document.querySelector('#sculpt-radius');radius.value=1;
    radius.dispatchEvent(new Event('input',{bubbles:true}));
   });
   const before=await mesh();await dab();
   const after=await mesh();
   assert.deepEqual(after.idx,before.idx);
   assert.ok(after.p.some((v,i)=>i%3===0&&v>before.p[i]+1e-5));
   assert.ok(after.p.every((v,i)=>i%3!==2||v===before.p[i]));
   await page.tap('#undo-button');assert.deepEqual(await mesh(),before);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),after);
   if(process.env.SCULTA_SCULPT_FOLD==='1'){
    await page.selectOption('#sculpt-brush','fold');await dab();
    const folded=await mesh();
    const depth=folded.p.filter((_,i)=>i%3===2);
    assert.ok(depth.some(x=>x>1e-5)&&depth.some(x=>x<-1e-5));
    await page.tap('#undo-button');assert.deepEqual(await mesh(),after);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),folded);
   }
   if(process.env.SCULTA_SCULPT_DIMPLE==='1'){
    await page.selectOption('#sculpt-brush','dimple');await dab();
    const dimpled=await mesh();
    const depth=dimpled.p.filter((_,i)=>i%3===2);
    assert.ok(depth.some(x=>x>1e-5)&&depth.some(x=>x<-1e-5));
    await page.tap('#undo-button');assert.deepEqual(await mesh(),after);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),dimpled);
   }
   if(process.env.SCULTA_SCULPT_RAKE==='1'){
    // Use enough vertices to sample both sides of a groove instead of aliasing the rake pattern.
    await page.evaluate(()=>loadAdaptiveFixture(false,8));await page.tap('#run-button');
    await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
    await page.tap('#sculpt-mode-toggle');await page.selectOption('#sculpt-brush','rake');
    await page.evaluate(()=>{
     const radius=document.querySelector('#sculpt-radius');radius.value=.9;
     radius.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const beforeRake=await mesh();
    const spot=await page.locator('#viewport-canvas').evaluate(c=>{
     c.scrollIntoView({block:'center',behavior:'instant'});
     const b=c.getBoundingClientRect(),v=qaView,p=v.selectedObject.position.clone().set(0,0,0);
     v.selectedObject.localToWorld(p);p.project(v.camera);
     return [b.x+(p.x+1)*b.width/2,b.y+(1-p.y)*b.height/2];
    });
    await page.touchscreen.tap(...spot);
    const raked=await mesh(),depth=raked.p.filter((_,i)=>i%3===2);
    assert.ok(Math.max(...depth)>1e-5&&Math.min(...depth)<-1e-5,JSON.stringify({max:Math.max(...depth),min:Math.min(...depth)}));
    await page.tap('#undo-button');assert.deepEqual(await mesh(),beforeRake);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),raked);
    console.log('PASS live Rake produces both ridges and grooves');
   }
   await page.selectOption('#sculpt-brush','draw');
   await page.evaluate(()=>{
    const radius=document.querySelector('#sculpt-radius');radius.value=.35;
    radius.dispatchEvent(new Event('input',{bubbles:true}));
   });
   console.log('PASS shared brush library and live Spread shape with exact undo/redo');
  }
  if(process.env.SCULTA_ADAPTIVE_FIRST_MASK==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');await dab();
   const preRefine=await mesh();assert.deepEqual(preRefine.mask,[]);
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:'Applied'}).waitFor();
   const unmasked=await mesh();assert.deepEqual(unmasked.mask,[]);
   await page.tap('#sculpt-mask-invert');
   const masked=await mesh();assert.ok(masked.mask.length>0&&masked.mask.every(v=>v===1));
   await page.tap('#undo-button');assert.deepEqual(await mesh(),unmasked,'Undo first mask must restore an unmasked mesh.');
   await page.tap('#undo-button');assert.deepEqual(await mesh(),preRefine);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),unmasked);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),masked);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),unmasked);
   await page.selectOption('#sculpt-mode','paint');await dab();
   const painted=await mesh();assert.ok(painted.mask.some(v=>v>0));
   await page.tap('#undo-button');assert.deepEqual(await mesh(),unmasked);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),painted);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),unmasked);
   const canvas=page.locator('#viewport-canvas');
   await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const r=await canvas.boundingBox(),cdp=await page.context().newCDPSession(page);
   try{
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:r.x+r.width*.5,y:r.y+r.height*.5}]});
    assert.equal(await page.evaluate(()=>Boolean(qaView.sculptStroke)),true);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    await page.waitForFunction(()=>!qaView.sculptStroke);
   }finally{await cdp.detach();}
   assert.deepEqual(await mesh(),unmasked,'Cancelling the first mask stroke must not create a mask.');
   await page.selectOption('#sculpt-mode','sculpt');
   console.log('PASS first-mask undo/redo and cancelled mask preserve exact state around topology edits');
  }
  if(process.env.SCULTA_ADAPTIVE_HISTORY_CAP==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.selectOption('#workspace','model');
   const origin=await page.evaluate(()=>qaView.selectedObject.position.x);
   await page.fill('#transform-x','.4');await page.tap('#apply-transform');
   await page.selectOption('#workspace','sculpt');await page.tap('#sculpt-mode-toggle');
   const retained=await page.evaluate(()=>{
    for(let i=0;i<31;i++)qaView.invertSculptMask();
    for(let i=0;i<30;i++)if(qaView.stepHistory('undo')!=='sculpt')throw Error('Expected retained sculpt undo.');
    return {x:qaView.selectedObject.position.x,mask:qaView.selectedObject.userData.scultaMask[0]};
   });
   assert.ok(Math.abs(retained.x-origin-.4)<1e-6);assert.equal(retained.mask,1);
   await page.tap('#undo-button');
   await page.locator('#toast').filter({hasText:/Undo limit reached/}).waitFor();
   assert.deepEqual(await page.evaluate(()=>({x:qaView.selectedObject.position.x,mask:qaView.selectedObject.userData.scultaMask[0]})),retained);
   await page.tap('#redo-button');
   assert.equal(await page.evaluate(()=>qaView.selectedObject.userData.scultaMask[0]),0);
   await page.tap('#undo-button');
   assert.deepEqual(await page.evaluate(()=>({x:qaView.selectedObject.position.x,mask:qaView.selectedObject.userData.scultaMask[0]})),retained);
   console.log('PASS toolbar undo respects trimmed cross-tool history and still supports redo');
  }
  if(process.env.SCULTA_ADAPTIVE_STROKE==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,8));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   await page.evaluate(()=>{
    const radius=document.querySelector('#sculpt-radius');radius.value=.18;
    radius.dispatchEvent(new Event('input',{bubbles:true}));
   });
   const targets=await page.locator('#viewport-canvas').evaluate(c=>{
    c.scrollIntoView({block:'center',behavior:'instant'});
    const r=c.getBoundingClientRect(),v=qaView;
    return Array.from({length:13},(_,i)=>{
     const p=v.selectedObject.position.clone().set(-.7+i*1.4/12,.125,0);
     v.selectedObject.localToWorld(p);p.project(v.camera);
     return {x:r.x+(p.x+1)*r.width/2,y:r.y+(1-p.y)*r.height/2,force:.5};
    });
   });
   const plain=await mesh(),cdp=await page.context().newCDPSession(page);
   try{
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[targets[0]]});
    for(const p of targets.slice(1))await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[p]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   }finally{await cdp.detach();}
   const brushed=await mesh();assert.notDeepEqual(brushed.p,plain.p);
   const anchor=await page.evaluate(()=>qaView.adaptiveAnchor?.centers);
   assert.ok(anchor?.length>1&&anchor.length<=8,'stroke must capture bounded samples, not just its endpoint');
   assert.ok(anchor[0][0]<-.5&&anchor.at(-1)[0]>.45,JSON.stringify(anchor));
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:'Applied'}).waitFor();
   const refined=await mesh();assert.notEqual(refined.idx.length,brushed.idx.length);
   const generated=refined.p.slice(brushed.p.length).filter((_,i)=>i%3===0);
   assert.ok(generated.some(x=>x<anchor.at(-1)[0]-.3),'refine must reach past the final dab');
   await page.tap('#undo-button');assert.deepEqual(await mesh(),brushed);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),refined);
   console.log('PASS live touch drag refines earlier stroke samples with bounded work and exact history');
  }
  if(process.env.SCULTA_ADAPTIVE_INTERLEAVED==='1'){
   await page.evaluate(()=>loadAdaptiveInterleavedFixture());
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:/Adaptive.interleaved/}).first().tap();
   const raw=await page.evaluate(()=>{
    const {position,normal,uv}=qaView.selectedObject.geometry.attributes;
    window.importedStride=position.data?.array;
    window.importedStrideBefore=importedStride?.slice();
    const read=(a,i)=>[a.getX(i),a.getY(i),a.getZ(i)];
    return {shared:position.data===normal.data&&position.data===uv.data&&!!position.data,
      p:Array.from({length:position.count},(_,i)=>read(position,i)).flat(),
      uv:Array.from({length:uv.count},(_,i)=>[uv.getX(i),uv.getY(i)]).flat()};
   });
   assert.ok(raw.shared,'GLB must reach the viewport with interleaved attributes.');
   await page.tap('#sculpt-mode-toggle');
   const packed=await mesh();assert.deepEqual(packed.p,raw.p);
   assert.equal(await page.evaluate(()=>!!qaView.selectedObject.geometry.attributes.position.isInterleavedBufferAttribute),false);
   await dab();
   const painted=await page.evaluate(()=>{
    const g=qaView.selectedObject.geometry,{position,uv}=g.attributes;
    return {p:Array.from(position.array),uv:Array.from({length:uv.count},(_,i)=>[uv.getX(i),uv.getY(i)]).flat(),indices:g.index.count};
   });
   assert.notDeepEqual(painted.p,raw.p);assert.deepEqual(painted.uv,raw.uv);
   assert.equal(await page.evaluate(()=>importedStride.every((v,i)=>Object.is(v,importedStrideBefore[i]))),true);
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:'Applied'}).waitFor();
   const refined=await mesh();assert.notEqual(refined.idx.length,painted.indices);
   await page.tap('#undo-button');
   const restored=await mesh();assert.deepEqual(restored.p,painted.p);assert.deepEqual(restored.uv,painted.uv);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),refined);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   await page.waitForFunction(()=>Boolean(window.snapshot));
   await page.evaluate(()=>onNativeImport('interleaved-refined.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),refined);
   console.log('PASS imported interleaved GLB sculpt, UV preservation, adaptive refine and exact undo/redo/reopen');
  }
  if(process.env.SCULTA_ADAPTIVE_DEFECTS==='1'){
   for(const [defect,diagnosis] of [['duplicate',/Duplicate face/i],['winding',/Inconsistent face winding/i],
     ['edge',/Non-manifold edge/i],['fan',/Disconnected vertex fan/i]]){
    await page.evaluate(defect=>loadAdaptiveFixture(false,4,false,defect),defect);
    await page.tap('#run-button');await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
    if(!await page.evaluate(()=>qaView.sculptMode))await page.tap('#sculpt-mode-toggle');
    await page.selectOption('#sculpt-mode','sculpt');
    await page.evaluate(()=>{
     const radius=document.querySelector('#sculpt-radius');radius.value=.5;
     radius.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const starting=await mesh();
    const target=await page.locator('#viewport-canvas').evaluate(c=>{
     c.scrollIntoView({block:'center',behavior:'instant'});
     const r=c.getBoundingClientRect(),v=qaView;
     const p=v.selectedObject.position.clone().set(.25,.25,0);
     v.selectedObject.localToWorld(p);p.project(v.camera);
     return [r.x+(p.x+1)*r.width/2,r.y+(1-p.y)*r.height/2];
    });
    await page.touchscreen.tap(...target);
    const brushed=await mesh();assert.notDeepEqual(brushed.p,starting.p,defect+' needs a valid brush stroke');
    const depth=await page.evaluate(()=>qaView.sculptUndoHistory.length);
    await page.tap('#sculpt-adaptive');
    const status=page.locator('#sculpt-adaptive-status');
    await status.filter({hasNotText:/Refining around/}).waitFor();
    assert.match(await status.textContent(),diagnosis,defect);
    assert.deepEqual(await mesh(),brushed);
    assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.length),depth);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),starting);
   }
   console.log('PASS live refine diagnoses duplicate faces, winding conflicts, non-manifold edges and disconnected fans without edits');
  }
  if(process.env.SCULTA_ADAPTIVE_AUTO==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   assert.equal(await page.locator('#sculpt-adaptive-auto').count(),1,'Auto-refine must be explicitly selectable.');
   assert.equal(await page.locator('#sculpt-adaptive-auto').isChecked(),false);
   const plain=await mesh();await dab();
   const manualStroke=await mesh();assert.deepEqual(manualStroke.idx,plain.idx);
   await page.check('#sculpt-adaptive-auto');await dab();
   await page.locator('#sculpt-adaptive-status').filter({hasText:'Applied'}).waitFor();
   const auto=await mesh();assert.notEqual(auto.idx.length,plain.idx.length);
   await page.tap('#undo-button');
   const preAuto=await mesh();assert.deepEqual(preAuto.idx,plain.idx);assert.notDeepEqual(preAuto.p,manualStroke.p);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),manualStroke);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),preAuto);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),auto);
   await page.uncheck('#sculpt-adaptive-auto');
   await page.evaluate(()=>{
    qaView.adaptiveWorker?.dispose();
    let rejectJob;
    qaView.adaptiveWorker={
     run(){return new Promise((_,reject)=>{rejectJob=reject;});},
     cancel(){rejectJob?.(new DOMException('Cancelled','AbortError'));},
     dispose(){this.cancel();}
    };
   });
   await page.check('#sculpt-adaptive-auto');await dab();
   assert.equal(await page.evaluate(()=>Boolean(qaView.adaptiveJob)),true);
   const beforeOptOut=await mesh();
   await page.uncheck('#sculpt-adaptive-auto');
   assert.equal(await page.evaluate(()=>Boolean(qaView.adaptiveJob)),false,'Opting out must cancel a pending automatic job.');
   await page.locator('#sculpt-adaptive-status').filter({hasText:'cancelled'}).waitFor();
   assert.deepEqual(await mesh(),beforeOptOut);
   assert.equal(await page.evaluate(()=>Boolean(qaView.adaptiveAnchor)),true,'Opting out keeps the last stroke available for manual refine.');
   await page.check('#sculpt-adaptive-auto');await page.tap('#sculpt-adaptive');
   assert.equal(await page.evaluate(()=>Boolean(qaView.adaptiveJob)),true);
   await page.uncheck('#sculpt-adaptive-auto');
   assert.equal(await page.evaluate(()=>Boolean(qaView.adaptiveJob)),true,'Opting out must not cancel a manually started job.');
   await page.tap('#sculpt-adaptive-cancel');
   await page.locator('#sculpt-adaptive-status').filter({hasText:'cancelled'}).waitFor();
   await page.evaluate(()=>{qaView.adaptiveWorker=null;});
   console.log('PASS opt-in refine after release, independent brush/refine undo, and pending auto cancellation');
  }
  if(process.env.SCULTA_ADAPTIVE_BUDGET==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,139,true));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   if(process.env.SCULTA_ADAPTIVE_AUTO==='1'){
    await page.check('#sculpt-adaptive-auto');await dab();
    await page.locator('#sculpt-adaptive-status').filter({hasText:/auto-refine limit/i}).waitFor();
    await page.uncheck('#sculpt-adaptive-auto');
   }else await dab();
   const beforeBudget=await mesh();assert.equal(beforeBudget.p.length/3,19600);
   await page.evaluate(()=>{
    // A valid but intentionally nonlocal edit: change every color, move every position and reverse
    // triangle ordering without changing winding. The undo budget must block it.
    const view=qaView;view.adaptiveWorker?.dispose();
    view.adaptiveWorker={async run(source){
     const indices=new Uint32Array(source.indices.length);
     for(let i=0;i<indices.length;i+=3)indices.set(source.indices.subarray(indices.length-i-3,indices.length-i),i);
     return {operations:1,input:structuredClone(source),mesh:{...source,colors:source.colors.map(x=>x>.5?0:1),positions:source.positions.map(x=>x+5),indices},
      render:{normals:new Float32Array(source.positions.length),min:[4,4,4],max:[6,6,6],center:[5,5,5],radius:3}};
    },cancel(){},dispose(){}};
   });
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:/undo budget/i}).waitFor();
   assert.deepEqual(await mesh(),beforeBudget);
   console.log('PASS: oversized undo entry refused before modifying 19,600-vertex geometry');
  }
  if(process.env.SCULTA_LAYER_REGION_LOCK==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');await page.tap('#layer-add');
   await page.evaluate(()=>qaView.replaceMask(new Float32Array(qaView.selectedObject.geometry.attributes.position.count).fill(1)));
   await page.tap('[data-region=create]');await page.tap('#sculpt-mask-clear');await page.tap('#layer-lock');
   const locked=await mesh();
   const denied=await page.evaluate(()=>{
    try{qaView.moveRegion('x',1);return 'not blocked';}catch(error){return error.message;}
   });
   assert.deepEqual(await mesh(),locked,'A refused face-set move must not write any positions');
   assert.match(denied,/layer is locked/i);
   assert.equal(await page.locator('[data-move="1"]').isDisabled(),true);
   await page.tap('#layer-lock');
   await page.tap('[data-move="1"]');assert.notDeepEqual(await mesh(),locked);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),locked);
   console.log('PASS locked layer blocks face-set movement without mutation; unlock and undo work');
  }
  if(process.env.SCULTA_NAMED_LAYERS==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   await page.tap('#layer-add');
   assert.equal(await page.locator('#layer-name').count(),1,'Sculpt layer naming must be available in the editor.');
   await page.fill('#layer-name','Edge wear');await page.tap('#layer-rename');
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Edge wear']);
   const plain=await mesh();await dab();const sculpted=await mesh();assert.notDeepEqual(sculpted.p,plain.p);
   await page.tap('#layer-lock');
   assert.equal(await page.locator('#layer-remove').isDisabled(),true);
   await dab();assert.deepEqual(await mesh(),sculpted);
   await page.locator('#toast').filter({hasText:/layer is locked/i}).waitFor();
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   for(let i=0;i<100&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>window.snapshot));
   await page.evaluate(()=>onNativeImport('locked-layer.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),sculpted);
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Edge wear']);
   assert.match(await page.locator('#layer-lock').textContent(),/Unlock/);
   await page.tap('#sculpt-mode-toggle');
   await page.tap('#layer-lock');await dab();
   assert.notDeepEqual((await mesh()).p,sculpted.p);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),sculpted);
   console.log('PASS named layer lock, project reopen, authorized edits and exact undo');
  }
  if(process.env.SCULTA_LAYER_VISIBILITY==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   await page.tap('#layer-add');const base=await mesh();await dab();
   await page.fill('#layer-opacity','0.35');await page.locator('#layer-opacity').press('Tab');
   const blended=await mesh();assert.notDeepEqual(blended.p,base.p);
   await page.tap('#layer-lock');
   await page.tap('#layer-toggle');assert.deepEqual(await mesh(),base);
   assert.equal(await page.locator('#layer-toggle').textContent(),'Show layer');
   await page.tap('#undo-button');assert.deepEqual(await mesh(),blended);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),base);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   await page.waitForFunction(()=>Boolean(window.snapshot));
   await page.evaluate(()=>onNativeImport('muted-layer.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),base);
   await page.tap('#sculpt-mode-toggle');
   assert.equal(await page.locator('#layer-lock').textContent(),'Unlock layer');
   await page.tap('#layer-toggle');
   assert.equal(await page.locator('#layer-opacity').inputValue(),'0.35');
   assert.deepEqual(await mesh(),blended);
   console.log('PASS muted locked layer restores authored opacity and geometry after project reopen');
  }
  if(process.env.SCULTA_LAYER_MASK_SPLIT==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   await page.tap('#layer-add');
   await page.evaluate(()=>{
    const radius=document.querySelector('#sculpt-radius');radius.value=1;
    radius.dispatchEvent(new Event('input',{bubbles:true}));
   });
   const flat=await mesh();await dab();const shaped=await mesh();
   assert.notDeepEqual(shaped.p,flat.p);
   const changed=[];
   for(let i=0;i<flat.p.length/3;i++)if([0,1,2].some(k=>flat.p[i*3+k]!==shaped.p[i*3+k]))changed.push(i);
   const selected=new Set(changed.slice(0,Math.ceil(changed.length/2)));
   assert.ok(selected.size>0&&selected.size<changed.length);
   await page.evaluate(ids=>{
    const v=qaView,mask=new Float32Array(v.selectedObject.geometry.attributes.position.count);
    for(const id of ids)mask[id]=1;
    v.replaceMask(mask);
   },[...selected]);
   const before=await mesh();
   await page.tap('#layer-lock');
   assert.ok(await page.locator('#layer-split-mask').isDisabled());
   await page.tap('#layer-lock');
   await page.tap('#layer-split-mask');
   const split=await mesh();
   assert.deepEqual(split,before);
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Layer 1','Layer 1 mask']);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),before);
   assert.equal(await page.locator('#layer-index option').count(),1);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),split);
   await page.tap('#layer-toggle');
   const hidden=await mesh();
   assert.ok(hidden.p.every((v,i)=>v===(selected.has(Math.floor(i/3))?flat.p[i]:shaped.p[i])));
   await page.tap('#undo-button');assert.deepEqual(await mesh(),split);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   await page.waitForFunction(()=>Boolean(window.snapshot));
   await page.evaluate(()=>onNativeImport('mask-layer-split.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),split);
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Layer 1','Layer 1 mask']);
   console.log('PASS split by mask, exact shape and undo/redo, independent visibility, and reopening');
  }
  if(process.env.SCULTA_ADAPTIVE_LAYERS==='1'){
   const dense=process.env.SCULTA_ADAPTIVE_DENSE_LAYERS==='1';
   await page.evaluate(dense=>loadAdaptiveFixture(false,dense?80:8),dense);
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('[data-view=front]');
   await page.tap('#sculpt-mode-toggle');
   for(const axis of ['x','y','z'])await page.uncheck('#sculpt-symmetry-'+axis);
   await page.tap('#layer-add');
   await dab();
   await page.tap('#layer-toggle');
   await page.tap('#layer-lock');
   await page.tap('#layer-add');
   await dab();
   if(dense){
    for(let i=2;i<7;i++){await page.tap('#layer-add');await dab();}
    await page.evaluate(()=>{
     const radius=document.querySelector('#sculpt-radius');radius.value='.05';radius.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.tap('#layer-add');await dab();
   }
   const readLayers=()=>page.evaluate(async()=>{
    const {layersFor}=await import('/js/sculpt-layers.mjs');
    const {base,items,active}=layersFor.get(qaView.selectedObject);
    return {base:Array.from(base),items:items.map(({delta,...data})=>({...data,delta:Array.from(delta)})),active};
   });
   const original=await mesh(),before=await readLayers();
   assert.equal(before.items[0].opacity,0);
   assert.equal(before.items[0].locked,true);
   assert.ok(before.items.every(i=>i.delta.some(Boolean)));
   await page.selectOption('#sculpt-adaptive-detail','fine');
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:/Applied/}).waitFor().catch(async cause=>{throw Error(await page.locator('#sculpt-adaptive-status').textContent(),{cause});});
   const after=await mesh(),updated=await readLayers();
   if(dense){assert.equal(original.p.length/3,6561);assert.equal(updated.items.length,8);}
   assert.ok(after.idx.length>original.idx.length);
   assert.deepEqual(after.p.slice(0,original.p.length),original.p);
   assert.deepEqual(updated.base.slice(0,before.base.length),before.base);
   updated.items.forEach((item,i)=>{
    assert.equal(item.delta.length,after.p.length);
    assert.deepEqual({...item,delta:item.delta.slice(0,original.p.length)},before.items[i]);
   });
   await page.tap('#undo-button');assert.deepEqual(await mesh(),original);assert.deepEqual(await readLayers(),before);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),after);assert.deepEqual(await readLayers(),updated);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   for(let i=0;i<160&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>Boolean(window.snapshot)),await page.locator('#toast').textContent());
   await page.evaluate(()=>onNativeImport('adaptive-layers.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),after);assert.deepEqual(await readLayers(),updated);
   await page.tap('#sculpt-mode-toggle');
   await page.selectOption('#layer-index','0');
   await page.tap('#layer-lock');
   await page.tap('#layer-toggle');
   assert.notDeepEqual((await mesh()).p,after.p,'Hidden detail must remain editable after reopening.');
   console.log('PASS split-only adaptive refine keeps independent hidden and locked sculpt layers, exact undo/redo and reopen');
  }
  if(process.env.SCULTA_ADAPTIVE_FACE_SETS==='1'){
   const materialTextures=process.env.SCULTA_ADAPTIVE_MATERIAL_TEXTURES==='1';
   await page.evaluate(useTextures=>loadAdaptiveFixture(useTextures?'secondary':false,useTextures?8:4,useTextures),materialTextures);await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('[data-view=front]');
   await page.tap('#sculpt-mode-toggle');
   const grouped=process.env.SCULTA_ADAPTIVE_MATERIALS==='1';
   await page.evaluate(async(grouped)=>{
    const {regions}=await import('/js/regions.mjs');window.adaptiveFaceSets=regions;
    const m=qaView.selectedObject,g=m.geometry,p=g.attributes.position,index=g.index.array;
    if(grouped){
     const first=m.material,next=first.clone();next.color.set('#c9604d');
     if(first.map){next.map=first.map.clone();next.map.channel=0;}
     m.material=[first,next];
     g.clearGroups();g.addGroup(0,index.length/2,1);g.addGroup(index.length/2,index.length/2,0);
    }
    const ids=Uint8Array.from({length:g.index.count/3},(_,i)=>
      p.getX(index[i*3])+p.getX(index[i*3+1])+p.getX(index[i*3+2])<0?1:2);
    regions.set(g,{ids,selected:2,hidden:new Set(),only:false});
   },grouped);
   const sets=()=>page.evaluate(()=>{
    const s=adaptiveFaceSets.get(qaView.selectedObject.geometry);
    return {ids:Array.from(s.ids),selected:s.selected,hidden:[...s.hidden],only:s.only};
   });
   const materials=()=>page.evaluate(()=>{
    const m=qaView.selectedObject,g=m.geometry;
    if(!Array.isArray(m.material))return null;
    const groups=g.groups.map(x=>({...x})),ids=new Uint8Array(g.index.count/3);
    for(const {start,count,materialIndex} of groups)ids.fill(materialIndex,start/3,(start+count)/3);
    return {groups,ids:Array.from(ids),colors:m.material.map(x=>x.color.getHexString()),channels:m.material.map(x=>x.map?.channel??null)};
   });
   await page.evaluate(()=>qaView.editRegion('isolate'));
   const c=page.locator('#viewport-canvas');await c.scrollIntoViewIfNeeded();
   const point=await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const box=qaView.canvas.getBoundingClientRect();
    const p=new T.Vector3(.65,.1,0).applyMatrix4(qaView.selectedObject.matrixWorld).project(qaView.camera);
    return [box.x+box.width*(p.x+1)*.5,box.y+box.height*(1-p.y)*.5];
   });
   await page.touchscreen.tap(...point);
   const before=await mesh(),labels=await sets(),beforeMats=await materials();
   assert.deepEqual(labels.hidden,[1]);assert.equal(labels.only,true);
   function protectedFaces(m,state,mats){
    return state.ids.flatMap((id,i)=>id!==1?[]:[(mats?.ids[i]??-1)+':'+
      m.idx.slice(i*3,i*3+3).map(v=>m.p.slice(v*3,v*3+3).join(',')).join(';')]).sort();
   }
   const guarded=protectedFaces(before,labels,beforeMats);
   await page.selectOption('#sculpt-adaptive-detail','fine');
   if(process.env.SCULTA_ADAPTIVE_TAMPER_HIDDEN==='1'){
    const prior=await page.evaluate(()=>qaView.sculptUndoHistory.length);
    await page.evaluate(async()=>{
     const {runTopologyJob}=await import('/js/sculpt-topology-worker.mjs'),view=qaView;
     view.adaptiveWorker?.dispose();
     view.adaptiveWorker={async run(source,options){
      const result=runTopologyJob({mesh:source,options}),m=result.mesh;
      if(!result.operations||!m.uv1)throw Error('Expected a real edit to a dual-UV fixture.');
      const at=m.faceIds.indexOf(1)*3,vertex=m.indices[at];
      m.uv1[vertex*2]+=.125;
      return result;
     },cancel(){},dispose(){}};
    });
    await page.tap('#sculpt-adaptive');
    await page.locator('#sculpt-adaptive-status').filter({hasText:/protected triangle/i}).waitFor();
    assert.deepEqual(await mesh(),before);assert.deepEqual(await sets(),labels);
    assert.deepEqual(await materials(),beforeMats);
    assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.length),prior);
    await page.evaluate(()=>{qaView.adaptiveWorker=null;});
    console.log('PASS protected UV1 tamper rejected without changing mesh, face sets, materials or undo');
   }
   await page.tap('#sculpt-adaptive');
   await page.locator('#sculpt-adaptive-status').filter({hasText:/Applied/}).waitFor();
   const result=await mesh(),output=await sets(),afterMats=await materials();
   assert.ok(result.idx.length>before.idx.length);
   assert.equal(output.ids.length,result.idx.length/3);
   assert.deepEqual(new Set(output.ids),new Set([1,2]));
   assert.equal(output.selected,2);
   assert.deepEqual(output.hidden,[1]);assert.equal(output.only,true);
   assert.deepEqual(protectedFaces(result,output,afterMats),guarded);
   if(grouped){
    assert.deepEqual(afterMats.colors,beforeMats.colors);
    assert.deepEqual(afterMats.channels,beforeMats.channels);
    if(materialTextures){assert.deepEqual(afterMats.channels,[1,0]);assert.ok(result.uv1?.length);}
    assert.deepEqual(afterMats.groups.map(g=>g.materialIndex),[0,1]);
    assert.equal(afterMats.ids.length,result.idx.length/3);
   }
   await page.tap('#undo-button');assert.deepEqual(await mesh(),before);assert.deepEqual(await sets(),labels);
   if(grouped)assert.deepEqual(await materials(),beforeMats);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),result);assert.deepEqual(await sets(),output);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   for(let i=0;i<160&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>Boolean(window.snapshot)),await page.locator('#toast').textContent());
   await page.evaluate(()=>onNativeImport('adaptive-face-sets.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),result);assert.deepEqual(await sets(),output);
   if(grouped){assert.deepEqual(await materials(),afterMats);console.log('PASS adaptive refine retains original materials and exact face assignments after reopening');}
   console.log('PASS adaptive refine edits the solo set and leaves every hidden triangle exact through history and reopening');
  }
  if(process.env.SCULTA_LAYER_MIRROR==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const g=new T.BufferGeometry(),points=[],indices=[],n=9;
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)points.push(x/4-1,y/4-1,0);
    for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
     const a=y*n+x,b=a+1,c=b+n,d=a+n;
     if(x<4)indices.push(a,b,c,a,c,d);else indices.push(a,b,d,b,c,d);
    }
    g.setAttribute('position',new T.Float32BufferAttribute(points,3));g.setIndex(indices);g.computeVertexNormals();
    const mesh=new T.Mesh(g,new T.MeshStandardMaterial({color:'#75ab92'}));mesh.name='MirrorLayer';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
    await onNativeImport('MirrorLayer.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
   });
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'MirrorLayer'}).first().tap();
   await page.tap('[data-view=front]');
   await page.tap('#sculpt-mode-toggle');
   await page.tap('#layer-add');
   await page.uncheck('#sculpt-symmetry-x');await page.uncheck('#sculpt-symmetry-y');await page.uncheck('#sculpt-symmetry-z');
   const flat=await mesh(),canvas=page.locator('#viewport-canvas');
   await canvas.scrollIntoViewIfNeeded();
   const point=await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const box=qaView.canvas.getBoundingClientRect();
    const p=new T.Vector3(-.55,0,0).applyMatrix4(qaView.selectedObject.matrixWorld).project(qaView.camera);
    return [box.x+box.width*(p.x+1)*.5,box.y+box.height*(1-p.y)*.5];
   });
   await page.touchscreen.tap(...point);
   const original=await mesh();assert.notDeepEqual(original,flat);
   await page.evaluate(()=>{
    const geometry=qaView.selectedObject.geometry,rebuild=geometry.computeVertexNormals;
    window.hiddenMirrorRebuilds=0;
    geometry.computeVertexNormals=function(...args){hiddenMirrorRebuilds++;return rebuild.apply(this,args);};
   });
   await page.tap('#layer-mirror');
   assert.deepEqual(await mesh(),original,'A mirrored copy starts hidden.');
   const names=()=>page.locator('#layer-index option').allTextContents();
   assert.deepEqual(await names(),['Layer 1','Layer 1 mirror']);
   await page.tap('#undo-button');
   assert.deepEqual(await names(),['Layer 1']);
   await page.tap('#redo-button');
   assert.equal(await page.evaluate(()=>hiddenMirrorRebuilds),0,'Invisible mirror copy and history are metadata-only on the surface.');
   await page.tap('#layer-toggle');
   const both=await mesh(),column=9;
   const at=(i)=>i-i%column+column-1-i%column;
   for(let i=0;i<flat.p.length/3;i++)for(let c=0;c<3;c++){
    const here=i*3+c,mate=at(i)*3+c;
    assert.ok(Math.abs((both.p[here]-original.p[here])-(original.p[mate]-flat.p[mate])*(c===0?-1:1))<3e-6);
   }
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   await page.waitForFunction(()=>Boolean(window.snapshot));
   await page.evaluate(()=>onNativeImport('mirrored-sculpt-layer.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),both);
   assert.deepEqual(await names(),['Layer 1','Layer 1 mirror']);
   console.log('PASS hidden mirrored layer, exact reflected displacement, undo/redo and project reopening');
  }
  if(process.env.SCULTA_LAYER_STACK_EXPORT==='1'){
   const grouped=process.env.SCULTA_LAYER_STACK_MATERIALS==='1';
   const texture=process.env.SCULTA_LAYER_STACK_TEXTURES==='1';
   await page.evaluate(texture=>loadAdaptiveFixture(texture?'secondary':false,8),texture);
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('[data-view=front]');
   await page.tap('#sculpt-mode-toggle');
   if(grouped)await page.evaluate(()=>{
    const m=qaView.selectedObject,g=m.geometry,top=m.material,bottom=top.clone();
    top.name='Pine cloth';bottom.name='Copper dye';
    top.color.set('#487745');bottom.color.set('#dc844d');
    if(bottom.map){bottom.map=bottom.map.clone();bottom.map.channel=0;}
    m.material=[top,bottom];g.clearGroups();
    g.addGroup(0,g.index.count/2,0);g.addGroup(g.index.count/2,g.index.count/2,1);
   });
   for(const axis of ['x','y','z'])await page.uncheck('#sculpt-symmetry-'+axis);
   await page.tap('#layer-add');
   await dab();
   await page.tap('#layer-toggle');
   await page.tap('#layer-lock');
   await page.tap('#layer-add');
   const canvas=page.locator('#viewport-canvas');await canvas.scrollIntoViewIfNeeded();
   const right=await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const box=qaView.canvas.getBoundingClientRect();
    const p=new T.Vector3(.55,.14,0).applyMatrix4(qaView.selectedObject.matrixWorld).project(qaView.camera);
    return [box.x+box.width*(p.x+1)/2,box.y+box.height*(1-p.y)/2];
   });
   await page.touchscreen.tap(...right);
   await page.tap('#layer-add'); // an empty layer should not become an export channel
   if(process.env.SCULTA_LAYER_SUBDIVISION){
    const original=await mesh();
    await page.selectOption('#level-method',process.env.SCULTA_LAYER_SUBDIVISION);
    await page.tap('#level-add');
    const refined=await mesh();
    assert.equal(refined.idx.length,original.idx.length*4);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),original);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),refined);
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
    await page.waitForFunction(()=>!!window.snapshot);
    await page.evaluate(()=>onNativeImport('subdivided.scultaproject','',snapshot));
    await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
    if(!await page.evaluate(()=>qaView.sculptMode))await page.tap('#sculpt-mode-toggle');
    assert.deepEqual(await mesh(),refined);
   }
   const stable=await mesh(),history=await page.evaluate(()=>qaView.sculptUndoHistory.length);
   const save=async(button)=>{
    await page.evaluate(()=>{window.snapshot=null;});
    await page.tap(button);
    for(let i=0;i<160&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
    assert.ok(await page.evaluate(()=>Boolean(window.snapshot)),await page.locator('#toast').textContent());
    return Buffer.from(await page.evaluate(()=>snapshot),'base64');
   };
   assert.equal(await page.locator('#layer-shape-scope').count(),1,'Offer a scope for exporting independent sculpt layers.');
   assert.equal(await page.locator('#layer-shape-scope').isEnabled(),true,'Valid grouped static sculpts can export independent layers.');
   if(grouped){
    const rejectsGap=await page.evaluate(()=>{
     const group=qaView.selectedObject.geometry.groups[0],before=group.count;
     group.count-=3;
     try{return !qaView.canExportSculptLayerShape();}
     finally{group.count=before;}
    });
    assert.equal(rejectsGap,true,'Incomplete material groups must not be silently flattened.');
   }
   await page.selectOption('#layer-shape-scope','all');
   const data=await save('#layer-shape-export'),length=data.readUInt32LE(12);
   const doc=JSON.parse(data.toString('utf8',20,20+length)),m=doc.meshes[0];
   assert.equal(m.primitives.length,grouped?2:1);
   assert.ok(m.primitives.every(p=>p.targets.length===2));
   if(grouped){
    assert.deepEqual(m.primitives.map(p=>doc.materials[p.material].name),['Pine cloth','Copper dye']);
    if(texture)assert.deepEqual(m.primitives.map(p=>doc.materials[p.material].pbrMetallicRoughness.baseColorTexture.texCoord),[1,0]);
   }
   assert.deepEqual(m.extras.targetNames,['Layer 1','Layer 2']);
   assert.deepEqual(m.weights,[0,0]);
   const anim=doc.animations[0],track=anim.channels.find(c=>c.target.path==='weights');
   const access=doc.accessors[anim.samplers[track.sampler].output],view=doc.bufferViews[access.bufferView];
   const offset=28+length+(view.byteOffset??0)+(access.byteOffset??0);
   assert.deepEqual(Array.from({length:access.count},(_,i)=>data.readFloatLE(offset+4*i)),[0,0,1,0,0,0,0,1,0,0]);
   assert.deepEqual(await mesh(),stable);
   if(texture){
    assert.equal(await page.locator('#layer-shape-fbx').isDisabled(),true,'FBX may not silently export UV1 maps using UV0.');
    assert.match(await page.locator('#layer-hint').textContent(),/Use GLB for textures on UV1/);
    await assert.rejects(page.evaluate(()=>qaView.exportSculptLayerShape('fbx','all')),/Use GLB for sculpt shapes with textures on UV1/);
    assert.deepEqual(await mesh(),stable);
    if(process.env.SCULTA_LAYER_STACK_GLB)fs.writeFileSync(process.env.SCULTA_LAYER_STACK_GLB,data);
   }else{
    const fbx=await save('#layer-shape-fbx');
    assert.match(fbx.subarray(0,21).toString(),/^Kaydara FBX Binary/);
    assert.ok(fbx.includes(Buffer.from('Layer 1'))&&fbx.includes(Buffer.from('Layer 2')));
    if(process.env.SCULTA_LAYER_STACK_GLB)fs.writeFileSync(process.env.SCULTA_LAYER_STACK_GLB,data);
    if(process.env.SCULTA_LAYER_STACK_FBX)fs.writeFileSync(process.env.SCULTA_LAYER_STACK_FBX,fbx);
   }
   assert.deepEqual(await mesh(),stable);
   assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.length),history);
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Layer 1','Layer 2','Layer 3']);
   console.log('PASS independent '+(texture?'textured grouped GLB':'GLB and binary FBX')+' sculpt layer targets, including hidden detail, without edits');
  }
  if(process.env.SCULTA_DENSE_LAYER_HISTORY_BUDGET==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,190));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   await page.tap('#layer-add');
   await page.evaluate(()=>{
    for(const [id,value] of [['sculpt-radius','2.5'],['sculpt-strength','.01']]){
     const input=document.getElementById(id);input.value=value;
     input.dispatchEvent(new Event('input',{bubbles:true}));
    }
   });
   const measure=()=>page.evaluate(()=>{
    const buffers=new Set(),entries=qaView.sculptUndoHistory;
    for(const {before,after,layerDab,layerVertices} of entries){
     for(const state of [before,after])if(state){
      buffers.add(state.base.buffer);
      for(const layer of state.items)buffers.add(layer.delta.buffer);
     }
     for(const array of [layerDab?.vertices,layerDab?.before,layerDab?.after,layerVertices])
      if(array)buffers.add(array.buffer);
    }
    return {bytes:[...buffers].reduce((sum,b)=>sum+b.byteLength,0),entries:entries.length,
     dense:entries.filter(e=>e.layerEdit&&!e.layerDab).length};
   });
   for(let i=0;i<26;i++)await dab();
   const before=await mesh();
   await dab();
   const edited=await mesh(),stats=await measure();
   assert.notDeepEqual(edited.p,before.p);
   assert.ok(stats.dense>=12&&stats.bytes<=8*1024*1024,JSON.stringify(stats));
   assert.ok(stats.entries<28,'Dense history must expire earlier than the count cap.');
   await page.tap('#undo-button');assert.deepEqual(await mesh(),before);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),edited);
   for(let i=0;i<stats.entries;i++)await page.tap('#undo-button');
   const boundary=await mesh();
   await page.tap('#undo-button');assert.deepEqual(await mesh(),boundary);
   await page.tap('#redo-button');assert.notDeepEqual((await mesh()).p,boundary.p);
   console.log('PASS dense sculpt-layer history budget, exact replay and undo floor',JSON.stringify(stats));
   return;
  }
  if(process.env.SCULTA_EIGHT_LAYERS==='1'){
   const segments=process.env.SCULTA_EIGHT_LAYER_DENSE_EXPORT==='1'?128:process.env.SCULTA_LAYER_LOCAL_OPACITY==='1'?64:32;
   await page.evaluate(n=>loadAdaptiveFixture(false,n),segments);await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   if(process.env.SCULTA_LAYER_LOCAL_OPACITY==='1')await page.evaluate(()=>{
    const input=document.querySelector('#sculpt-radius');input.value=.1;input.dispatchEvent(new Event('input',{bubbles:true}));
   });
   if(process.env.SCULTA_LAYER_DENSE_OPACITY==='1')await page.evaluate(()=>{
    const input=document.querySelector('#sculpt-radius');input.value=2.5;input.dispatchEvent(new Event('input',{bubbles:true}));
   });
   for(let i=0;i<8;i++){await page.tap('#layer-add');await dab();}
   assert.equal(await page.locator('#layer-count').textContent(),'8 / 8');
   assert.equal(await page.locator('#layer-add').isDisabled(),true);
   assert.equal(await page.locator('#layer-duplicate').isDisabled(),true);
   const full=await mesh();
   await page.tap('#undo-button');assert.notDeepEqual(await mesh(),full);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),full);
   if(process.env.SCULTA_LAYER_METADATA_FAST==='1'){
    await page.evaluate(()=>{
     const geometry=qaView.selectedObject.geometry,normal=geometry.computeVertexNormals;
     window.layerMetadataNormals=0;
     geometry.computeVertexNormals=function(...args){window.layerMetadataNormals++;return normal.apply(this,args);};
    });
    await page.selectOption('#layer-index','6');
    await page.fill('#layer-name','Edge wear');
    await page.tap('#layer-rename');
    if(process.env.SCULTA_LAYER_DENSE_OPACITY==='1'){
     const before=await mesh(),normalCount=await page.evaluate(()=>layerMetadataNormals);
     await page.fill('#layer-opacity','0.35');await page.locator('#layer-opacity').press('Tab');
     const edited=await mesh();assert.notDeepEqual(edited,before);
     const changed=edited.p.reduce((n,v,i)=>n+Number(v!==before.p[i]),0);
     assert.ok(changed>edited.p.length/24,'Fixture must take the dense fallback.');
     assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.at(-1).layerVertices===undefined),true);
     await page.tap('#undo-button');assert.deepEqual(await mesh(),before);
     await page.tap('#redo-button');assert.deepEqual(await mesh(),edited);
     assert.equal(await page.evaluate(()=>layerMetadataNormals),normalCount+3);
     await page.evaluate(()=>{window.snapshot=null;});
     await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
     await page.waitForFunction(()=>Boolean(window.snapshot));
     await page.evaluate(()=>onNativeImport('dense-opacity.scultaproject','',snapshot));
     assert.deepEqual(await mesh(),edited);
     assert.equal(await page.locator('#layer-opacity').inputValue(),'0.35');
     console.log('PASS dense opacity fallback, exact undo/redo and project reopening',changed);
     return;
    }
    if(process.env.SCULTA_LAYER_LOCAL_OPACITY==='1'){
     await page.selectOption('#layer-index','6');
     if(process.env.SCULTA_LAYER_OPACITY_CACHE==='1')await page.evaluate(()=>{window.layerOpacityCache=qaView.sculptSpatialCache.entry;});
     await page.evaluate(()=>{
      const g=qaView.selectedObject.geometry;
      window.layerBoundScans=0;
      for(const name of ['computeBoundingBox','computeBoundingSphere']){
       const fn=g[name];
       g[name]=function(...args){layerBoundScans++;return fn.apply(this,args);};
      }
     });
     const exactBounds=()=>page.evaluate(()=>{
      const g=qaView.selectedObject.geometry,expected=g.clone();
      expected.computeBoundingBox();expected.computeBoundingSphere();
      const exact=g.boundingBox.equals(expected.boundingBox)&&g.boundingSphere.equals(expected.boundingSphere);
      expected.dispose();
      return exact;
     });
     const before=await mesh(),count=await page.evaluate(()=>layerMetadataNormals);
     await page.evaluate(()=>{
      const el=document.querySelector('#layer-opacity');
      el.value='.35';el.dispatchEvent(new Event('change',{bubbles:true}));
     });
     const edited=await mesh();assert.notDeepEqual(edited,before);assert.equal(await exactBounds(),true);
     await page.tap('#undo-button');assert.deepEqual(await mesh(),before);assert.equal(await exactBounds(),true);
     await page.tap('#redo-button');assert.deepEqual(await mesh(),edited);assert.equal(await exactBounds(),true);
     assert.equal(await page.evaluate(()=>layerBoundScans),0,'Packed local layer edits should bypass generic bounding scans.');
     assert.equal(await page.evaluate(()=>layerMetadataNormals),count,'Localized opacity history must not rebuild all normals.');
     const checked=await page.evaluate(()=>{
      const g=qaView.selectedObject.geometry,entry=qaView.sculptUndoHistory.at(-1),clone=g.clone();
      clone.computeVertexNormals();
      const a=g.attributes.normal.array,b=clone.attributes.normal.array;
      const exact=a.every((v,i)=>Object.is(v,b[i]));clone.dispose();
      return {exact,touched:entry.layerVertices.length,vertices:g.attributes.position.count};
     });
     assert.ok(checked.exact&&checked.touched<checked.vertices/8,JSON.stringify(checked));
     if(process.env.SCULTA_LAYER_OPACITY_CACHE==='1')assert.equal(await page.evaluate(async()=>{
      const {SculptSpatialIndex}=await import('/js/sculpt-spatial.mjs');
      const v=qaView,p=v.selectedObject.geometry.attributes.position,entry=layerOpacityCache;
      const actual=v.sculptSpatialCache.acquire(p,entry.index.cellSize);
      if(actual!==entry.index)return false;
      const rebuilt=new SculptSpatialIndex(p.array,entry.index.cellSize);
      for(let i=0;i<p.count;i+=11){
       const x=[p.getX(i),p.getY(i),p.getZ(i)],radius=entry.index.cellSize;
       if(actual.query(x,radius).join(',')!==rebuilt.query(x,radius).join(','))return false;
      }
      return true;
     }),true,'The brush index should remain warm and exact after opacity undo and redo.');
     await page.evaluate(()=>{window.snapshot=null;});
     await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
     await page.waitForFunction(()=>Boolean(window.snapshot));
     await page.evaluate(()=>onNativeImport('localized-opacity.scultaproject','',snapshot));
     assert.deepEqual(await mesh(),edited);
     assert.equal(await page.locator('#layer-opacity').inputValue(),'0.35');
     console.log('Layer opacity changes',JSON.stringify(checked));
     console.log('PASS localized layer opacity and exact history avoid full surface rebuild');
     return;
    }
    if(process.env.SCULTA_LAYER_HIDDEN_DUPLICATE==='1'){
     await page.selectOption('#layer-index','7');await page.tap('#layer-remove');
     await page.selectOption('#layer-index','6');
     const original=await mesh();
     const before=await page.evaluate(()=>layerMetadataNormals);
     await page.tap('#layer-duplicate');
     assert.deepEqual(await mesh(),original);
     assert.equal(await page.evaluate(()=>layerMetadataNormals),before,'A hidden duplicate must not rebuild normals.');
     await page.tap('#undo-button');assert.deepEqual(await mesh(),original);
     await page.tap('#redo-button');assert.deepEqual(await mesh(),original);
     assert.equal(await page.evaluate(()=>layerMetadataNormals),before,'Undo and redo of a hidden duplicate must not rebuild normals.');
     if(process.env.SCULTA_LAYER_HIDDEN_REMOVE==='1'){
      await page.tap('#layer-remove');
      assert.deepEqual(await mesh(),original);
      await page.tap('#undo-button');assert.deepEqual(await mesh(),original);
      await page.tap('#redo-button');assert.deepEqual(await mesh(),original);
      assert.equal(await page.evaluate(()=>layerMetadataNormals),before,'Removing a hidden copy and replaying history must not rebuild normals.');
      console.log('PASS removing a hidden layer does not rebuild the surface');
     }
     console.log('PASS hidden layer duplication and history do not rebuild the visible surface');
     return;
    }
    await page.tap('#layer-lock');
    await page.tap('#undo-button');
    await page.tap('#redo-button');
    assert.equal(await page.evaluate(()=>layerMetadataNormals),0,'Metadata-only layer edits must not recompute geometry.');
    assert.deepEqual(await mesh(),full);
    await page.tap('#layer-lock');
    await page.fill('#layer-name','Layer 7');await page.tap('#layer-rename');
   }
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   for(let i=0;i<120&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>Boolean(window.snapshot)),await page.locator('#toast').textContent());
   await page.evaluate(()=>onNativeImport('eight-authored-layers.scultaproject','',snapshot));
   assert.equal(await page.locator('#layer-index option').count(),8);
   assert.deepEqual(await mesh(),full);
   if(!await page.evaluate(()=>qaView.sculptMode))await page.tap('#sculpt-mode-toggle');
   await page.selectOption('#layer-shape-scope','all');
   await page.evaluate(()=>{window.snapshot=null;});
   await page.tap('#layer-shape-export');
   for(let i=0;i<120&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>Boolean(window.snapshot)),await page.locator('#toast').textContent());
   const glb=Buffer.from(await page.evaluate(()=>snapshot),'base64');
   const doc=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)));
   assert.equal(doc.meshes[0].primitives[0].targets.length,8);
   if(process.env.SCULTA_EIGHT_LAYER_GLB)fs.writeFileSync(process.env.SCULTA_EIGHT_LAYER_GLB,glb);
   assert.deepEqual(await mesh(),full);
   console.log('PASS eight authored sculpt layers, exact history and project reopen');
  }
  if(process.env.SCULTA_LAYER_OPS==='1'){
   const waitLayerSnapshot=async()=>{
    for(let i=0;i<120;i++){
     if(await page.evaluate(()=>Boolean(window.snapshot)))return;
     await page.waitForTimeout(50);
    }
    throw Error(await page.locator('#toast').textContent());
   };
   await page.evaluate((dense)=>loadAdaptiveFixture(false,dense?64:4),process.env.SCULTA_LAYER_HISTORY_MEMORY==='1');await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   await page.tap('#layer-add');
   if(process.env.SCULTA_LAYER_LOCAL_NORMALS==='1')await page.evaluate(()=>{
    const radius=document.querySelector('#sculpt-radius');window.layerPriorRadius=radius.value;
    radius.value=.10;radius.dispatchEvent(new Event('input',{bubbles:true}));
   });
   const plain=await mesh();await dab();const sculpted=await mesh();
   assert.notDeepEqual(sculpted,plain);
   if(process.env.SCULTA_LAYER_HISTORY_MEMORY==='1'){
    const memory=await page.evaluate(()=>{
     const patch=qaView.sculptUndoHistory.at(-1)?.layerDab;
     return patch&&{patch:patch.vertices.byteLength+patch.before.byteLength+patch.after.byteLength,
      snapshots:qaView.selectedObject.geometry.attributes.position.array.byteLength*2};
    });
    assert.ok(memory&&memory.patch<memory.snapshots/4,JSON.stringify(memory));
    if(process.env.SCULTA_LAYER_LOCAL_NORMALS==='1')await page.evaluate(()=>{
     const g=qaView.selectedObject.geometry,full=g.computeVertexNormals;
     window.layerNormalRuns=0;
     g.computeVertexNormals=function(...args){window.layerNormalRuns++;return full.apply(this,args);};
    });
    await page.tap('#undo-button');assert.deepEqual(await mesh(),plain);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),sculpted);
    if(process.env.SCULTA_LAYER_LOCAL_NORMALS==='1'){
     assert.equal(await page.evaluate(()=>layerNormalRuns),0,'Warm local layer history must not rebuild every normal.');
     assert.equal(await page.evaluate(()=>{
      const g=qaView.selectedObject.geometry,expected=g.clone();expected.computeVertexNormals();
      const a=g.attributes.normal.array,b=expected.attributes.normal.array;
      const equal=a.every((v,i)=>Object.is(v,b[i]));expected.dispose();return equal;
     }),true);
    }
    if(process.env.SCULTA_LAYER_LOCAL_NORMALS==='1')await page.evaluate(()=>{
     const radius=document.querySelector('#sculpt-radius');radius.value=layerPriorRadius;
     radius.dispatchEvent(new Event('input',{bubbles:true}));
    });
    console.log('PASS sparse authored layer stroke history',JSON.stringify(memory));
   }
   assert.equal(await page.locator('#layer-duplicate').count(),1,'A sculpt layer can be duplicated.');
   await page.tap('#layer-duplicate');
   assert.deepEqual(await mesh(),sculpted);
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Layer 1','Layer 1 copy']);
   if(process.env.SCULTA_LAYER_REORDER==='1'){
    const names=()=>page.locator('#layer-index option').allTextContents();
    await page.tap('#layer-lock');
    await page.tap('#layer-earlier');
    assert.deepEqual(await names(),['Layer 1 copy','Layer 1']);
    assert.equal(await page.locator('#layer-index').inputValue(),'0');
    assert.equal(await page.locator('#layer-lock').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#layer-earlier').isDisabled(),true);
    assert.deepEqual(await mesh(),sculpted);
    await page.tap('#undo-button');assert.deepEqual(await names(),['Layer 1','Layer 1 copy']);
    await page.tap('#redo-button');assert.deepEqual(await names(),['Layer 1 copy','Layer 1']);
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
    await waitLayerSnapshot();
    await page.evaluate(()=>onNativeImport('ordered-sculpt-layers.scultaproject','',snapshot));
    assert.deepEqual(await names(),['Layer 1 copy','Layer 1']);
    assert.equal(await page.locator('#layer-lock').getAttribute('aria-pressed'),'true');
    assert.deepEqual(await mesh(),sculpted);
    if(!await page.locator('#sculpt-mode-toggle').textContent().then(s=>s.includes('Exit')))await page.tap('#sculpt-mode-toggle');
    await page.tap('#layer-later');
    await page.tap('#layer-lock');
    console.log('PASS layer ordering retains active lock, exact sculpt, undo/redo and reopening');
   }
   await page.fill('#layer-opacity','0.5');await page.locator('#layer-opacity').press('Tab');
   const weighted=await mesh();assert.notDeepEqual(weighted,sculpted);
   await page.tap('#layer-merge');
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Layer 1']);
   const merged=await mesh();
   assert.ok(merged.p.every((v,i)=>Math.abs(v-weighted.p[i])<=2e-7*Math.max(1e-20,Math.abs(weighted.p[i]))));
   await page.tap('#undo-button');assert.deepEqual(await mesh(),weighted);
   assert.equal(await page.locator('#layer-index option').count(),2);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),merged);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   await waitLayerSnapshot();
   await page.evaluate(()=>onNativeImport('merged-layer.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),merged);
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Layer 1']);
   console.log('PASS hidden layer duplicate, weighted merge, exact undo/redo and project reopen');
   if(process.env.SCULTA_LAYER_SHAPE_EXPORT==='1'){
    if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
    await page.evaluate(()=>{window.snapshot=null;});
    await page.tap('#layer-shape-export');
    await waitLayerSnapshot();
    const data=Buffer.from(await page.evaluate(()=>snapshot),'base64'),length=data.readUInt32LE(12);
    const doc=JSON.parse(data.toString('utf8',20,20+length)),primitive=doc.meshes[0].primitives[0];
    assert.equal(primitive.targets.length,1);
    assert.equal(doc.meshes[0].weights[0],0);
    const track=doc.animations[0].channels.find(channel=>channel.target.path==='weights');
    assert.ok(track);
    const a=doc.accessors[doc.animations[0].samplers[track.sampler].output],v=doc.bufferViews[a.bufferView];
    const start=28+length+(v.byteOffset??0)+(a.byteOffset??0);
    assert.deepEqual([0,1,2].map(i=>data.readFloatLE(start+4*i)),[0,1,0]);
    assert.deepEqual(await mesh(),merged);
    if(process.env.SCULTA_LAYER_SHAPE_GLB)fs.writeFileSync(process.env.SCULTA_LAYER_SHAPE_GLB,data);
    if(process.env.SCULTA_LAYER_SHAPE_FBX){
     await page.evaluate(()=>{window.snapshot=null;});
     await page.tap('#layer-shape-fbx');
     await waitLayerSnapshot();
     const fbx=Buffer.from(await page.evaluate(()=>snapshot),'base64');
     assert.match(fbx.subarray(0,21).toString(),/^Kaydara FBX Binary/);
     assert.ok(fbx.includes(Buffer.from('BlendShapeChannel')));
     assert.deepEqual(await mesh(),merged);
     if(process.env.SCULTA_LAYER_SHAPE_FBX_PATH)fs.writeFileSync(process.env.SCULTA_LAYER_SHAPE_FBX_PATH,fbx);
     console.log('PASS animated sculpt shape also exports as binary FBX without changing the mesh');
    }
    console.log('PASS exported a standalone sculpt shape and preview animation without editing the source layers');
   }
   if(process.env.SCULTA_SCULPT_STATIC_COPY==='1'){
    if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
    const readCopies=()=>page.evaluate(async()=>{
     const {layersFor}=await import('/js/sculpt-layers.mjs');
     const {regions}=await import('/js/regions.mjs');
     const source=qaView.modelRoot.getObjectByName(window.layerCopySource);
     const target=qaView.modelRoot.getObjectByName(window.layerCopySource+'-sculpt-copy');
     const read=m=>m&&{points:Array.from(m.geometry.attributes.position.array),indices:Array.from(m.geometry.index.array),
      layers:layersFor.get(m)?.items.map(l=>l.name),mask:Array.from(m.userData.scultaMask??[]),
      sets:Array.from(regions.get(m.geometry)?.ids??[])};
     return {source:read(source),target:read(target)};
    });
    await page.evaluate(async()=>{
     const {regions}=await import('/js/regions.mjs');
     const m=qaView.selectedObject,g=m.geometry;
     window.layerCopySource=m.name;
     m.userData.scultaMask=Float32Array.from({length:g.attributes.position.count},(_,i)=>i%2?.25:.75);
     qaView.updateSculptMaskDisplay(m);
     regions.set(g,{ids:new Uint8Array(g.index.count/3).fill(1),selected:1,hidden:new Set(),only:false});
    });
    const original=await readCopies();
    await page.tap('#layer-static-copy');
    const copy=await readCopies();
    assert.deepEqual(copy.source,original.source);
    assert.deepEqual(copy.target,{...original.source,layers:undefined});
    assert.ok(await page.evaluate(()=>qaView.captureRemesh(false).parts[0].indices.length>0),'The duplicate is ready for topology tools without baking.');

    await page.tap('#undo-button');assert.deepEqual(await readCopies(),original);
    await page.tap('#redo-button');assert.deepEqual(await readCopies(),copy);
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
    await waitLayerSnapshot();
    await page.evaluate(()=>onNativeImport('static-sculpt-copy.scultaproject','',snapshot));
    assert.deepEqual(await readCopies(),copy);
    console.log('PASS static sculpt copy keeps visible positions and masks without baking the original layer stack');
   }
  }
  if(process.env.SCULTA_MULTIRES_LAYERS==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const coarse=await mesh();
   await page.tap('#level-add');
   const fine=await mesh();
   await page.selectOption('#level-select','0');
   assert.equal(await page.locator('#layer-add').isDisabled(),true,'Keep new layers at the highest level.');
   await page.selectOption('#level-select','1');
   await page.tap('#layer-add');
   assert.equal(await page.locator('#layer-index option').textContent(),'Layer 1');
   assert.equal(await page.locator('#level-select').isDisabled(),false);
   await page.fill('#layer-name','Fine detail');await page.tap('#layer-rename');
   await dab();const edited=await mesh();assert.notDeepEqual(edited,fine);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),fine);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),edited);
   if(process.env.SCULTA_MULTIRES_OPACITY==='1'){
    await page.fill('#layer-opacity','0.35');await page.locator('#layer-opacity').press('Tab');
    const faded=await mesh();assert.notDeepEqual(faded,edited);
    assert.equal(await page.evaluate(()=>qaView.sculptUndoHistory.at(-1).layerVertices===undefined),true);
    await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),coarse);
    await page.tap('#undo-button');assert.deepEqual(await mesh(),edited);
    await page.tap('#redo-button');assert.deepEqual(await mesh(),faded);
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
    await page.waitForFunction(()=>Boolean(window.snapshot));
    await page.evaluate(()=>onNativeImport('multires-opacity.scultaproject','',snapshot));
    assert.deepEqual(await mesh(),faded);
    assert.equal(await page.locator('#layer-opacity').inputValue(),'0.35');
    await page.tap('#sculpt-mode-toggle');
    await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),coarse);
    console.log('PASS multires opacity retains fine and base through history and project reopening');
    return;
   }
   await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),coarse);
   assert.equal(await page.locator('#layer-bake').isDisabled(),true);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),fine,'Undo returns to the level owning the stroke.');
   await page.tap('#redo-button');assert.deepEqual(await mesh(),edited);
   await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),coarse);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   await page.waitForFunction(()=>Boolean(window.snapshot));
   const project=JSON.parse(Buffer.from(await page.evaluate(()=>snapshot),'base64').toString());
   const packed=Buffer.from(project.sceneSnapshot.data,'base64');
   const saved=JSON.parse(packed.toString('utf8',20,20+packed.readUInt32LE(12)));
   const levelSnapshot=saved.nodes.find(node=>node.extras?.scultaLayers).extras.scultaLevels;
   assert.equal(levelSnapshot.active,1,'Older readers still open the correct authored level.');
   assert.equal(levelSnapshot.layerPreview,0,'New readers know the last viewed level.');
   await page.evaluate(()=>onNativeImport('fine-layer.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),coarse,'Reopen at the level being viewed when saved.');
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Fine detail']);
   await page.tap('#sculpt-mode-toggle');
   assert.equal(await page.locator('#level-select').isDisabled(),false);
   await page.selectOption('#level-select','1');assert.deepEqual(await mesh(),edited,'Reopening at Base keeps the fine sculpt layer.');
   await page.tap('#layer-bake');
   await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),coarse);
   await page.tap('#undo-button');
   assert.deepEqual(await mesh(),edited,'Undoing Bake restores the layer on its authored level.');
   assert.equal(await page.locator('#level-select').isDisabled(),false);
   console.log('PASS named layers on the highest level: bake, exact reopen, undo, and guarded lower-level inspection');
  }
  if(process.env.SCULTA_LAYER_REBASE==='1'){
   const dense=process.env.SCULTA_COARSE_LAYER_HISTORY_MEMORY==='1';
   await page.evaluate((dense)=>dense?loadAdaptiveFixture(false,32):loadSmoothTetra(),dense);await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:dense?'Adaptive':'SmoothTetra'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const coarse=await mesh();
   await page.selectOption('#level-method','smooth');await page.tap('#level-add');
   await page.tap('#layer-add');
   await page.fill('#layer-name','Authored detail');await page.tap('#layer-rename');
   await page.evaluate((radiusValue)=>{
    const radius=document.querySelector('#sculpt-radius');radius.value=radiusValue;
    radius.dispatchEvent(new Event('input',{bubbles:true}));
   },dense ? .24 : 1.5);
   await dab();const fine=await mesh();
   const readLayer=()=>page.evaluate(async()=>{
    const {layersFor}=await import('/js/sculpt-layers.mjs');
    const layer=layersFor.get(qaView.selectedObject);
    return {base:Array.from(layer.base),delta:Array.from(layer.items[0].delta)};
   });
   const originalLayer=await readLayer();
   assert.ok(originalLayer.delta.some(v=>v!==0),'The fine layer must have real detail.');
   await page.selectOption('#level-select','0');await dab();
   const changedCoarse=await mesh();assert.notDeepEqual(changedCoarse,coarse,'Brush must edit coarse positions without baking.');
   if(dense){
    const history=await page.evaluate(()=>{
     const patch=qaView.sculptUndoHistory.at(-1)?.coarseLayerBase;
     return patch?.vertices&&{patch:patch.vertices.byteLength+patch.before.byteLength+patch.after.byteLength,snapshots:patch.length*8};
    });
    assert.ok(history&&history.patch<history.snapshots/4,JSON.stringify(history));
    console.log('PASS sparse coarse layer history',JSON.stringify(history));
   }
   await page.selectOption('#level-select','1');
   const rebased=await mesh(),rebasedLayer=await readLayer();
   assert.notDeepEqual(rebased.p,fine.p);
   assert.notDeepEqual(rebasedLayer.base,originalLayer.base);
   assert.deepEqual(rebasedLayer.delta,originalLayer.delta);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),coarse);
   await page.selectOption('#level-select','1');assert.deepEqual(await mesh(),fine);
   assert.deepEqual(await readLayer(),originalLayer);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),changedCoarse);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   for(let i=0;i<120&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>Boolean(window.snapshot)));
   await page.evaluate(()=>onNativeImport('Coarse-Rebased.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),changedCoarse);
   await page.tap('#sculpt-mode-toggle');
   await page.selectOption('#level-select','1');assert.deepEqual(await mesh(),rebased);
   assert.deepEqual(await readLayer(),rebasedLayer);
   await page.tap('#layer-bake');assert.deepEqual(await mesh(),rebased);
   await page.selectOption('#level-method','linear');
   console.log('PASS smooth coarse stroke rebases fine layers without changing their authored displacement');
  }
  if(process.env.SCULTA_COARSE_LAYER_MASKS==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');await page.tap('#level-add');
   await page.tap('#layer-add');await dab();
   await page.evaluate(()=>{
    const mask=new Float32Array(qaView.selectedObject.geometry.attributes.position.count);
    mask[0]=.4;qaView.replaceMask(mask);
   });
   const fine=await mesh();
   await page.selectOption('#level-select','0');
   const low=await mesh();
   await page.selectOption('#sculpt-mode','paint');await dab();
   const painted=await mesh();
   assert.ok(painted.mask.some(n=>n>0),'Paint on Base without baking the fine layer.');
   assert.deepEqual(painted.p,low.p);
   await page.tap('#sculpt-mask-invert');assert.notDeepEqual((await mesh()).mask,painted.mask);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),painted);
   await page.selectOption('#level-select','1');assert.deepEqual(await mesh(),fine);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),low);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),painted);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   await page.waitForFunction(()=>Boolean(window.snapshot));
   await page.evaluate(()=>onNativeImport('Coarse-Mask.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),painted);
   await page.tap('#sculpt-mode-toggle');
   await page.selectOption('#level-select','1');assert.deepEqual(await mesh(),fine);
   await page.selectOption('#sculpt-mode','sculpt');
   console.log('PASS coarse masks are separate from the fine mask and authored layer after undo and reopening');
  }
  if(process.env.SCULTA_FACE_SET_HISTORY==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,64));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const materialPreview=process.env.SCULTA_REGION_RENDER_MATERIALS==='1';
   await page.evaluate(async(grouped)=>{
    const {regions}=await import('/js/regions.mjs');
    const mesh=qaView.selectedObject,g=mesh.geometry;
    const ids=Uint8Array.from({length:g.index.count/3},(_,i)=>grouped?(i<g.index.count/6?1:2):i%2?2:1);
    window.historyRegions=regions;window.historyIds=ids;
    regions.set(g,{ids,selected:1,hidden:new Set(),only:false});
    if(grouped){
     const original=mesh.material,next=original.clone();next.color.set('#f06b55');
     mesh.material=[original,next];g.clearGroups();g.addGroup(0,g.index.count/2,0);g.addGroup(g.index.count/2,g.index.count/2,1);
     const draw=qaView.studio.render.bind(qaView.studio);
     qaView.studio.render=()=>{
      window.regionDraw={original:mesh.geometry===g,slots:mesh.geometry.groups.map(x=>x.materialIndex),count:mesh.geometry.index.count};
      return draw();
     };
    }
    qaView.onEditChange(qaView.describeEditState());
   },materialPreview);
   async function renderState(check){
    for(let i=0;i<100;i++){
     const result=await page.evaluate(()=>window.regionDraw);
     if(result&&check(result))return result;
     await page.waitForTimeout(30);
    }
    throw Error('Did not see the expected face-set render');
   }
   if(materialPreview)await renderState(r=>r.original&&r.slots.join(',')==='0,1'&&r.count===24576);
   const original=await mesh();
   await page.tap('[data-region=isolate]');
   if(materialPreview){
    await renderState(r=>!r.original&&r.slots.join(',')==='0'&&r.count===12288);
    console.log('PASS the live renderer keeps original groups and draws the isolated material');
   }
   assert.deepEqual(await mesh(),original);
   const metrics=await page.evaluate(()=>{
    const entry=qaView.sculptUndoHistory.at(-1),state=historyRegions.get(qaView.selectedObject.geometry);
    return {shared:entry.before.ids===historyIds&&entry.after.ids===historyIds&&state.ids===historyIds,
      priorEncodedChars:2*4*Math.ceil(historyIds.length/3),faceCount:historyIds.length};
   });
   assert.equal(metrics.shared,true);
   await page.tap('#undo-button');
   assert.equal(await page.evaluate(()=>historyRegions.get(qaView.selectedObject.geometry).only),false);
   await page.tap('#redo-button');
   const stored=()=>page.evaluate(()=>{
    const s=historyRegions.get(qaView.selectedObject.geometry);
    return {ids:Array.from(s.ids),selected:s.selected,hidden:[...s.hidden],only:s.only};
   });
   const isolated=await stored();assert.equal(isolated.only,true);assert.deepEqual(isolated.hidden,[2]);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   for(let i=0;i<120&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>Boolean(window.snapshot)));
   await page.evaluate(()=>onNativeImport('face-set-visibility-history.scultaproject','',snapshot));
   assert.deepEqual(await stored(),isolated);
   assert.deepEqual(await mesh(),original);
   console.log('PASS face-set visibility history shares labels and reopens exactly',JSON.stringify(metrics));
  }
  if(process.env.SCULTA_COARSE_FACE_SETS==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');await page.tap('#level-add');
   await page.tap('#layer-add');await dab();
   const region=()=>page.evaluate(async()=>{
    const {saveRegions}=await import('/js/regions.mjs');
    return saveRegions(qaView.selectedObject.geometry);
   });
   const fullMask=()=>page.evaluate(()=>qaView.replaceMask(new Float32Array(qaView.selectedObject.geometry.attributes.position.count).fill(1)));
   await fullMask();await page.tap('[data-region=create]');
   await page.tap('#sculpt-mask-clear');await page.tap('#layer-lock');
   const high=await mesh(),highSet=await region();
   assert.ok(highSet?.ids);
   await page.selectOption('#level-select','0');
   assert.equal(await region(),undefined);
   await fullMask();
   assert.equal(await page.locator('[data-region=create]').isDisabled(),false,'Create a set without unlocking or baking the highest layer.');
   await page.tap('[data-region=create]');
   await page.tap('#sculpt-mask-clear');
   const low=await mesh(),lowSet=await region();assert.ok(lowSet?.ids);
   await page.selectOption('#region-axis','z');
   await page.tap('[data-move="1"]');
   const moved=await mesh();assert.notDeepEqual(moved.p,low.p);
   await page.selectOption('#level-select','1');
   const rebased=await mesh();assert.notDeepEqual(rebased.p,high.p);
   assert.deepEqual(await region(),highSet);
   assert.equal(await page.locator('#layer-lock').getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('[data-move="1"]').isDisabled(),true);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),low);
   await page.selectOption('#level-select','1');assert.deepEqual(await mesh(),high);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),moved);assert.deepEqual(await region(),lowSet);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   await page.waitForFunction(()=>Boolean(window.snapshot));
   await page.evaluate(()=>onNativeImport('Coarse-FaceSet.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),moved);assert.deepEqual(await region(),lowSet);
   await page.tap('#sculpt-mode-toggle');await page.selectOption('#level-select','1');
   assert.deepEqual(await mesh(),rebased);assert.deepEqual(await region(),highSet);
   console.log('PASS coarse face sets move fine geometry while retaining locked fine layer and independent sets');
  }
  if(process.env.SCULTA_MULTIRES_SMOOTH==='1'){
   await page.evaluate(()=>loadSmoothTetra());await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'SmoothTetra'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const base=await mesh();
   assert.equal(await page.locator('#level-method').count(),1,'Multires must offer an explicit smoothing method.');
   assert.equal(await page.locator('#level-method').inputValue(),'linear');
   await page.selectOption('#level-method','smooth');await page.tap('#level-add');
   const rounded=await mesh();
   assert.deepEqual(rounded.p.slice(0,3),[.25,.25,.25]);
   assert.equal(rounded.idx.length,base.idx.length*4);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),base);
   await page.selectOption('#level-method','linear');
   await page.tap('#redo-button');assert.deepEqual(await mesh(),rounded);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   for(let i=0;i<100&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>window.snapshot));
   await page.evaluate(()=>onNativeImport('smooth-level.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),rounded);
   console.log('PASS live smooth subdivision with stored redo method and exact project reopening');
  }
  const multiUV=process.env.SCULTA_MULTIRES_UV3==='1'?3:process.env.SCULTA_MULTIRES_UV1==='1'?1:0;
  if(multiUV){
   await page.evaluate(channel=>loadAdaptiveFixture(channel===3?'quaternary':'secondary'),multiUV);
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   const base=await mesh();assert.ok(base.textured&&base.channel===multiUV&&base['uv'+multiUV].length>0);
   await page.tap('#level-add');
   assert.equal(await page.locator('#level-select').inputValue(),'1');
   const subdivided=await mesh();assert.equal(subdivided.idx.length,base.idx.length*4);
   for(let i=0;i<=multiUV;i++){
    const key=i?'uv'+i:'uv';
    assert.equal(subdivided[key].length,subdivided.p.length/3*2);
    assert.deepEqual(subdivided[key].slice(0,base[key].length),base[key]);
   }
   await dab();const fine=await mesh();assert.notDeepEqual(fine.p,subdivided.p);
   await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),base);
   // Undo while viewing the base must still restore the authored fine level.
   await page.tap('#undo-button');assert.deepEqual(await mesh(),subdivided);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),fine);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
   for(let i=0;i<100&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   assert.ok(await page.evaluate(()=>window.snapshot));
   await page.evaluate(()=>onNativeImport('dual-uv-level.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),fine);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.evaluate(v=>{document.querySelector('#export-format').value=v;},'glb');await page.evaluate(()=>document.querySelector('#export-button').click());
   for(let i=0;i<100&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
   const glb=Buffer.from(await page.evaluate(()=>window.snapshot),'base64');
   const json=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12))),p=json.meshes[0].primitives[0];
   for(let i=0;i<=multiUV;i++)assert.ok(p.attributes['TEXCOORD_'+i]>=0);
   assert.equal(json.materials[p.material].pbrMetallicRoughness.baseColorTexture.texCoord,multiUV);
   if(process.env.SCULTA_MULTIRES_UV_GLB)fs.writeFileSync(process.env.SCULTA_MULTIRES_UV_GLB,glb);
   console.log('PASS multires UV0–UV'+multiUV+' texture, authored-level undo/redo, project reopen and GLB');
   if(process.env.SCULTA_MULTIRES_MASK_ABSENCE==='1'){
    if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
    await page.selectOption('#level-select','0');
    await page.tap('#sculpt-mask-invert');
    const painted=await mesh();
    assert.ok(painted.mask.length&&painted.mask.every(value=>value===1));
    await page.selectOption('#level-select','1');
    const before=await mesh();
    assert.deepEqual(before.mask,[]);
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
    for(let i=0;i<160&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
    assert.ok(await page.evaluate(()=>Boolean(window.snapshot)),await page.locator('#toast').textContent());
    await page.evaluate(()=>onNativeImport('independent-level-masks.scultaproject','',snapshot));
    assert.deepEqual(await mesh(),before,'Reopening must not copy the base mask onto the untouched fine level.');
    if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
    await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),painted);
    console.log('PASS reopening keeps an unmasked fine level independent of its painted base');
   }
  }
  if(process.env.SCULTA_MULTIRES_GROUPS==='1'){
   await page.evaluate(()=>loadAdaptiveFixture('secondary',4,true));
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('[data-view=front]');
   await page.tap('#sculpt-mode-toggle');
   await page.evaluate(()=>{
    const m=qaView.selectedObject,g=m.geometry,a=m.material,b=a.clone();
    a.name='Pine cloth';b.name='Copper dye';b.color.set('#e18256');
    b.map=b.map.clone();b.map.channel=0;
    m.material=[a,b];g.clearGroups();
    g.addGroup(0,g.index.count/2,1);g.addGroup(g.index.count/2,g.index.count/2,0);
    qaView.replaceMask(Float32Array.from({length:g.attributes.position.count},(_,i)=>i%13===0?.4:0));
   });
   const groups=()=>page.evaluate(()=>{
    const m=qaView.selectedObject;
    return {slots:m.material.map(t=>[t.name,t.map.channel]),ranges:m.geometry.groups.map(g=>[g.start,g.count,g.materialIndex])};
   });
   const waitSave=async(format)=>{
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(v=>{document.querySelector('#export-format').value=v;},format);await page.evaluate(()=>document.querySelector('#export-button').click());
    for(let i=0;i<160&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
    assert.ok(await page.evaluate(()=>Boolean(window.snapshot)),await page.locator('#toast').textContent());
   };
   const before=await mesh(),base=await groups();
   await page.selectOption('#level-method','smooth');
   await page.tap('#level-add');
   assert.equal(await page.locator('#level-select').inputValue(),'1','Grouped subdivision should create a level.');
   const next=await mesh(),fineGroups=await groups();
   assert.deepEqual(fineGroups.slots,base.slots);
   assert.deepEqual(fineGroups.ranges,base.ranges.map(([start,count,slot])=>[start*4,count*4,slot]));
   assert.equal(next.idx.length,before.idx.length*4);
   assert.equal(next.mask.length,next.p.length/3);
   assert.equal(next.uv1.length,next.p.length/3*2);
   await dab();const authored=await mesh();assert.notDeepEqual(authored.p,next.p);
   await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),before);assert.deepEqual(await groups(),base);
   await page.tap('#undo-button');assert.deepEqual(await mesh(),next);assert.deepEqual(await groups(),fineGroups);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),authored);
   await waitSave('scultaproject');
   const saved=await page.evaluate(()=>snapshot);
   if(process.env.SCULTA_COMPACT_MULTIRES==='1'){
    const sizes=await page.evaluate(async()=>{
     const {packLevels,levelsFor}=await import('/js/multires.mjs');
     const state=levelsFor.get(qaView.selectedObject),sparse=packLevels(state,{compactDetail:true});
     return {dense:JSON.stringify(packLevels(state)).length,compact:JSON.stringify(sparse).length,version:sparse.version};
    });
    assert.equal(sizes.version,5);assert.ok(sizes.compact<sizes.dense);
    console.log('PASS compact multires detail metadata',JSON.stringify(sizes));
   }
   const tampered=await page.evaluate(async(encoded)=>{
    const {packProject,unpackProject}=await import('/js/project-core.mjs');
    const {base64ToBytes,bytesToBase64}=await import('/js/core.mjs');
    const file=unpackProject(base64ToBytes(encoded)),{project}=file;
    const bytes=file.bytes??base64ToBytes(project.sceneSnapshot.data),head=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const oldLength=head.getUint32(12,true),doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+oldLength)));
    const node=doc.nodes.find(n=>n.extras?.scultaLevels?.groups);
    const levels=node.extras.scultaLevels;
    if(levels.version!==6||levels.levels[1].maskInherited!==true||Object.hasOwn(levels.levels[1],'mask'))
      throw Error('Grouped snapshot must only store the parent reference for an unchanged fine mask.');
    for(const group of levels.groups)group[2]=1-group[2];
    const json=new TextEncoder().encode(JSON.stringify(doc)),length=(json.length+3)&~3;
    const output=new Uint8Array(bytes.length-oldLength+length),view=new DataView(output.buffer);
    output.set(bytes.subarray(0,20));output.fill(32,20,20+length);output.set(json,20);
    output.set(bytes.subarray(20+oldLength),20+length);
    view.setUint32(8,output.length,true);view.setUint32(12,length,true);
    return bytesToBase64(packProject(project,output));
   },saved);
   await page.evaluate(encoded=>onNativeImport('bad-material-levels.scultaproject','',encoded),tampered);
   assert.match(await page.locator('#toast').textContent(),/material groups do not match the displayed mesh/i);
   assert.deepEqual(await mesh(),authored);assert.deepEqual(await groups(),fineGroups);
   await page.evaluate(encoded=>onNativeImport('ordered-material-levels.scultaproject','',encoded),saved);
   assert.deepEqual(await mesh(),authored);assert.deepEqual(await groups(),fineGroups);
   if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
   await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),before);assert.deepEqual(await groups(),base);
   await page.selectOption('#level-select','1');assert.deepEqual(await mesh(),authored);assert.deepEqual(await groups(),fineGroups);
   await waitSave('glb');
   const glb=Buffer.from(await page.evaluate(()=>snapshot),'base64');
   const doc=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12))),parts=doc.meshes[0].primitives;
   assert.equal(parts.length,2);
   assert.deepEqual(parts.map(p=>doc.materials[p.material].name),['Copper dye','Pine cloth']);
   assert.deepEqual(parts.map(p=>doc.materials[p.material].pbrMetallicRoughness.baseColorTexture.texCoord),[0,1]);
   assert.deepEqual(parts.map(p=>doc.accessors[p.indices].count),fineGroups.ranges.map(([,count])=>count));
   if(process.env.SCULTA_MULTIRES_GROUPS_GLB)fs.writeFileSync(process.env.SCULTA_MULTIRES_GROUPS_GLB,glb);
   await page.tap('#layer-add');await dab();
   const withLayer=await mesh();assert.notDeepEqual(withLayer.p,authored.p);
   await page.selectOption('#level-select','0');assert.deepEqual(await mesh(),before);assert.deepEqual(await groups(),base);
   await waitSave('scultaproject');
   if(process.env.SCULTA_COMPACT_MULTIRES_PROJECT)
    fs.writeFileSync(process.env.SCULTA_COMPACT_MULTIRES_PROJECT,Buffer.from(await page.evaluate(()=>snapshot),'base64'));
   await page.evaluate(()=>onNativeImport('coarse-layered-material-levels.scultaproject','',snapshot));
   assert.deepEqual(await mesh(),before);assert.deepEqual(await groups(),base);
   if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
   await page.selectOption('#level-select','1');
   assert.deepEqual(await mesh(),withLayer);assert.deepEqual(await groups(),fineGroups);
   assert.deepEqual(await page.locator('#layer-index option').allTextContents(),['Layer 1']);
   if(process.env.SCULTA_MULTIRES_LEGACY_SAMPLE){
    const prior=fs.readFileSync(process.env.SCULTA_MULTIRES_LEGACY_SAMPLE).toString('base64');
    await page.evaluate(payload=>onNativeImport('qa28-layered-material-levels.scultaproject','',payload),prior);
    assert.deepEqual(await mesh(),before);assert.deepEqual(await groups(),base);
    if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
    await page.selectOption('#level-select','1');
    assert.deepEqual(await mesh(),withLayer);assert.deepEqual(await groups(),fineGroups);
    console.log('PASS QA v28 grouped project loads exactly in the new snapshot reader');
   }
   console.log('PASS grouped smooth multires, authored layers, texture UVs, exact history, project reopen and GLB');
  }
  if(process.env.SCULTA_CAGE_BRIDGE_WINDING==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,4));
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.selectOption('#workspace','all');
   await page.tap('[data-view=front]');
   await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const m=qaView.selectedObject;
    const points=[[-.87,-.43,0],[-.32,-.43,0],[-.32,.43,0],[-.87,.43,0],
                  [.32,-.43,0],[.87,-.43,0],[.87,.43,0],[.32,.43,0]];
    cages.set(m,{points,edges:[],faces:[[0,1,2,3],[4,5,6,7]]});
   });
   await page.tap('#cage-toggle');
   const c=page.locator('#viewport-canvas');
   await c.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const screen=await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const {Vector3}=await import('/vendor/three/build/three.module.js');
    const view=qaView,m=view.selectedObject,box=view.canvas.getBoundingClientRect();
    return [1,2,7,4].map(i=>{
     const p=new Vector3(...cages.get(m).points[i]).applyMatrix4(m.matrixWorld).project(view.camera);
     return [box.x+box.width*(p.x+1)*.5,box.y+box.height*(1-p.y)*.5];
    });
   });
   for(const point of screen)await page.touchscreen.tap(...point);
   assert.match(await page.locator('#cage-report').textContent(),/4 selected/);
   await page.tap('[data-cage=bridge]');
   const report=page.locator('#cage-report');
   assert.match(await report.textContent(),/3\/3 quads.*0 winding conflicts/);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.tap('[data-cage=export]');
   const bridged=await page.evaluate(()=>atob(snapshot));
   assert.equal(bridged.match(/^f /gm)?.length,3);
   await page.tap('[data-cage=undo]');
   assert.match(await report.textContent(),/2\/2 quads.*0 winding conflicts/);
   await page.tap('[data-cage=redo]');
   await page.tap('[data-cage=export]');
   assert.equal(await page.evaluate(()=>atob(snapshot)),bridged);
   if(process.env.SCULTA_CAGE_BRIDGE_OBJ)fs.writeFileSync(process.env.SCULTA_CAGE_BRIDGE_OBJ,bridged);
   await page.tap('#cage-toggle');
   await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const m=qaView.selectedObject,current=cages.get(m);
    cages.set(m,{...current,faces:[current.faces[0],current.faces[1].slice().reverse()]});
   });
   await page.tap('#cage-toggle');
   await c.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   for(const point of screen)await page.touchscreen.tap(...point);
   assert.match(await report.textContent(),/4 selected/);
   await page.tap('[data-cage=bridge]');
   assert.match(await page.locator('#toast').textContent(),/Bridge winding conflicts/);
   assert.match(await report.textContent(),/2\/2 quads.*0 winding conflicts/);
   if(process.env.SCULTA_CAGE_REVERSE_FACE==='1'){
    const reverse=page.locator('[data-cage=reverse-face]');
    assert.equal(await reverse.count(),1,'Expose a face winding correction in the cage editor.');
    await page.tap('[data-cage=clear]');
    assert.equal(await reverse.isDisabled(),true);
    const snap=async ids=>page.evaluate(async ids=>{
     const {cages}=await import('/js/retopo.mjs');
     const {Vector3}=await import('/vendor/three/build/three.module.js');
     const view=qaView,m=view.selectedObject,box=view.canvas.getBoundingClientRect();
     return ids.map(i=>{
      const p=new Vector3(...cages.get(m).points[i]).applyMatrix4(m.matrixWorld).project(view.camera);
      return [box.x+box.width*(p.x+1)*.5,box.y+box.height*(1-p.y)*.5];
     });
    },ids);
    await c.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
    for(const point of await snap([6,4,7,5]))await page.touchscreen.tap(...point);
    assert.ok(await reverse.isEnabled());
    await reverse.tap();
    const right=()=>page.evaluate(async()=>{
     const {cages}=await import('/js/retopo.mjs');
     return Array.from(cages.get(qaView.selectedObject).faces[1]);
    });
    assert.deepEqual(await right(),[7,4,5,6]);
    await page.tap('[data-cage=undo]');assert.deepEqual(await right(),[7,6,5,4]);
    await page.tap('[data-cage=redo]');assert.deepEqual(await right(),[7,4,5,6]);
    await page.tap('[data-cage=clear]');
    await c.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
    for(const point of await snap([1,2,7,4]))await page.touchscreen.tap(...point);
    await page.tap('[data-cage=bridge]');
    assert.match(await report.textContent(),/3[/]3 quads.*0 winding conflicts/);
    await page.tap('[data-cage=export]');
    if(process.env.SCULTA_CAGE_REVERSE_OBJ)fs.writeFileSync(process.env.SCULTA_CAGE_REVERSE_OBJ,await page.evaluate(()=>atob(snapshot)));
    console.log('PASS reverse face repairs the blocked bridge with exact undo/redo');
   }
   await page.tap('#cage-toggle');
   console.log('PASS correctly wound cage bridge from ordered touch, export and exact undo/redo');
  }
  if(process.env.SCULTA_CAGE_BRIDGE_ROWS==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,4));
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.selectOption('#workspace','all');
   await page.tap('[data-view=front]');
   await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const points=[-.87,-.32,.32,.87].flatMap(x=>[-.65,0,.65].map(y=>[x,y,0]));
    cages.set(qaView.selectedObject,{points,edges:[],faces:[[0,3,4,1],[1,4,5,2],[6,9,10,7],[7,10,11,8]]});
   });
   await page.tap('#cage-toggle');
   const button=page.locator('[data-cage=bridge-rows]');
   assert.equal(await button.count(),1,'Expose the row bridge in the touch editor.');
   assert.equal(await button.isDisabled(),true);
   assert.match(await page.locator('#cage-bridge-rows-help').textContent(),/same direction/);
   await page.locator('#viewport-canvas').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const screen=await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const {Vector3}=await import('/vendor/three/build/three.module.js');
    const view=qaView,m=view.selectedObject,box=view.canvas.getBoundingClientRect();
    return [3,4,5,6,7,8].map(i=>{
     const p=new Vector3(...cages.get(m).points[i]).applyMatrix4(m.matrixWorld).project(view.camera);
     return [box.x+box.width*(p.x+1)*.5,box.y+box.height*(1-p.y)*.5];
    });
   });
   for(const point of screen)await page.touchscreen.tap(...point);
   const report=page.locator('#cage-report');
   assert.match(await report.textContent(),/6 selected/);
   assert.equal(await button.isEnabled(),true);
   await button.tap();
   assert.match(await report.textContent(),/6[/]6 quads.*0 winding conflicts.*0 pinched/);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.tap('[data-cage=export]');
   const strip=await page.evaluate(()=>atob(snapshot));
   assert.equal(strip.match(/^f /gm)?.length,6);
   await page.tap('[data-cage=undo]');
   assert.match(await report.textContent(),/4[/]4 quads.*0 winding conflicts/);
   await page.tap('[data-cage=redo]');
   await page.tap('[data-cage=export]');
   assert.equal(await page.evaluate(()=>atob(snapshot)),strip);
   if(process.env.SCULTA_CAGE_BRIDGE_ROWS_OBJ)fs.writeFileSync(process.env.SCULTA_CAGE_BRIDGE_ROWS_OBJ,strip);
   await page.tap('#cage-toggle');
   console.log('PASS touch bridge rows adds two quads as one exact undoable operation');
  }
  if(process.env.SCULTA_CAGE_WINDING_MARKERS==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,4));
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.selectOption('#workspace','all');
   await page.tap('[data-view=front]');
   await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const points=[[-.75,-.5,0],[0,-.5,0],[0,.5,0],[-.75,.5,0],[.75,-.5,0],[.75,.5,0]];
    cages.set(qaView.selectedObject,{points,edges:[],faces:[[0,1,2,3],[1,2,5,4]]});
   });
   await page.tap('#cage-toggle');
   const report=page.locator('#cage-report');
   assert.match(await report.textContent(),/1 winding conflicts/);
   const markers=()=>page.evaluate(()=>{
    const line=qaView.scene.getObjectByName('Retopology winding conflicts');
    return line?Array.from(line.geometry.attributes.position.array):null;
   });
   assert.deepEqual(await markers(),[0,-.5,0,0,.5,0],'Highlight only the exact conflicting edge.');
   assert.ok(await page.locator('#cage-winding-hint').isVisible());
   const canvas=page.locator('#viewport-canvas');
   await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   if(process.env.SCULTA_CAGE_WINDING_SCREENSHOT)await canvas.screenshot({path:process.env.SCULTA_CAGE_WINDING_SCREENSHOT});
   const screen=await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const {Vector3}=await import('/vendor/three/build/three.module.js');
    const view=qaView,m=view.selectedObject,box=view.canvas.getBoundingClientRect();
    return [1,2,5,4].map(i=>{
     const p=new Vector3(...cages.get(m).points[i]).applyMatrix4(m.matrixWorld).project(view.camera);
     return [box.x+box.width*(p.x+1)*.5,box.y+box.height*(1-p.y)*.5];
    });
   });
   for(const point of screen)await page.touchscreen.tap(...point);
   await page.tap('[data-cage=reverse-face]');
   assert.match(await report.textContent(),/0 winding conflicts/);
   assert.equal(await markers(),null);
   assert.equal(await page.locator('#cage-winding-hint').isVisible(),false);
   await page.tap('[data-cage=undo]');
   assert.deepEqual(await markers(),[0,-.5,0,0,.5,0]);
   await page.tap('[data-cage=redo]');
   assert.equal(await markers(),null);
   await page.evaluate(()=>{window.snapshot=null;});
   await page.tap('[data-cage=export]');
   assert.equal(await page.evaluate(()=>atob(snapshot).match(/^l /gm)),null,'Diagnostic line is not exported as geometry.');
   if(process.env.SCULTA_CAGE_REPAIR_WINDING==='1'){
    const repair=page.locator('[data-cage=repair-winding]');
    assert.equal(await repair.count(),1,'Expose repair of an entire connected cage island.');
    await page.tap('[data-cage=undo]');
    assert.deepEqual(await markers(),[0,-.5,0,0,.5,0]);
    await page.tap('[data-cage=clear]');
    await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
    const seed=await page.evaluate(async()=>{
     const {cages}=await import('/js/retopo.mjs');
     const {Vector3}=await import('/vendor/three/build/three.module.js');
     const view=qaView,m=view.selectedObject,box=view.canvas.getBoundingClientRect();
     return [0,1,2,3].map(i=>{
      const p=new Vector3(...cages.get(m).points[i]).applyMatrix4(m.matrixWorld).project(view.camera);
      return [box.x+box.width*(p.x+1)*.5,box.y+box.height*(1-p.y)*.5];
     });
    });
    for(const point of seed)await page.touchscreen.tap(...point);
    assert.equal(await repair.isEnabled(),true);
    await repair.tap();
    assert.equal(await markers(),null);
    const faces=await page.evaluate(async()=>{
     const {cages}=await import('/js/retopo.mjs');
     return cages.get(qaView.selectedObject).faces;
    });
    assert.deepEqual(faces,[[0,1,2,3],[1,4,5,2]]);
    await page.tap('[data-cage=undo]');assert.deepEqual(await markers(),[0,-.5,0,0,.5,0]);
    await page.tap('[data-cage=redo]');assert.equal(await markers(),null);
    await page.tap('[data-cage=export]');
    if(process.env.SCULTA_CAGE_REPAIR_OBJ)fs.writeFileSync(process.env.SCULTA_CAGE_REPAIR_OBJ,await page.evaluate(()=>atob(snapshot)));
    console.log('PASS island winding repair follows the selected seed and supports exact undo/redo');
   }
   await page.tap('#cage-toggle');
   console.log('PASS identifies the exact reversed-edge conflict and clears the marker when repaired');
  }
  if(process.env.SCULTA_CAGE_SAFE_MOVE==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,4));
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.selectOption('#workspace','all');
   await page.tap('[data-view=front]');
   await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    cages.set(qaView.selectedObject,{points:[[-.7,-.25,0],[.7,-.25,0],[0,.5,0]],edges:[],faces:[[0,1,2]]});
   });
   await page.tap('#cage-toggle');
   const canvas=page.locator('#viewport-canvas');
   const read=()=>page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');return cages.get(qaView.selectedObject);
   });
   const touch=async(positions)=>{
    await canvas.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
    const points=await page.evaluate(async positions=>{
     const {Vector3}=await import('/vendor/three/build/three.module.js');
     const view=qaView,m=view.selectedObject,box=view.canvas.getBoundingClientRect();
     return positions.map(coords=>{
      const p=new Vector3(...coords).applyMatrix4(m.matrixWorld).project(view.camera);
      return [box.x+box.width*(p.x+1)*.5,box.y+box.height*(1-p.y)*.5];
     });
    },positions);
    for(const point of points)await page.touchscreen.tap(...point);
   };
   const before=await read();
   await touch([[0,.5,0]]);
   await page.tap('[data-cage=move]');
   await touch([[0,-.6,0]]);
   assert.match(await page.locator('#toast').textContent(),/flip.*cage face/i);
   assert.deepEqual(await read(),before);
   assert.equal(await page.locator('[data-cage=undo]').isDisabled(),true);
   await page.tap('[data-cage=move]');
   await touch([[.12,.55,0]]);
   const after=await read();
   assert.ok(after.points[2][0]>.05&&after.points[2][1]>.5);
   await page.tap('[data-cage=undo]');assert.deepEqual(await read(),before);
   await page.tap('[data-cage=redo]');assert.deepEqual(await read(),after);
   await page.tap('#cage-toggle');
   console.log('PASS moving a cage point rejects the face flip and commits a safe drag normally');
  }
  if(process.env.SCULTA_CAGE_DENSE_WRAP==='1'){
   await page.evaluate(async()=>{
    const T=await import('/vendor/three/build/three.module.js');
    const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
    const source=new T.Mesh(new T.SphereGeometry(1,112,96),new T.MeshStandardMaterial());
    source.name='ShrinkwrapQA';
    const bytes=new Uint8Array(await new GLTFExporter().parseAsync(source,{binary:true}));
    await onNativeImport('ShrinkwrapQA.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
   });
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'ShrinkwrapQA'}).first().tap();
   await page.selectOption('#workspace','all');
   await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const {generate}=await import('/js/guided.mjs');
    const {SphereGeometry}=await import('/vendor/three/build/three.module.js');
    const cage=generate(new SphereGeometry(1,32,24),1,undefined,4);
    cage.points=cage.points.map(p=>p.map(v=>v*1.04));
    cages.set(qaView.selectedObject,cage);
    window.denseWrapJobs=0;window.denseRelaxJobs=0;window.holdWrap=true;
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(payload,...args){
     if(payload?.wrap?.action==='relax'){denseRelaxJobs++;window.denseRelaxPasses=payload.wrap.passes;}
     else if(payload?.wrap){denseWrapJobs++;if(holdWrap)return;}
     return post.call(this,payload,...args);
    };
   });
   await page.tap('#cage-toggle');
   const read=()=>page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const m=qaView.selectedObject;
    return {cage:cages.get(m),source:Array.from(m.geometry.attributes.position.array)};
   });
   const start=await read(),report=page.locator('#cage-report');
   if(process.env.SCULTA_CAGE_DENSE_SURFACE_PROJECT){
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
    for(let i=0;i<160&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
    assert.ok(await page.evaluate(()=>Boolean(window.snapshot)),await page.locator('#toast').textContent());
    fs.writeFileSync(process.env.SCULTA_CAGE_DENSE_SURFACE_PROJECT,Buffer.from(await page.evaluate(()=>snapshot),'base64'));
   }
   await page.tap('[data-cage=wrap]');
   assert.equal(await page.evaluate(()=>denseWrapJobs),1,'Use the worker for dense shrinkwrap.');
   assert.match(await report.textContent(),/Shrinkwrapping cage/);
   const details=page.locator('#cage-panel details').first();
   if(!await details.evaluate(e=>e.open))await page.tap('#cage-panel details > summary');
   await page.tap('[data-cage=cancel]');
   assert.deepEqual(await read(),start);
   assert.equal(await page.locator('[data-cage=undo]').isDisabled(),true);
   await page.evaluate(()=>{holdWrap=false;});
   await page.tap('[data-cage=wrap]');
   for(let i=0;i<160&&await page.locator('[data-cage=undo]').isDisabled();i++)await page.waitForTimeout(50);
   assert.equal(await page.evaluate(()=>denseWrapJobs),2);
   const result=await read();
   assert.deepEqual(result.source,start.source);
   assert.deepEqual(result.cage.faces,start.cage.faces);
   assert.ok(result.cage.points.every(p=>Math.abs(Math.hypot(...p)-1)<.002));
   assert.ok(start.cage.points.every(p=>Math.hypot(...p)>1.03));
   await page.tap('[data-cage=undo]');assert.deepEqual(await read(),start);
   await page.tap('[data-cage=redo]');assert.deepEqual(await read(),result);
   if(process.env.SCULTA_CAGE_DENSE_RELAX==='1'){
    const passes=process.env.SCULTA_CAGE_RELAX_PASSES==='1'?3:1;
    await page.selectOption('#cage-relax-passes',String(passes));
    await page.tap('[data-cage=relax]');
    assert.equal(await page.evaluate(()=>denseRelaxJobs),1,'Use one worker job for all dense cage passes.');
    assert.equal(await page.evaluate(()=>denseRelaxPasses),passes);
    for(let i=0;i<160&&(await report.textContent()).includes('Relaxing');i++)await page.waitForTimeout(50);
    const smooth=await read();
    assert.deepEqual(smooth.source,result.source);
    assert.deepEqual(smooth.cage.faces,result.cage.faces);
    assert.notDeepEqual(smooth.cage.points,result.cage.points);
    assert.ok(smooth.cage.points.every(p=>Math.abs(Math.hypot(...p)-1)<.002));
    await page.tap('[data-cage=undo]');assert.deepEqual(await read(),result);
    await page.tap('[data-cage=redo]');assert.deepEqual(await read(),smooth);
    console.log('PASS dense cage relaxation uses the worker and preserves an exact undo/redo entry');
   }
   await page.tap('#cage-toggle');
   console.log('PASS dense worker shrinkwrap preserves the source, cancels safely and undoes exactly');
  }
  if(process.env.SCULTA_CAGE_RELAX_BORDER==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,4));
   await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.selectOption('#workspace','all');
   await page.tap('[data-view=front]');
   await page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');
    const points=[-.65,0,.65].flatMap(y=>[-.65,0,.65].map(x=>[x,y,0]));
    points[4]=[-.21,.17,0];
    cages.set(qaView.selectedObject,{points,edges:[],faces:[[0,1,4,3],[1,2,5,4],[3,4,7,6],[4,5,8,7]]});
   });
   await page.tap('#cage-toggle');
   const pin=page.locator('#cage-relax-pin-border');
   assert.equal(await pin.count(),1,'Expose open-border pinning for Relax.');
   const view=()=>page.evaluate(async()=>{
    const {cages}=await import('/js/retopo.mjs');return cages.get(qaView.selectedObject);
   });
   const before=await view();
   await page.selectOption('#cage-relax-passes','1');
   await pin.check();
   await page.tap('[data-cage=relax]');
   const pinned=await view();
   assert.deepEqual(pinned.points.filter((_,i)=>i!==4),before.points.filter((_,i)=>i!==4));
   assert.notDeepEqual(pinned.points[4],before.points[4]);
   await page.tap('[data-cage=undo]');assert.deepEqual(await view(),before);
   await page.tap('[data-cage=redo]');assert.deepEqual(await view(),pinned);
   await page.tap('[data-cage=undo]');
   if(process.env.SCULTA_CAGE_RELAX_PASSES==='1'){
    assert.equal(await page.locator('#cage-relax-passes').count(),1,'Expose a bounded Relax pass count.');
    await page.selectOption('#cage-relax-passes','3');
    await page.tap('[data-cage=relax]');
    const repeated=await view();
    assert.deepEqual(repeated.points.filter((_,i)=>i!==4),before.points.filter((_,i)=>i!==4));
    assert.ok(Math.hypot(...repeated.points[4])<Math.hypot(...pinned.points[4]),JSON.stringify({before:before.points[4],pinned:pinned.points[4],repeated:repeated.points[4],passCount:await page.locator('#cage-relax-passes').inputValue(),status:await page.locator('#toast').textContent()}));
    await page.tap('[data-cage=undo]');assert.deepEqual(await view(),before);
    await page.tap('[data-cage=redo]');assert.deepEqual(await view(),repeated);
    await page.tap('[data-cage=undo]');
    await page.selectOption('#cage-relax-passes','1');
    console.log('PASS three pinned Relax passes form one exact undoable edit');
   }
   await pin.uncheck();
   await page.tap('[data-cage=relax]');
   assert.notDeepEqual((await view()).points[0],before.points[0]);
   await page.tap('#cage-toggle');
   console.log('PASS retopology Relax pins the open border on demand and preserves exact history');
  }
  const timings=await page.evaluate(()=>window.adaptiveTiming);
  if(process.env.SCULTA_CUSTOM_BRUSH==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');
   assert.equal(await page.locator('#custom-brush-library').count(),1,'The named brush editor must be wired into Sculpt.');
   if(process.env.SCULTA_BRUSH_TRIAL==='1'){
    const sceneBefore=await mesh();
    await page.selectOption('#sculpt-brush','draw');
    await page.locator('#sculpt-brush-trial summary').tap();
    await page.fill('#brush-trial-pressure','0');
    await page.tap('#brush-trial-run');
    await page.locator('#brush-trial-status').filter({hasText:/No sample points moved/}).waitFor();
    await page.fill('#brush-trial-pressure','.7');
    await page.tap('#brush-trial-run');
    await page.locator('#brush-trial-status').filter({hasText:/[1-9]\d* sample points moved/}).waitFor();
    assert.ok(await page.locator('#brush-trial-canvas').isVisible());
    if(process.env.SCULTA_ALL_BRUSH_TRIALS==='1'){
     const choices=await page.locator('#sculpt-brush option').evaluateAll(list=>list.map(o=>o.value));
     assert.equal(new Set(choices).size,30);
     for(const brush of choices){
      await page.selectOption('#sculpt-brush',brush);
      await page.evaluate(()=>{document.querySelector('#brush-trial-status').textContent='';});
      await page.tap('#brush-trial-run');
      await page.waitForFunction(()=>document.querySelector('#brush-trial-status').textContent.length>0);
      const message=await page.locator('#brush-trial-status').textContent();
      assert.match(message,/^[1-9]\d* sample points moved/,brush+' '+message);
      assert.deepEqual(await mesh(),sceneBefore,brush);
     }
     await page.selectOption('#sculpt-brush','draw');
     console.log('PASS all 30 brush trials produced movement without editing the scene');
    }
    assert.deepEqual(await mesh(),sceneBefore);
    console.log('PASS pressure-aware brush trial leaves the scene mesh byte-for-byte unchanged');
   }
   await page.selectOption('#sculpt-brush','rake');
   await page.selectOption('#sculpt-alpha','stamp');
   const pad=page.locator('#stamp-map');
   await pad.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const r=await pad.boundingBox();await page.touchscreen.tap(r.x+r.width*.4,r.y+r.height*.6);
   await page.tap('#brush-save');
   const legacy=await page.evaluate(()=>localStorage.getItem('sculta.brush.v1.1'));
   assert.ok(legacy,'The existing slot must still save.');
   await page.locator('#custom-brush-library summary').tap();
   await page.fill('#custom-brush-name','Fine grooves');await page.tap('#custom-brush-save');
   const recipe=await page.evaluate(()=>({
    brush:qaView.sculptSettings.brush,alpha:qaView.sculptSettings.alpha,stamp:Array.from(qaView.alphaStamp??[])
   }));
   assert.equal(recipe.brush,'rake');assert.equal(recipe.alpha,'stamp');assert.ok(recipe.stamp.some(Boolean));
   await page.selectOption('#sculpt-brush','draw');
   await page.selectOption('#sculpt-alpha','round');
   await page.check('#sculpt-symmetry-x');
   await page.tap('#custom-brush-use');
   const loaded=await page.evaluate(()=>({
    brush:qaView.sculptSettings.brush,alpha:qaView.sculptSettings.alpha,stamp:Array.from(qaView.alphaStamp??[])
   }));
   assert.deepEqual(loaded,recipe);
   assert.equal(await page.locator('#sculpt-symmetry-x').isChecked(),true);
   if(process.env.SCULTA_CUSTOM_BRUSH_PROJECT==='1'){
    assert.equal(await page.locator('#custom-brush-project-use').count(),1,'Project carry must be explicit.');
    const localBefore=await page.evaluate(()=>localStorage.getItem('sculta.brush.library.v1'));
    await page.tap('#custom-brush-project-use');
    await page.locator('#custom-brush-project-status').filter({hasText:'Fine grooves'}).waitFor();
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
    for(let i=0;i<100&&!await page.evaluate(()=>Boolean(window.snapshot));i++)await page.waitForTimeout(50);
    assert.ok(await page.evaluate(()=>window.snapshot));
    await page.tap('#custom-brush-project-remove');
    await page.selectOption('#sculpt-brush','taper');await page.selectOption('#sculpt-alpha','round');
    await page.evaluate(()=>onNativeImport('custom-brush-project.scultaproject','',snapshot));
    const restored=await page.evaluate(()=>({
     brush:qaView.sculptSettings.brush,alpha:qaView.sculptSettings.alpha,stamp:Array.from(qaView.alphaStamp??[])
    }));
    assert.deepEqual(restored,recipe);
    assert.equal(await page.evaluate(()=>localStorage.getItem('sculta.brush.library.v1')),localBefore);
    await page.locator('#custom-brush-project-status').filter({hasText:'Fine grooves'}).waitFor();
    if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
    console.log('PASS one carried project brush restores without changing the local library');
   }
   await page.fill('#custom-brush-name','fine grooves');await page.tap('#custom-brush-save');
   await page.locator('#toast').filter({hasText:/already saved/i}).waitFor();
   await page.selectOption('#sculpt-brush','taper');await page.fill('#custom-brush-name','Detail taper');
   await page.tap('#custom-brush-update');
   assert.deepEqual(await page.locator('#custom-brush-pick option').allTextContents(),['Choose a saved brush','Detail taper']);
   await page.reload();await page.locator('.scene-item').first().waitFor();
   assert.deepEqual(await page.locator('#custom-brush-pick option').allTextContents(),['Choose a saved brush','Detail taper']);
   await page.locator('.scene-item').first().tap();
   await page.selectOption('#workspace','sculpt');
   if((await page.locator('#sculpt-mode-toggle').textContent()).includes('Enter'))await page.tap('#sculpt-mode-toggle');
   await page.locator('#custom-brush-library summary').tap();
   await page.selectOption('#custom-brush-pick','detail taper');
   await page.tap('#custom-brush-use');
   assert.equal(await page.locator('#sculpt-brush').inputValue(),'taper');
   let portable;
   if(process.env.SCULTA_PORTABLE_BRUSH==='1'){
    await page.evaluate(()=>{
     const bridge=window.NativeBridge??={};
     const save=bridge.saveExport;
     bridge.saveExport=(name,mime,base64)=>{
      if(name.endsWith('.scultabrush'))window.portableBrush={name,mime,base64};else save?.(name,mime,base64);
     };
    });
    await page.tap('#custom-brush-export');
    portable=await page.evaluate(()=>window.portableBrush);
    assert.ok(portable.name.endsWith('.scultabrush')&&portable.mime==='application/json');
    const document=JSON.parse(Buffer.from(portable.base64,'base64'));
    assert.equal(document.brush.name,'Detail taper');
    assert.deepEqual(document.brush.stamp,recipe.stamp);
    const local=await page.evaluate(()=>localStorage.getItem('sculta.brush.library.v1'));
    await page.evaluate(({name,mime,base64})=>onNativeImport(name,mime,base64),portable);
    await page.locator('#toast').filter({hasText:/Existing brushes were not changed/i}).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('sculta.brush.library.v1')),local);
   }
   await page.tap('#custom-brush-delete');
   assert.deepEqual(await page.locator('#custom-brush-pick option').allTextContents(),['Choose a saved brush']);
   if(portable){
    await page.selectOption('#sculpt-brush','draw');
    const payload=Buffer.from(portable.base64,'base64');
    await page.setInputFiles('#custom-brush-file',{name:portable.name,mimeType:portable.mime,buffer:payload});
    await page.locator('#toast').filter({hasText:/imported.*Use brush to apply/i}).waitFor();
    assert.deepEqual(await page.locator('#custom-brush-pick option').allTextContents(),['Choose a saved brush','Detail taper']);
    assert.equal(await page.locator('#sculpt-brush').inputValue(),'draw');
    await page.tap('#custom-brush-use');
    assert.equal(await page.locator('#sculpt-brush').inputValue(),'taper');
    const stamp=await page.locator('#stamp-map').evaluate(canvas=>{
     const rgba=canvas.getContext('2d').getImageData(0,0,32,32).data;
     return Array.from({length:1024},(_,i)=>rgba[4*i+3]);
    });
    assert.deepEqual(stamp,recipe.stamp);
    if(process.env.SCULTA_PORTABLE_BRUSH_FILE)fs.writeFileSync(process.env.SCULTA_PORTABLE_BRUSH_FILE,payload);
    console.log('PASS standalone brush export, duplicate refusal, file import, and explicit stamp application');
   }
   assert.equal(await page.evaluate(()=>localStorage.getItem('sculta.brush.v1.1')),legacy);
   console.log('PASS named custom brush and stamp, edits, duplicates, reload, deletion, and legacy slot preservation');
  }
  if(process.env.SCULTA_CURVED_SHAPE_BRIDGE==='1'){
   await page.evaluate(()=>loadAdaptiveFixture(false,64,false,'curved'));await page.tap('#run-button');
   await page.locator('.scene-item').filter({hasText:'Adaptive'}).first().tap();
   await page.tap('#sculpt-mode-toggle');await page.tap('[data-view=front]');
   await page.selectOption('#sculpt-brush','draw');
   const original=await mesh();
   const c=page.locator('#viewport-canvas');
   await c.evaluate(e=>{
    e.scrollIntoView({block:'center',behavior:'instant'});
    qaView.updateSculptSettings({radius:.13,spacing:.9,strength:.4,symmetry:[],mode:'sculpt'});
   });
   await c.evaluate(el=>{
    const view=qaView,r=el.getBoundingClientRect(),selected=view.selectedObject;
    const position=x=>{
     const p=selected.position.clone().set(x,0,.62*(1-Math.abs(x)));
     selected.localToWorld(p);p.project(view.camera);
     return [r.x+(p.x+1)*r.width/2,r.y+(1-p.y)*r.height/2];
    };
    const send=(type,x)=>{
     const [clientX,clientY]=position(x);
     el.dispatchEvent(new PointerEvent(type,{pointerType:'pen',pointerId:94,
      pressure:type==='pointerup'?0:1,buttons:type==='pointerup'?0:1,
      isPrimary:true,button:0,bubbles:true,clientX,clientY}));
    };
    send('pointerdown',-.42);send('pointermove',.42);send('pointerup',.42);
   });
   const drawn=await mesh(),dx=(lo,hi)=>{
    const values=[];
    for(let i=0;i<original.p.length;i+=3){
     if(original.p[i]>=lo&&original.p[i]<=hi&&Math.abs(original.p[i+1])<.09)
      values.push(drawn.p[i]-original.p[i]);
    }
    return values;
   };
   const left=dx(-.24,-.12),right=dx(.12,.24);
   assert.ok(Math.min(...left)<-.001&&Math.max(...left)<=1e-6&&
      Math.max(...right)>.001&&Math.min(...right)>=-1e-6,
      JSON.stringify({left:[Math.min(...left),Math.max(...left)],right:[Math.min(...right),Math.max(...right)]}));
   await page.tap('#undo-button');assert.deepEqual(await mesh(),original);
   await page.tap('#redo-button');assert.deepEqual(await mesh(),drawn);
   if(process.env.SCULTA_CURVED_BRUSH_EXPORT){
    await page.evaluate(()=>{window.snapshot=null;});
    await page.evaluate(v=>{document.querySelector('#export-format').value=v;},'glb');await page.evaluate(()=>document.querySelector('#export-button').click());
    await page.waitForFunction(()=>typeof window.snapshot==='string'&&window.snapshot.length>0);
    fs.writeFileSync(process.env.SCULTA_CURVED_BRUSH_EXPORT,Buffer.from(await page.evaluate(()=>snapshot),'base64'));
   }
   console.log('PASS interpolated Draw dabs follow both sides of a folded surface');
  }
  assert.deepEqual(errors,[]);
  assert.ok(timings.elapsedMs>0&&timings.maxGapMs>0);
  console.log(JSON.stringify({vertices:before.p.length/3,indicesBefore:before.idx.length,indicesAfter:refined.idx.length,gpuSwap,...timings}));
  console.log('PASS: adaptive touch refine, exact undo/redo, project reopen and interruption guards',before.idx.length,refined.idx.length);
 }finally{await b.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
