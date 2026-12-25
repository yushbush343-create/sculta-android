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
    page.evaluate("""async () => {
      const {studio,titles,variation}=await import('./js/surface-presets.mjs');
      const {SurfaceRenderer}=await import('./js/surface-renderer.mjs');
      const {channels}=await import('./js/surface-graph.mjs');
      const r=new SurfaceRenderer(),summary=[];
      const source=new ImageData(128,128);
      for(let i=0;i<128*128;i++){
        const x=i%128,y=i>>7;
        source.data.set([x*2,255-y*2,x^y,255],i*4);
      }
      const canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d');
      canvas.width=canvas.height=256;
      const board=document.createElement('canvas');
      board.width=4*268+12;board.height=Math.ceil(Object.keys(studio).length/4)*296+12;
      const c=board.getContext('2d');
      c.fillStyle='#101417';c.fillRect(0,0,board.width,board.height);
      c.font='15px system-ui';c.fillStyle='#effaf8';
      const equal=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
      const check=(cond,name)=>{if(!cond)throw Error(name);};
      window.makeSample=async (name,index)=>{
        const g=studio[name](),maps={},times={};
        for(const key of Object.keys(channels)){
          if(key==='emissiveMap')continue;
          const start=performance.now();
          const data=await r.render(g,key,256,{image:source});
          times[key]=Math.round((performance.now()-start)*100)/100;
          const repeated=r.tile(g,key,256,256,-256,256,256,source);
          check(equal(data,repeated),name+' '+key+' tile offset mismatch');
          check(data.every((x,i)=>i%4!==3||x===255),name+' missed pixels');
          ctx.putImageData(new ImageData(data,256),0,0);
          maps[key]=canvas.toDataURL().split(',')[1];
          if(key==='map'){
            c.drawImage(canvas,12+268*(index%4),12+296*Math.floor(index/4));
            c.fillText(titles[name],14+268*(index%4),288+296*Math.floor(index/4));
            const colors=new Set(new Uint32Array(data.buffer));
            check(colors.size>=3,name+' flat color');
            if(name!=='photo'){
              const v=await r.render(variation(g,151),key,256);
              check(!equal(data,v),name+' ignores seed');
              const scaled=structuredClone(g);
              scaled.nodes[0].params.scale++;
              check(!equal(data,await r.render(scaled,key,256)),name+' ignores scale');
            }
            if(['voxel','pixelWood','paper','darkTile'].includes(name)){
              check(colors.size<=5,name+' palette');
              const small=await r.render(g,key,128);
              for(let i=0;i<256*256;i++){
                const j=(i%256>>1)+(i>>9)*128;
                for(let k=0;k<3;k++)check(data[i*4+k]===small[j*4+k],name+' unstable pixels');
              }
            }
          }
          if(key==='normalMap'){
            for(let i=0;i<data.length;i+=4){
              const len=Math.hypot(data[i]/127.5-1,data[i+1]/127.5-1,data[i+2]/127.5-1);
              check(Math.abs(len-1)<.008&&data[i+2]>=128,name+' invalid normal');
            }
          }
        }
        return {g,maps,times};
      };
      window.entries=Object.keys(studio);
      window.finish=()=>{r.dispose();return board.toDataURL().split(',')[1];};
    }""")
    samples={}
    for i,name in enumerate(page.evaluate('window.entries')):
        record=page.evaluate('args=>window.makeSample(...args)',[name,i])
        target=out/name
        target.mkdir(exist_ok=True)
        (target/'graph.json').write_text(json.dumps(record['g'],indent=2))
        for key,data in record['maps'].items():
            (target/(key+'.png')).write_bytes(base64.b64decode(data))
        samples[name]=record['times']
        print(name,record['times'],flush=True)
    (out/'timings.json').write_text(json.dumps(samples,indent=2))
    (out/'maps.png').write_bytes(base64.b64decode(page.evaluate('window.finish()')))
    b.close()
server.shutdown()
