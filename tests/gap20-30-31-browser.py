"""Gap 20 live 390 × 844 editor with touch input and SwiftShader."""
import base64, functools, http.server, json, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(120000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    result=page.evaluate("""async()=>{
      const {terrainNodes}=await import('./js/pg-terrain-nodes.mjs');
      const {streamTerrainTiles}=await import('./js/pg-terrain.mjs');
      const T=await import('./vendor/three/build/three.module.js');
      const start=performance.now();
      const {heightfield:f}=terrainNodes.terrainRegion.run({seed:17,params:{
        refinement:2,chunksX:5,chunksZ:2,chunkSize:32,spacing:1,hydraulicSteps:2,thermalSteps:2
      }});
      const scene=new T.Scene(), camera=new T.PerspectiveCamera(56,2,.1,300);
      const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true});
      renderer.setSize(512,256);
      const material=new T.MeshNormalMaterial();
      for await(const tile of streamTerrainTiles(f,{chunkSize:32,water:false,yieldEvery:8})){
        const p=tile.parts[0], g=new T.BufferGeometry();
        g.setAttribute('position',new T.BufferAttribute(p.positions,3));
        g.setAttribute('normal',new T.BufferAttribute(p.normals,3));
        g.setIndex(new T.BufferAttribute(p.indices,1));
        scene.add(new T.Mesh(g,material));
      }
      const frames=[];
      for(const x of [-8,0,8,-8]){
        camera.position.set(x,22,24);camera.lookAt(x,0,0);
        renderer.render(scene,camera);
        frames.push(renderer.domElement.toDataURL());
      }
      const ms=performance.now()-start;
      renderer.dispose();
      return {ms,tiles:scene.children.length,frames};
    }""")
    frames=result.pop('frames')
    assert result['tiles']==40 and frames[0]==frames[-1] and len(set(frames))==3
    if folder:
        folder.mkdir(exist_ok=True,parents=True)
        for i,frame in enumerate(frames[:3]):
            (folder/f'terrain-{i}.png').write_bytes(base64.b64decode(frame.split(',')[1]))
    print(result)
    page.locator('#preflight > summary').tap()
    page.locator('#quality > summary').tap()
    page.locator('#quality summary',has_text='Delivery and recovery').tap()
    page.locator('#q-save').tap()
    page.wait_for_function("()=>document.querySelector('#q-save').disabled===false")
    report=json.loads(page.locator('#q-output').inner_text())
    assert report['chunks']>=1,report
    print(report)
    page.locator("#q-restore").tap()
    page.wait_for_function("()=>document.querySelector('#q-output').innerText.includes('Checkpoint restored')")
    print("Recovered checkpoint")
    # A checkpoint from before chunks stays until two chunked revisions replace it.
    kept = page.evaluate("""async () => {
      const {chunkStore,saveChunks}=await import('./js/quality-chunks.mjs');
      const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('sculta-quality',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
      const run=f=>new Promise((resolve,reject)=>{const tx=db.transaction('revisions','readwrite'),r=f(tx.objectStore('revisions'));tx.oncomplete=()=>resolve(r.result);tx.onabort=()=>reject(tx.error)});
      try{
        await run(t=>t.put(new Map([['current','old']]),'Legacy'));
        const store=chunkStore(db,'Legacy'),kept=[];
        for(const n of [1,2]){await saveChunks(store,Uint8Array.of(n));kept.push(!!await run(t=>t.get('Legacy')))}
        return kept;
      }finally{db.close()}
    }""")
    assert kept==[True,False],kept
    # Exercise the package boundary with synthetic payloads, without rendering them.
    boundary = page.evaluate("""async () => {
      const {chunkStore,saveChunks,readChunks}=await import('./js/quality-chunks.mjs');
      const {FILE_LIMIT,createProject,packageSize,packProject,unpackProject}=await import('./js/project-core.mjs');
      const project=createProject({name:'Boundary',script:'box(1,1,1)'});
      const payload=new Uint8Array(FILE_LIMIT-packageSize(project,0));
      for(let i=0;i<payload.length;i+=1048576) payload[i]=i/1048576;
      payload.set([103,108,84,70]);
      const file=packProject(project,payload);
      for(const op of [()=>packProject(project,new Uint8Array(payload.length+1)),
                       ()=>unpackProject(new Uint8Array(FILE_LIMIT+1))]){
        try{op();throw Error('Oversize accepted')}catch(e){if(!e.message.includes('25 MiB'))throw e}
      }
      const db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('sculta-quality',1);
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
      });
      try{
        const store=chunkStore(db,'Boundary');
        const t=performance.now();
        const saved=await saveChunks(store,file,unpackProject);
        const read=await readChunks(store,unpackProject);
        return {...saved,length:read.length,ms:performance.now()-t};
      }finally{db.close()}
    }""")
    assert boundary['chunks']==25 and boundary['length']==26214400 and boundary['reused']==0,boundary
    print(boundary)
    # Simulate an Android bridge that accepts bytes but loses its first reply.
    page.evaluate("""()=>{
      let offset=0, parts=[];
      window.NativeBridge={
        startProject(id,size){
          if(!offset)window.transfer={id,size,starts:0};
          transfer.starts++;
          return offset;
        },
        addProject(id,start,b64){
          if(id!==transfer.id || start!==offset)return false;
          const data=atob(b64);
          parts.push(data);
          offset+=data.length;
          if(parts.length===1)throw Error('lost reply');
          return true;
        },
        finishProject(id,name,mime){
          if(id!==transfer.id || offset!==transfer.size)return false;
          transfer.name=name;
          transfer.bytes=Uint8Array.from(parts.join(''),c=>c.charCodeAt(0));
          return true;
        }
      };
    }""")
    page.select_option('#export-format','scultaproject')
    page.locator('#export-button').tap()
    page.wait_for_function('()=>window.transfer?.bytes')
    exported=page.evaluate("""async()=>{
      const {unpackProject}=await import('./js/project-core.mjs');
      const {mediaHash}=await import('./js/production-media-store.mjs');
      const {name,size,bytes,id,starts}=transfer;
      return {name,size,starts,valid:await mediaHash(bytes)===id,project:unpackProject(bytes).project.name};
    }""")
    assert exported['starts']==2 and exported['valid'] and exported['name'].endswith('.scultaproject')
    assert exported['project']==report['project']
    print(exported)
    restored=page.evaluate("""async()=>{
      const {bytes,id,size,name}=transfer;
      const field=document.querySelector('#project-name');
      field.value='Keep this scene';
      const released=[];
      let calls=0;
      NativeBridge.readProjectChunk=(token,offset)=>{
        if(++calls===2)throw Error('simulated lost reply');
        return btoa(String.fromCharCode(...bytes.subarray(offset,offset+262144)));
      };
      NativeBridge.releaseProject=token=>released.push(token);
      const open=(token,hash)=>window.onNativeImport(name,'application/octet-stream',{token,length:size,hash});
      await open('bad','0'.repeat(64));
      const afterBad=field.value;
      await open('retry',id);
      const afterRetry=field.value;
      field.value='Legacy';
      await window.onNativeImport(name,'application/octet-stream',btoa(String.fromCharCode(...bytes)));
      return {afterBad,afterRetry,legacy:field.value,calls,released};
    }""")
    print(restored)
    assert restored==dict(afterBad='Keep this scene',afterRetry=report['project'],legacy=report['project'],
                          calls=3,released=['bad','retry'])
    quota_page=browser.new_page()
    origin=page.evaluate('location.origin')
    cdp=quota_page.context.new_cdp_session(quota_page)
    cdp.send('Storage.overrideQuotaForOrigin',{'origin':origin,'quotaSize':1048576})
    quota_page.goto(origin+'/js/core.mjs')
    try:
        quota=quota_page.evaluate("""async(original)=>{
          const {chunkStore,saveChunks,readChunks}=await import('/js/quality-chunks.mjs');
          const {unpackProject}=await import('/js/project-core.mjs');
          const db=await new Promise((resolve,reject)=>{
            const req=indexedDB.open('sculta-quality',1);
            req.onupgradeneeded=()=>req.result.createObjectStore('revisions');
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
          });
          try{
            const store=chunkStore(db,'Untitled Project');
            await saveChunks(store,Uint8Array.from(original),unpackProject);
            const old=await readChunks(store,unpackProject);
            const before=JSON.stringify(await store.get('head'));
            const candidate=new Uint8Array(4*1024*1024);
            for(let i=0;i<candidate.length;i+=65536)
              crypto.getRandomValues(candidate.subarray(i,i+65536));
            let failure;
            try{await saveChunks(store,candidate)}catch(e){failure=e.name}
            const recovered=await readChunks(store,unpackProject);
            return {failure,intact:before===JSON.stringify(await store.get('head')) && old.length===recovered.length && old.every((v,i)=>v===recovered[i])};
          }finally{db.close()}
        }""",page.evaluate("Array.from(transfer.bytes)"))
        print(quota)
        assert quota==dict(failure='QuotaExceededError',intact=True)
    finally:
        cdp.send('Storage.overrideQuotaForOrigin',{'origin':origin})
    assert not errors,errors
    browser.close()
server.shutdown()
