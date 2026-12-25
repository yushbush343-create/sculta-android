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
    print(page.evaluate("""async () => {
      const {node,graph,registry,shader}=await import('./js/surface-graph.mjs');
      const {SurfaceRenderer}=await import('./js/surface-renderer.mjs');
      const r=new SurfaceRenderer();
      const check=(cond,msg)=>{if(!cond)throw Error(msg);};
      const source=new ImageData(new Uint8ClampedArray([128,16,0,255,255,255,0,255,0,255,255,255,0,0,255,255]),2);
      const out=node('surface','out',0,0,{}, {map:'ramp',roughnessMap:'n',normalMap:'n'});
      const ramp=node('ramp','ramp',0,0,{low:'#000000',high:'#ffffff'},{factor:'n'});
      const n=node('value','n');
      const g=graph([out,ramp,n]);
      const render=(port='map',size=64,opts={})=>r.render(g,port,size,opts);
      const pixel=(d,i=0)=>Array.from(d.slice(i,i+4)).join();
      check(pixel(await render())==='188,188,188,255','mix in scene linear');
      check(pixel(await render('roughnessMap'))==='128,128,128,255','raw scalar');
      check(pixel(await render('normalMap'))==='128,128,255,255','flat normals');
      n.params.value=.1;
      check(Math.abs((await render('roughnessMap'))[0]-25.5)<1,'stale program');
      const img=node('image','img');
      g.nodes.push(img);out.links.map='img';
      let error='';
      try{await render();}catch(e){error=e.message;}
      check(/image/i.test(error),'missing reference');
      const p=await render('map',64,{image:source});
      check(pixel(p)==='128,16,0,255'&&pixel(p,p.length-4)==='0,0,255,255','sRGB sampling and origin '+pixel(p));
      g.nodes.pop();
      const weather=node('dust','mask');
      const target=node('surface','out',0,0,{}, {roughnessMap:'mask'});
      const fieldGraph=graph([target,weather]);
      let missing='';
      try{await r.render(fieldGraph,'roughnessMap',64);}catch(e){missing=e.message;}
      check(/mesh fields/.test(missing),'missing fields must fail');
      const fields=new Uint8ClampedArray(64*64*4);
      function sample(crease,light,up){
        for(let i=0;i<fields.length;i+=4)fields.set([crease,light,up,255],i);
        r.setFields(fields,64);
      }
      async function amount(type,curve,light,up){
        sample(curve,light,up);
        fieldGraph.nodes[1]=node(type,'mask');
        const d=await r.render(fieldGraph,'roughnessMap',64);
        return d.reduce((sum,v,i)=>i%4===0?sum+v:sum,0);
      }
      for(const [effect,strong,weak] of [
        ['dust',[0,255,255],[0,255,0]],['wear',[230,255,128],[0,255,128]],
        ['scratch',[230,255,128],[0,255,128]],['rust',[230,0,128],[0,255,255]],
        ['dirt',[0,0,128],[0,255,128]]
      ])check(await amount(effect,...strong)>await amount(effect,...weak)*2,effect+' geometry ignored');
      sample(128,128,128);
      for(const [type,spec] of Object.entries(registry)){
        if(type==='surface')continue;
        const added=node(type,'test');
        g.nodes[2]=node('noise','n');
        out.links.map='ramp';ramp.links.factor='n';
        if(spec.output==='uv')g.nodes[2].links.uv=added.id;
        else if(spec.output==='scalar')ramp.links.factor=added.id;
        else out.links.map=added.id;
        g.nodes.push(added);
        check((await render('map',64,{image:source})).length===16384,type);
        g.nodes.pop();
      }
      g.nodes[2]=node('noise','n');out.links.map='ramp';ramp.links.factor='n';
      const a=await render('roughnessMap',256);
      const repeat=await render('roughnessMap',256);
      check(a.every((v,i)=>v===repeat[i]),'non deterministic');
      const tile=r.tile(g,'roughnessMap',256,256,0,128,128);
      check(tile.every((v,i)=>v===a[Math.floor(i/512)*1024+i%512]),'horizontal period');
      const second=r.tile(g,'roughnessMap',256,128,384,128,128);
      check(second.every((v,i)=>v===a[(128+Math.floor(i/512))*1024+512+i%512]),'vertical period');
      g.nodes[2].params.seed++;
      const changed=await render('roughnessMap',256);
      check(a.filter((v,i)=>v!==changed[i]).length>140000,'seed ignored');
      g.nodes[2]=node('wave','n',0,0,{scale:1});
      const slope=await render('normalMap');
      check(slope[4*15]>128&&slope[4*48]<128,'inverted tangent X');
      g.nodes.push(node('transform','rotation',0,0,{degrees:-90}));
      g.nodes[2].links.uv='rotation';
      const turned=await render('normalMap');
      check(turned[64*4*15+1]<128&&turned[64*4*48+1]>128,'inverted tangent Y');
      g.nodes.pop();g.nodes[2]=node('noise','n');
      const ctrl=new AbortController();
      let count=0;
      error='';
      try{await render('map',512,{signal:ctrl.signal,progress:()=>{count++;ctrl.abort();}});}
      catch(e){error=e.name;}
      check(count===1 && error==='AbortError','render did not abort');
      const start=performance.now();
      const full=await render('map',512);
      const elapsed=performance.now()-start;
      check(full.length===1048576&&full.every((v,i)=>i%4!==3||v===255),'tile gaps');
      r.dispose();
      return {operations:Object.keys(registry).length,render512ms:elapsed};
    }"""))
    b.close()
server.shutdown()
