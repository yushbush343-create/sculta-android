"""Render the editor's lit sample under the same two studio lights.
Set SCULTA_WOOD_REFERENCE to a directory with CC0 1k wood_table_001 maps
named wood-{diff,normal,rough,ao}.jpg to enable the optional comparison.
"""
from pathlib import Path
import base64, functools, http.server, os, shutil, threading
from playwright.sync_api import sync_playwright

out=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(assets))
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),
                        args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page()
    errors=[]
    page.on('console',lambda m: errors.append(m.text[:240]) if 'Shader Error' in m.text else None)
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.evaluate("""async ()=>{
      const {studio,titles}=await import('./js/surface-presets.mjs');
      const {SampleLight}=await import('./js/surface-light.mjs');
      const scene=new SampleLight(240), sheet=document.createElement('canvas');
      sheet.width=1000;sheet.height=275*Math.ceil(Object.keys(studio).length/4);
      const ctx=sheet.getContext('2d');
      ctx.fillStyle='#11171a';ctx.fillRect(0,0,1000,1100);
      ctx.font='14px system-ui';ctx.fillStyle='#c9d5d3';
      window.items=Object.keys(studio);
      window.sample=async (name,index,urls,compare)=>{
        const maps={};
        for(const [key,url] of Object.entries(urls)){
          const image=new Image();image.src=url;await image.decode();
          maps[key]=image;
        }
        scene.set(maps);
        scene.render(35);
        const x=250*(index%4),y=275*Math.floor(index/4);
        const one=scene.canvas.toDataURL();
        ctx.drawImage(scene.canvas,x+5,y+5);
        ctx.fillText(titles[name]??name,x+15,y+264);
        scene.render(-65);
        const two=scene.canvas.toDataURL();
        if(one===two)throw Error(name+' did not relight');
        return compare?[one,two]:null;
      };
      window.done=()=>{scene.dispose();return sheet.toDataURL().split(',')[1];};
    }""")
    def url(path):
        return 'data:image/'+('png' if path.suffix=='.png' else 'jpeg')+';base64,'+base64.b64encode(path.read_bytes()).decode()
    for i,name in enumerate(page.evaluate('window.items')):
        maps={f.stem:url(f) for f in (out/name).glob('*.png')}
        assert len(maps)==5
        pair=page.evaluate('args=>window.sample(...args)',[name,i,maps,name=='rosewood'])
        if pair:
            for j,data in enumerate(pair):
                (out/f'rosewood-{j}.png').write_bytes(base64.b64decode(data.split(',')[1]))
    if os.environ.get('SCULTA_WOOD_REFERENCE'):
        ref=Path(os.environ['SCULTA_WOOD_REFERENCE'])
        maps={key:url(ref/('wood-'+suffix+'.jpg')) for key,suffix in
              [('map','diff'),('aoMap','ao'),('normalMap','normal'),('roughnessMap','rough')]}
        pair=page.evaluate('args=>window.sample(...args)',['Poly Haven · wood_table_001',len(page.evaluate('window.items')),maps,True])
        for j,data in enumerate(pair):
            (out/f'reference-{j}.png').write_bytes(base64.b64decode(data.split(',')[1]))
    (out/'lit.png').write_bytes(base64.b64decode(page.evaluate('window.done()')))
    assert not errors,errors
    b.close()
server.shutdown()
