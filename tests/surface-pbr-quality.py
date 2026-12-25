"""Match Sculta and six CC0 material references in one WebGL renderer.

Set SCULTA_PBR_REFERENCE to a host-only cache. The optional --download flag
gets only the pinned comparison maps. Never put that directory in APK assets.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import numpy as np
from PIL import Image
import argparse, base64, functools, hashlib, http.server, io, json, os, shutil, subprocess, threading, zipfile

assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
root=Path(os.environ['SCULTA_PBR_REFERENCE'])
out=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
manifest=json.loads(Path(__file__).with_name('surface-pbr-sources.json').read_text())
parser=argparse.ArgumentParser()
parser.add_argument('--download',action='store_true')
parser.add_argument('--baseline',action='store_true')
args=parser.parse_args()
root.mkdir(parents=True,exist_ok=True)
out.mkdir(parents=True,exist_ok=True)
def reference(name):
    maps={}
    for key,(url,digest) in manifest[name].items():
        f=root/('Plastic006.zip' if key=='archive' else url.split('/')[-1])
        if args.download and not f.exists():
            subprocess.run(['curl','-fsSL','--max-time','60',url,'-o',str(f)],check=True)
        data=f.read_bytes()
        assert hashlib.sha256(data).hexdigest()==digest,(name,key)
        if key=='archive':
            archive=zipfile.ZipFile(io.BytesIO(data))
            for key,part in [('Diffuse','Color'),('nor_gl','NormalGL'),('Rough','Roughness')]:
                maps[key]=archive.read('Plastic006_1K-JPG_'+part+'.jpg')
        else:maps[key]=data
    return {k:'data:image/jpeg;base64,'+base64.b64encode(v).decode() for k,v in maps.items()}

families=[('rosewood','table','wood_table_001'),('corrosion','tread','metal_plate'),('concrete','cast','concrete'),
          ('slate','honey','marble_01'),('casing','absBlack','Plastic006'),('leather','saddle','brown_leather')]
def metrics(images):
    data={k:np.asarray(Image.open(io.BytesIO(base64.b64decode(v))).convert('RGB')).astype(float) for k,v in images.items()}
    rgb=data['map']
    r=data['roughnessMap'][:,:,1]
    n=data['normalMap']/127.5-1
    assert abs(np.linalg.norm(n,axis=2)-1).max()<.009
    for key in ['roughnessMap','metalnessMap','aoMap']:
        x=data[key]
        assert np.all(x[:,:,0]==x[:,:,1]) and np.all(x[:,:,0]==x[:,:,2])
    return np.round([*rgb.mean((0,1)),rgb.mean(2).std(),r.mean(),r.std(),
                    *data['normalMap'][:,:,:2].std((0,1)),data['metalnessMap'].mean(),data['aoMap'].mean()],2).tolist()

handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
report={}
with sync_playwright() as playwright:
    browser=playwright.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=browser.new_page()
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.evaluate("""async()=>{
      const {SampleLight}=await import('./js/surface-light.mjs');
      const {SurfaceRenderer}=await import('./js/surface-renderer.mjs');
      const {surfacePlan}=await import('./js/mcp-surface.mjs');
      const {mapBytes}=await import('./js/surface-roblox.mjs');
      const {finishFor}=await import('./js/surface-physical.mjs');
      const n=512,scene=new SampleLight(288),renderer=new SurfaceRenderer();
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
      canvas.width=canvas.height=n;
      const sheet=document.createElement('canvas'),c=sheet.getContext('2d');
      sheet.width=1152;sheet.height=648;
      const png=canvas=>canvas.toDataURL().split(',')[1];
      window.compare=async(name,sources)=>{
        const images={},encoded={},row=sources?324:0;
        const names={map:'Diffuse',roughnessMap:'Rough',normalMap:'nor_gl',aoMap:'AO',metalnessMap:'Metal'};
        const slots={map:'ColorMap',roughnessMap:'RoughnessMap',normalMap:'NormalMap',aoMap:'RoughnessMap',metalnessMap:'MetalnessMap'};
        const graph=sources?null:surfacePlan({preset:name});
        const start=performance.now();
        for(const [key,prop] of Object.entries(names)){
          if(sources){
            const image=new Image();
            let data=null;
            if(sources[prop]){
              image.src=sources[prop];await image.decode();
              if(image.width!==1024||image.height!==1024)throw Error(prop+' is not 1k');
              canvas.width=canvas.height=1024;ctx.drawImage(image,0,0);
              data=ctx.getImageData(0,0,1024,1024).data;
            }
            const {pixels,components}=mapBytes(slots[key],data,1024,n,{color:{r:1,g:1,b:1},opacity:1,roughness:1,metalness:data?1:0});
            const rgba=new ImageData(n,n);
            for(let i=0;i<n*n;i++){
              const j=components*i;
              rgba.data[4*i]=pixels[j];rgba.data[4*i+1]=pixels[j+(components===1?0:1)];
              rgba.data[4*i+2]=pixels[j+(components===1?0:2)];rgba.data[4*i+3]=255;
            }
            images[key]=rgba;
          }else images[key]=new ImageData(await renderer.render(graph,key,n),n);
        }
        const ms=performance.now()-start;
        canvas.width=canvas.height=n;
        c.fillStyle='#11171a';c.fillRect(0,row,sheet.width,324);
        c.font='16px system-ui';c.fillStyle='#dce5e2';
        c.fillText((sources?'CC0 reference   /   ':'Sculta   /   ')+name,14,row+23);
        for(const [key,image] of Object.entries(images)){
          ctx.putImageData(image,0,0);encoded[key]=png(canvas);
          if(key==='map'||key==='normalMap')c.drawImage(canvas,112,112,288,288,key==='map'?0:288,row+36,288,288);
        }
        scene.set(images,graph?finishFor(graph):undefined);
        let before;
        for(const [i,angle] of [35,-65].entries()){
          scene.render(angle);c.drawImage(scene.canvas,576+288*i,row+36);
          const frame=png(scene.canvas);
          if(before===frame)throw Error('No lighting response');
          before=frame;
        }
        return {ms,encoded,graph,sheet:sources?png(sheet):null};
      };
      window.done=()=>{renderer.dispose();scene.dispose();};
    }""")
    for prior,new,asset in families:
        name=prior if args.baseline else new
        result=page.evaluate('args=>window.compare(...args)',[name,None])
        ref=page.evaluate('args=>window.compare(...args)',[asset,reference(asset)])
        row={'ms':round(result['ms'],1),'generated':metrics(result['encoded']),'reference':metrics(ref['encoded'])}
        delta=abs(np.array(row['generated'])-row['reference'])
        row['mae']=round(float(delta.mean()),2)
        sheet=base64.b64decode(ref['sheet'])
        rgb=np.asarray(Image.open(io.BytesIO(sheet)).convert('RGB'),dtype=float)
        response=[round(float(abs(rgb[h:h+288,576:864]-rgb[h:h+288,864:]).mean()),2) for h in (36,360)]
        row['relight']=response
        if not args.baseline:
            # Tolerances on descriptive statistics, not spatial pixel matches.
            assert delta.mean()<5 and delta.max()<10, (name,delta)
            assert min(response)>8 and abs(response[0]-response[1])<5,(name,response)
        print(name,row,flush=True)
        report[name]=row
        folder=out/name
        folder.mkdir(exist_ok=True)
        (folder/'graph.json').write_text(json.dumps(result['graph'],indent=2))
        for key,data in result['encoded'].items():(folder/(key+'.png')).write_bytes(base64.b64decode(data))
        (out/(asset+'.png')).write_bytes(sheet)
    page.evaluate('window.done()')
    browser.close()
s.shutdown()
(out/'metrics.json').write_text(json.dumps(report,indent=2)+'\n')
