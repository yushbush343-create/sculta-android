"""Relight organic swatches, test shader controls and compare against CPU math."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, threading
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
out=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))/'organic'
out.mkdir(parents=True,exist_ok=True)
handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(assets))
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page()
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    samples=page.evaluate("""async()=>{
      const {SurfaceRenderer}=await import('./js/surface-renderer.mjs');
      const {SampleLight}=await import('./js/surface-light.mjs');
      const {node,editGraph}=await import('./js/surface-graph.mjs');
      const {physicalStudio,finishFor}=await import('./js/surface-physical.mjs');
      const {jobFor}=await import('./js/surface-stream.mjs');
      const light=new SampleLight(400),r=new SurfaceRenderer(),c=document.createElement('canvas');
      const ctx=c.getContext('2d');c.width=c.height=512;
      const snap=c=>c.toDataURL().split(',')[1];
      const samples=[];
      for(const melanin of [0,.25,.6,1]){
        const color=node('skinColor','tone',0,0,{tone:'#ffffff',flush:0,melanin});
        const g={version:1,nodes:[color,node('surface','out',230,0,{}, {map:'tone'})]};
        const rgba=await r.render(g,'map',64);
        if(!rgba.every((v,i)=>v===rgba[i%4]))throw Error('inconsistent constant');
        samples.push([...rgba.slice(0,3)]);
      }
      window.sample=async(name,edits)=>{
        let g=physicalStudio[name]();
        for(const [id,param,value] of edits)g=editGraph(g,{id,param,value});
        const before=performance.now(),files={},maps={};
        for(const key of Object.keys(g.nodes.find(n=>n.type==='surface').links)){
          const img=new ImageData(await r.render(g,key,512),512);
          ctx.putImageData(img,0,0);maps[key]=img;files[key]=snap(c);
        }
        const ms=performance.now()-before;
        light.set(maps,finishFor(g));
        for(const a of [35,-65,123]){light.render(a);files['light'+a]=snap(light.canvas);}
        if(name==='skin'&&!edits.length){
          const T=await import('./vendor/three/build/three.module.js');
          const box=new T.Mesh(new T.BoxGeometry(1.4,1.8,.045));
          for(const level of [1,.25,0,1]){
            light.set(maps,{...finishFor(g),skinWrap:level});
            light.subject(box,25);
            light.render(-65);
            const data=snap(light.canvas);
            if(level===1&&files.wrap1&&files.wrap1!==data)throw Error('wrap failed to reset');
            files['wrap'+level]=data;
          }
          if(box.geometry.hasAttribute('surfaceDepth'))throw Error('mutated input mesh');
          box.material.dispose();box.geometry.dispose();
        }
        return {files,ms,job:jobFor(g,'map',512)};
      };
      window.finish=()=>{r.dispose();light.dispose()};
      return samples;
    }""")
    # Independent Beer-Lambert check for the three representative bands.
    depths=2.4*np.outer([0,.25,.6,1],[1,1.54,2.49])
    expected=255*(1.055*(.049+.951*np.exp(-depths))**(1/2.4)-.055)
    assert abs(samples-expected).max()<=1,(samples,expected)
    print('attenuation',samples,flush=True)
    tests=[('skin','skin',[]),('dark','skin',[['color','melanin',.79]]),
           ('pale','skin',[['color','flush',0],['color','diffusion',0]]),
           ('scar','skin',[['field','scar',.9]]),
           ('aged','skin',[['field','wrinkles',.94],['field','pores',.96]]),
           ('viper','viper',[]),('worn','viper',[['field','wear',1],['field','scale',8]])]
    for key,name,edits in tests:
        target=out/key
        target.mkdir(exist_ok=True)
        run=page.evaluate('args=>window.sample(...args)',[name,edits])
        for slot,data in run['files'].items():(target/(slot+'.png')).write_bytes(base64.b64decode(data))
        (target/'render.json').write_text(json.dumps(run['job'],indent=2))
        print(key,round(run['ms']),'ms',flush=True)
    page.evaluate('finish()')
    b.close()
server.shutdown()

def image(k,layer='map'):
    return np.asarray(Image.open(out/k/(layer+'.png')).convert('RGB'),float)
for k,_,_ in tests:
    for angle in [-65,123]:
        assert np.abs(image(k,'light35')-image(k,'light'+str(angle))).mean()>6
    normals=image(k,'normalMap')/127.5-1
    assert abs(np.linalg.norm(normals,axis=2)-1).max()<.008
wrap=[np.abs(image('skin',k)-image('skin','wrap0')).mean() for k in ['wrap1','wrap0.25']]
print('skin light response on thin box',wrap)
assert wrap[0]>2*wrap[1] and wrap[1]>.1
assert np.all(image('skin')>image('dark'))
assert np.abs(image('pale')-image('skin')).mean()>3
for k in ['pale','dark']:
    for layer in ['aoMap','roughnessMap','normalMap']:
        assert np.array_equal(image(k,layer),image('skin',layer))
for layer in ['map','normalMap','roughnessMap','aoMap']:
    changed=np.any(image('scar',layer)!=image('skin',layer),axis=2)
    assert not changed[:,:80].any() and not changed[:,432:].any()
    assert .005<changed.mean()<.05
    assert np.count_nonzero(image('viper',layer)!=image('worn',layer))>512*512*.15
assert image('aged','normalMap')[:,:,:2].std()>image('skin','normalMap')[:,:,:2].std()*1.25
print('PASS independent controls, localized scar, normal strength, scale density and three lights')
