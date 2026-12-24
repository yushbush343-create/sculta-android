"""Real GLTFLoader bitmap ownership, shared aliases, preview, and page teardown."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(f'http://127.0.0.1:{server.server_port}/licenses/')
 result=page.evaluate('''async()=>{
 const T=await import('/vendor/three/build/three.module.js'),{ScultaViewport}=await import('/js/viewport.mjs');
 const check=(v,msg)=>{if(!v)throw Error(msg);};
 const node=document.createElement('div'),canvas=document.createElement('canvas');node.style.cssText='width:300px;height:300px';document.body.append(node);node.append(canvas);
 const view=new ScultaViewport({container:node,canvas});cancelAnimationFrame(view.frameId);
 const image=document.createElement('canvas');image.width=image.height=512;const ctx=image.getContext('2d');ctx.fillStyle='#c0a054';ctx.fillRect(0,0,512,512);
 const imported=new T.Group(),borrowed=new T.Texture(await createImageBitmap(image));borrowed.needsUpdate=true;borrowed.colorSpace=T.SRGBColorSpace;
 const first=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({map:borrowed}));first.name='A';imported.add(first);view.installFileScenePage(imported,null);
 const original=await view.exportEditedGlb({project:true});await view.setModel(original,{project:true});
 check(borrowed.image.width===512,'borrowed source closed');
 const mesh=view.modelRoot.getObjectByName('A'),source=mesh.material.map,bitmap=source.image;
 check(bitmap instanceof ImageBitmap&&bitmap.width===512,'GLTFLoader real imported bitmap');
 view.setSelection(null);
 await view.previewTextures.schedule(view.modelRoot,null,{maxDimension:128});
 view.previewTextures.render(view.modelRoot,null,()=>view.studio.render(),{evictSource:true});
 view.previewTextures.suspend('pause');view.previewTextures.resume('pause');
 check(bitmap.width===512,'preview GPU retirement closed authoritative bitmap');
 const before=await view.exportEditedGlb({project:true});
 const alias=source.clone(),clone=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({map:alias}));view.modelRoot.add(clone);
 view.textureLifetime.observe(view.modelRoot);mesh.material=new T.MeshStandardMaterial();
 view.textureLifetime.collect(view.modelRoot,[{kind:'addon',material:new T.MeshStandardMaterial({map:source})}]);
 check(bitmap.width===512,'history alias closed');
 const rebuilt=await view.exportEditedGlb({project:true});check(rebuilt.byteLength>0,'live alias could not export');
 const next=new T.Group();next.add(new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial()));
 view.installFileScenePage(next,{id:'fixture',index:0,version:1});
 check(bitmap.width===0&&bitmap.height===0,'page switch did not release imported bitmap');
 check(borrowed.image.width===512,'external bitmap lifetime changed');
 view.dispose();borrowed.image.close();
 return {importedSize:512,retiredSize:bitmap.width,sourceExport:before.byteLength,aliasExport:rebuilt.byteLength,borrowedProtected:true,previewProtected:true};
 }''')
 print(result);assert not errors,errors
 b.close()
server.shutdown()
