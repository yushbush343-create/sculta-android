// Supply playwright-core and CHROMIUM_EXECUTABLE_PATH outside the repository.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const segments=Number(process.env.SCULTA_MIRROR_SEGMENTS??5);
const axes=Number(process.env.SCULTA_MIRROR_AXES??1);
const seams=process.env.SCULTA_MIRROR_SEAMS==="1",charts=seams?2:1,plane=process.env.SCULTA_MIRROR_PLANE==='1';
assert.ok([1,2,3].includes(axes));
assert.ok(Number.isInteger(segments)&&segments>=5&&(1<<axes)*charts*segments*segments<=20000);
const assets=path.resolve(__dirname,'../app/src/main/assets'), mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm'};
const server=http.createServer((req,res)=>{
 const p=path.join(assets,req.url==='/'?'index.html':req.url);
 if(!p.startsWith(assets+path.sep)||!fs.existsSync(p))return res.writeHead(404).end();
 res.setHeader('content-type',mime[path.extname(p)]??'application/octet-stream');fs.createReadStream(p).pipe(res);
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH??await require('@sparticuz/chromium').executablePath(),args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
 try{
  const page=await b.newPage({hasTouch:true,viewport:{width:390,height:844}});
  page.setDefaultTimeout(12000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.locator('.scene-item').first().waitFor();
  await page.evaluate(async ({n,axes,charts,plane})=>{
   const T=await import('/vendor/three/build/three.module.js');
   const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
   const {ScultaViewport}=await import('/js/viewport.mjs');
   const set=ScultaViewport.prototype.setSculptMode;
   ScultaViewport.prototype.setSculptMode=function(...a){window.qaMirrorView=this;return set.apply(this,a);};
   const p=[],i=[],uv=[],copies=1<<axes;
   for(let side=0;side<copies;side++)for(let chart=0;chart<charts;chart++)
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
     const sx=side&1?-1:1,sy=side&2?-1:1,sz=side&4?-1:1;
     p.push(sx*(.5+chart+x/(n-1)),axes>=2?sy*(.5+y/(n-1)):y/(n-1)-.5,axes>=3?sz*.65:0);
     uv.push(chart?1-x/(n-1):x/(n-1),y/(n-1));
    }
   for(let side=0;side<copies;side++)for(let chart=0;chart<charts;chart++)
    for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
     const a=(side*charts+chart)*n*n+y*n+x,b=a+1,c=a+n+1,d=a+n;
     if(((side&1)?1:0)+((side&2)?1:0)+((side&4)?1:0)===1||side===7)i.push(a,c,b,a,d,c);else i.push(a,b,c,a,c,d);
    }
   if(plane){
    p.splice(0,p.length,0,0,0,0,1,0,-1,.5,0,1,.5,0);
    i.splice(0,i.length,0,1,2,1,0,3);
   }
   const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(i);g.computeVertexNormals();
   if(charts>1)g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
   const mesh=new T.Mesh(g,new T.MeshStandardMaterial({side:T.DoubleSide}));mesh.name='Mirror fixture';
   const data=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
   await onNativeImport('Mirror.glb','model/gltf-binary',btoa(Array.from(data,v=>String.fromCharCode(v)).join('')));
   window.mirrorTap=()=>{
    const v=qaMirrorView,m=v.selectedObject,position=(plane?new T.Vector3(0,.5,0):new T.Vector3(1,axes>=2?1:0,axes>=3?.65:0)).applyMatrix4(m.matrixWorld).project(v.camera);
    const r=v.canvas.getBoundingClientRect();return [r.left+(position.x+1)*r.width/2,r.top+(1-position.y)*r.height/2];
   };
   window.mirrorCheck=async()=>{
    const v=qaMirrorView,m=v.selectedObject,g=m.geometry,{buildAdaptiveMirror}=await import('/js/sculpt-mirror.mjs');
    const mesh={positions:g.attributes.position.array,indices:new Uint32Array(g.index.array)};
    if(axes>=2)buildAdaptiveMirror(mesh,{axis:'y'});
    if(axes>=3)buildAdaptiveMirror(mesh,{axis:'z'});
    return buildAdaptiveMirror(mesh).partner.length;
   };
  },{n:segments,axes,charts,plane});
  await page.tap('#run-button');await page.locator('.scene-item').filter({hasText:'Mirror'}).first().tap();
  await page.selectOption('#workspace','sculpt');await page.tap('#sculpt-mode-toggle');
  await page.check('#sculpt-symmetry-x');
  if(axes>=2)await page.check('#sculpt-symmetry-y');
  if(axes>=3){await page.check('#sculpt-symmetry-z');await page.tap('[data-view=front]');}
  const dab=async()=>{
   await page.locator('#viewport-canvas').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
   const [x,y]=await page.evaluate(()=>mirrorTap());
   await page.touchscreen.tap(x,y);
  };
  const read=()=>page.evaluate(()=>{
   const g=qaMirrorView.selectedObject.geometry;
   return {p:Array.from(g.attributes.position.array),i:Array.from(g.index.array),uv:Array.from(g.attributes.uv?.array??[])};
  });
  assert.equal(await page.locator('#sculpt-adaptive-detail').count(),1,'Adaptive refine needs a detail control.');
  await page.selectOption('#sculpt-adaptive-detail','fine');
  if(plane){await page.tap('[data-view=front]');await page.locator('#sculpt-radius').evaluate(e=>{e.value='.65';e.dispatchEvent(new Event('input',{bubbles:true}));});}
  if(seams)await page.locator('#sculpt-radius').evaluate(e=>{e.value='.2';e.dispatchEvent(new Event('input',{bubbles:true}));});
  const radius=await page.locator('#sculpt-radius').inputValue();
  const rest=await read();await dab();const before=await read();
  assert.notDeepEqual(before.p,rest.p);
  assert.equal(await page.evaluate(()=>mirrorCheck()),plane?4:(1<<axes)*charts*segments*segments);
  assert.equal(await page.locator('#sculpt-adaptive').isEnabled(),true,'Supported mirror axes should allow grouped refine.');
  await page.evaluate(()=>{
   const button=document.querySelector('#sculpt-adaptive'), status=document.querySelector('#sculpt-adaptive-status');
   button.addEventListener('click',()=>{
    const started=performance.now(), gaps=[];let previous=started,id;
    const frame=()=>{const t=performance.now();gaps.push(t-previous);previous=t;id=requestAnimationFrame(frame);};
    id=requestAnimationFrame(frame);
    const observer=new MutationObserver(()=>{
     if(status.textContent.startsWith('Refining'))return;
     const t=performance.now();observer.disconnect();cancelAnimationFrame(id);gaps.push(t-previous);
     window.mirrorTiming={elapsedMs:t-started,maxFrameGapMs:Math.max(...gaps),frameCallbacks:gaps.length-1};
    });
    observer.observe(status,{childList:true,subtree:true,characterData:true});
   },{capture:true,once:true});
  });
  await page.tap('#sculpt-adaptive');
  const status=page.locator('#sculpt-adaptive-status').filter({hasText:/Applied|No safe|mirror|budget/i});
  await status.waitFor();assert.match(await status.textContent(),/Applied/);
  assert.equal(await page.locator('#sculpt-radius').inputValue(),radius);
  const edited=await read();
  assert.notEqual(edited.i.length,before.i.length);
  if(plane)assert.ok(edited.p.slice(before.p.length).every((v,i)=>i%3!==0||v===0),'Every new center seam vertex stays on the mirror plane.');
  if(seams&&segments===5){
   const end=segments*segments;
   for(let side=0;side<(1<<axes);side++)for(let row=0;row<segments;row++){
    const a=side*2*end+row*segments+segments-1,b=side*2*end+end+row*segments;
    for(const id of [a,b]){
     assert.deepEqual(edited.p.slice(id*3,id*3+3),before.p.slice(id*3,id*3+3));
     assert.deepEqual(edited.uv.slice(id*2,id*2+2),before.uv.slice(id*2,id*2+2));
    }
   }
  }
  assert.equal(await page.evaluate(()=>mirrorCheck()),edited.p.length/3);
  await page.tap('#undo-button');assert.deepEqual(await read(),before);
  await page.tap('#redo-button');assert.deepEqual(await read(),edited);
  await page.evaluate(()=>{window.NativeBridge={saveExport:(_n,_m,b)=>window.snapshot=b};});
  await page.evaluate(()=>{document.querySelector('#export-format').value='scultaproject';document.querySelector('#export-button').click();});
  for(let i=0;i<60&&!await page.evaluate(()=>!!window.snapshot);i++)await page.waitForTimeout(100);
  assert.ok(await page.evaluate(()=>window.snapshot));
  await page.evaluate(()=>onNativeImport('mirror.scultaproject','',snapshot));
  assert.deepEqual(await read(),edited);
  await page.tap('#sculpt-mode-toggle');await page.uncheck('#sculpt-symmetry-x');await page.check('#sculpt-symmetry-x');
  if(axes>=2)await page.check('#sculpt-symmetry-y');
  if(axes>=3)await page.check('#sculpt-symmetry-z');
  await dab();
  await page.evaluate(plane=>{const p=qaMirrorView.selectedObject.geometry.attributes.position,i=plane?2:0;p.setZ(i,p.getZ(i)+.07);p.needsUpdate=true;},plane);
  const broken=await read();await page.tap('#sculpt-adaptive');
  await page.locator('#sculpt-adaptive-status').filter({hasText:/missing mirrored vertex/i}).waitFor();
  assert.deepEqual(await read(),broken);

  assert.deepEqual(errors,[]);
  const time=await page.evaluate(()=>window.mirrorTiming);
  assert.ok(time?.elapsedMs>0);
  console.log(JSON.stringify({vertices:before.p.length/3,outputVertices:edited.p.length/3,...time}));
  console.log('PASS: live '+axes+'-axis mirror refine, exact undo/redo and reopen, and asymmetric source guard');
 }finally{await b.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
