"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    result=page.evaluate("""async()=>{
      const T=await import('./vendor/three/build/three.module.js');
      const {generate,defaults}=await import('./js/landscape-core.mjs');
      const {points}=generate({...defaults,trees:500,spacing:.2,detail:96});
      const renderer=new T.WebGLRenderer(),camera=new T.PerspectiveCamera(50,1,.05,40);
      camera.position.set(0,3,3);camera.lookAt(0,0,0);
      const scene=new T.Scene(),geometry=new T.ConeGeometry(.18,1,6),material=new T.MeshBasicMaterial();
      const tiles=new Map();
      for(const p of points){
        const key=Math.floor(p.x/3)+10*Math.floor(p.z/3);
        if(!tiles.has(key)) tiles.set(key,[]);
        tiles.get(key).push(p);
      }
      const rows=[];
      for(const [instances,cull,size] of [[false,false,320],[true,false,320],[true,true,320],[true,true,240]]){
        renderer.setSize(size,size,false);
        for(const group of tiles.values()){
          if(instances){
            const m=new T.InstancedMesh(geometry,material,group.length);
            group.forEach(({x,y,z},i)=>m.setMatrixAt(i,new T.Matrix4().makeTranslation(x,y,z)));
            m.frustumCulled=cull;
            scene.add(m);
          }else for(const {x,y,z} of group){
            const m=new T.Mesh(geometry,material);
            m.position.set(x,y,z);m.frustumCulled=cull;scene.add(m);
          }
        }
        renderer.render(scene,camera);
        const start=performance.now();
        for(let i=0;i<12;i++){
          renderer.render(scene,camera);
          const gl=renderer.getContext();
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
        }
        const {calls,triangles}=renderer.info.render;
        rows.push({instances,cull,size,calls,triangles,ms:(performance.now()-start)/12,
          matrixBytes:scene.children.reduce((n,m)=>n+(m.instanceMatrix?.array.byteLength??m.matrix.elements.length*8),0)});
        scene.children.forEach(m=>m.dispose?.());scene.clear();
      }
      geometry.dispose();material.dispose();renderer.dispose();
      return rows;
    }""")
    print(result)
    assert result[0]['calls']==500 and result[1]['calls']<result[0]['calls']
    assert result[0]['triangles']==result[1]['triangles']>result[2]['triangles']>0
    assert not errors
