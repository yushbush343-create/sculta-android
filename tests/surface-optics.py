"""Check actual WebGL 2 programs and RGBA8 readback in the bundled editor."""
from pathlib import Path
import functools, http.server, shutil, threading
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=shutil.which('chromium'),
                          args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = b.new_page(viewport={'width':390,'height':844},has_touch=True)
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    import os, json, base64
    out=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
    out.mkdir(exist_ok=True,parents=True)
    page.evaluate("""async()=>{
      const {physicalStudio,finishFor}=await import('./js/surface-physical.mjs');
      const {SampleLight}=await import('./js/surface-light.mjs');
      const {SurfaceRenderer}=await import('./js/surface-renderer.mjs');
      const {shader}=await import('./js/surface-graph.mjs');
      const lit=new SampleLight(),r=new SurfaceRenderer();
      const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
      const ctx=canvas.getContext('2d');
      const png=c=>c.toDataURL().split(',')[1];
      window.generate=async key=>{
        const graph=physicalStudio[key](),values=finishFor(graph);
        const buffers={},files={};
        for(const channel of Object.keys(graph.nodes.find(n=>n.type==='surface').links)){
          const data=await r.render(graph,channel,256);
          const plan=shader(graph,channel);
          const repeat=r.draw(plan,256,256,256,256,256);
          if(!repeat.every((v,i)=>Math.abs(v-data[i])<=1))throw Error('Offset repeat changed '+key+' '+channel);
          const img=buffers[channel]=new ImageData(data,256);
          ctx.putImageData(img,0,0);files[channel]=png(canvas);
        }
        lit.set(buffers,values);
        lit.render(35);files.lit=png(lit.canvas);
        lit.render(-65);files.side=png(lit.canvas);
        if(key==='glass')values.transmission=0;
        else if(key==='hair'||key==='hairAcross')values.fiberAngle=values.fiberAngle===0?90:0;
        else if(key==='silk'||key==='satin')values.sheen=0;
        else values.clearcoat=0;
        lit.set(buffers,values);lit.render(35);files.control=png(lit.canvas);
        return {graph,files};
      };
      window.names=Object.keys(physicalStudio);
      window.finish=()=>{lit.dispose();r.dispose()};
    }""")
    from PIL import Image
    import numpy as np
    for name in page.evaluate('window.names'):
        item=page.evaluate('n=>generate(n)',name)
        folder=out/'physical'/name
        folder.mkdir(exist_ok=True,parents=True)
        (folder/'graph.json').write_text(json.dumps(item['graph']))
        for k,data in item['files'].items():(folder/(k+'.png')).write_bytes(base64.b64decode(data))
        def pixels(key):
            return np.asarray(Image.open(folder/(key+'.png')).convert('RGB'),dtype=float)
        lit=pixels('lit')
        delta=np.abs(lit-pixels('control'))
        assert np.abs(lit-pixels('side')).mean()>0.1
        print(name,'changed pixels',np.count_nonzero(delta.max(axis=2)>0),'max',delta.max(),flush=True)
        assert delta.max()>0
        if name=='viper':
            # Empty space between adjacent scales used to expose a flat
            # triangular patch with field height .1 (AO byte 175).
            assert not np.any(pixels('aoMap')[:,:,0]<=175)
        if name in ('skin','skinDeep'):
            slope=pixels('normalMap')[:,:,:2].std()
            assert 3<slope<10, (name,slope)
        if name in ('hair','hairAcross'):
            col=pixels('map').mean(axis=2)
            if name=='hairAcross':col=col.T
            hf=np.abs(np.fft.rfft(col-col.mean(axis=1)[:,None],axis=1))[:,32:]
            peak=np.max(hf.mean(axis=0))/hf.mean()
            dx,dy=[np.abs(np.diff(col,axis=i)).mean() for i in (1,0)]
            print('fiber frequency peak ratio',peak,'average slopes',dx,dy,flush=True)
            assert peak<4 and dx>dy*2.5
            # A few dominant low modes make the whole swatch look striped
            # even when the earlier fine comb diagnostic passes.
            power=np.abs(np.fft.rfft(col-col.mean(axis=1)[:,None],axis=1))**2
            broad=power[:,1:16].sum()/power.sum()
            print('broad band share',broad,'contrast',col.std(),flush=True)
            assert broad<.15 and col.std()>7
            # Tangent-space +U broadens the highlight across +V strands.
            assert next(n for n in item['graph']['nodes'] if n['type']=='surface')['params']['fiberAngle']==(0 if name=='hair' else 90)
    page.evaluate('finish()')
    print('PASS physical lighting controls, periodic maps and directional structure')
