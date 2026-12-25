"""Real WebGL ETC decoder/readback, synthetic valid ETC1 color blocks fixture."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 result=page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js'),{compareETCPreview}=await import('/js/ai-texture-etc-preview.mjs');
 let levels=[];for(let n=128;n;n>>=1){const data=new Uint8Array(8*Math.ceil(n/4)**2);for(let i=4;i<data.length;i+=8){data[i]=255;data[i+1]=255;}levels.push({width:n,height:n,data});}
 const source=new Uint8Array(128*128*4);for(let i=3;i<source.length;i+=4)source[i]=255;
 // ETC1 individual mode: both subblocks share RGB4 base, table 0,
 // index 0 has +2 modifier. Tile distinct quadrants to expose orientation.
 const base=levels[0].data,colors=[[2,5,9],[11,4,2],[4,12,7],[13,9,3]];
 for(let y=0;y<32;y++)for(let x=0;x<32;x++){const c=colors[(x>=16?1:0)+(y>=16?2:0)],i=(y*32+x)*8;for(let k=0;k<3;k++)base[i+k]=c[k]*17;base.fill(0,i+3,i+8);}
 for(let y=0;y<128;y++)for(let x=0;x<128;x++){const c=colors[(x>=64?1:0)+(y>=64?2:0)],i=(y*128+x)*4;for(let k=0;k<3;k++)source[i+k]=c[k]*17+2;}
 const {pixels,...result}=await compareETCPreview(T,{size:128,maps:{map:source},etcPreview:levels});return {...result,sample:pixels?Array.from(pixels.slice(0,4)):null};}""")
 print(result,flush=True)
 assert result["available"],result
 assert result["acceptable"] and result["metrics"]["meanAbsolute"]<=2,result
 b.close()
server.shutdown()
