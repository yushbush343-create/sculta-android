"""Compare graph inputs, field samplers and tangent derivatives in the PNG worker."""
from pathlib import Path
import functools, http.server, shutil, threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page()
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    report=page.evaluate("""async()=>{
      const {renderJob,jobFor}=await import('./js/surface-stream.mjs');
      const {SurfaceRenderer}=await import('./js/surface-renderer.mjs');
      const {studio}=await import('./js/surface-presets.mjs');
      const {weathered}=await import('./js/surface-weather.mjs');
      const r=new SurfaceRenderer(),source=new ImageData(256,256),output=[];
      for(let k=0;k<65536;k++)source.data.set([k%256,k>>8,(k*13)%256,255],4*k);
      r.setFields(source.data,256);
      for(const [g,channel] of [[studio.photo(),'map'],[weathered(),'map'],[studio.concrete(),'normalMap']]){
        const size=512;
        const raster=await r.render(g,channel,size,{image:source});
        const job=jobFor(g,channel,size,source,source);
        const data=[];
        const stats=await renderJob(job,block=>data.push(block));
        const image=await createImageBitmap(new Blob(data,{type:'image/png'}),{colorSpaceConversion:'none'});
        const ctx=new OffscreenCanvas(size,size).getContext('2d');
        ctx.drawImage(image,0,0);
        const restored=ctx.getImageData(0,0,size,size).data;
        image.close();
        let diff=0;
        for(let i=0;i<raster.length;i++)diff=Math.max(diff,Math.abs(raster[i]-restored[i]));
        output.push({channel,tiles:stats.tiles,diff});
      }
      r.dispose();
      return output;
    }""")
    print(report)
    assert all(row['diff']==0 and row['tiles']==4 for row in report)
