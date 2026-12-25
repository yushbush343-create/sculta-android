"""Run authoring on pinned CC0 Poly Haven props, through the actual mobile editor.

Set SCULTA_PROP_CACHE (host only) and SCULTA_SURFACE_OUT. To initialize the
cache use --download. Reference files are verified before any browser loads.
"""
from pathlib import Path
import argparse, base64, functools, hashlib, http.server, io, json, os
import shutil, struct, subprocess, threading, time, zipfile
import psutil
from playwright.sync_api import sync_playwright

assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
sources=json.loads(Path(__file__).with_name('surface-props-sources.json').read_text())
cache=Path(os.environ['SCULTA_PROP_CACHE'])
output=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))/'props'
parser=argparse.ArgumentParser()
parser.add_argument('--download',action='store_true')
parser.add_argument('models',nargs='*')
opts=parser.parse_args()

def source_glb(name):
    folder=cache/name
    for file,(url,digest) in sources[name].items():
        path=folder/file
        assert path.resolve().is_relative_to(folder.resolve()) and url.startswith('https://dl.polyhaven.org/file/ph-assets/')
        if opts.download and not path.exists():
            path.parent.mkdir(exist_ok=True,parents=True)
            subprocess.run(['curl','-fsSL','--max-time','90',url,'-o',str(path)],check=True)
        assert hashlib.sha256(path.read_bytes()).hexdigest()==digest,path
    # Package buffers and JPEGs without altering topology, materials or UVs.
    doc=json.loads((folder/(name+'.gltf')).read_text())
    buffer,=doc['buffers']
    def data(entry):
        file=entry.pop('uri')
        assert file in sources[name]
        return (folder/file).read_bytes()
    binary=bytearray(data(buffer))
    assert len(binary)==buffer['byteLength']
    for image in doc['images']:
        jpg=data(image)
        assert jpg[:2]==b'\xff\xd8'
        binary.extend(bytes(-len(binary)%4))
        image.update(bufferView=len(doc['bufferViews']),mimeType='image/jpeg')
        doc['bufferViews'].append(dict(buffer=0,byteOffset=len(binary),byteLength=len(jpg)))
        binary.extend(jpg)
    buffer['byteLength']=len(binary)
    binary.extend(bytes(-len(binary)%4))
    text=json.dumps(doc).encode()
    text+=b' '*(-len(text)%4)
    return struct.pack('<4sIII4s',b'glTF',2,28+len(binary)+len(text),len(text),b'JSON')+text+struct.pack('<I4s',len(binary),b'BIN\0')+binary

def snapshot():
    total=0
    for proc in psutil.Process().children(recursive=True):
        try:total+=proc.memory_full_info().uss
        except (psutil.NoSuchProcess,psutil.AccessDenied):pass
    return total

def exercise(b,name):
    glb=source_glb(name)
    out=output/name
    out.mkdir(parents=True,exist_ok=True)
    page=b.new_page(viewport={'width':390,'height':844},has_touch=True)
    page.set_default_timeout(60000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data),saveExport:(n,m,data)=>window.saved=data}')
    page.fill('#code-editor','')
    page.evaluate('([name,data])=>window.onNativeImport(name+".glb","model/gltf-binary",data)',[name,base64.b64encode(glb).decode()])
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.select_option('#mcp-access','review')
    def call(key,args=None,review=False):
        page.evaluate("([k,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+k,a,'qa')}",[key,args or {}])
        if review:
            page.wait_for_function("()=>window.result||document.querySelector('#mcp-review').open")
            if page.is_visible('#mcp-review'):page.tap('#mcp-approve')
        page.wait_for_function('()=>window.result!==null')
        reply=page.evaluate('window.result')
        assert reply['ok'],(key,reply.get('error'))
        return reply['result']
    def view(tag):
        page.select_option('#workspace','model')
        page.locator('#viewport-canvas').screenshot(path=out/(tag+'.png'))
    scene=call('scene')
    print(name,[x['name'] for x in scene['items']],flush=True)
    assert scene['total']=={'vintage_flashlight':2,'security_camera_01':2,'wooden_crate_01':3,'chinese_cabinet':5}[name]
    view('reference')
    result={'name':name,'parts':[],'initialUSS':snapshot()}
    samples=[]
    stop=threading.Event()
    def profile():
        while not stop.wait(.3):samples.append(snapshot())
    monitor=threading.Thread(target=profile,daemon=True)
    monitor.start()
    try:
        for i,obj in enumerate(scene['items']):
            preset={'wooden_crate_01':'steel' if 'latch' in obj['name'] else 'pixelWood',
                    'chinese_cabinet':'table','vintage_flashlight':'glass' if i else 'steel',
                    'security_camera_01':'glass' if i else 'corrosion'}[name]
            call('select',{'id':obj['id']},True)
            before=time.perf_counter()
            summary=call('surface_uv',{'mode':'existing','size':'256'},True)
            uv_ms=round(1000*(time.perf_counter()-before))
            before=time.perf_counter()
            graph=call('surface_apply',{'preset':preset,'seed':29+i},True)['graph']
            apply_ms=round(1000*(time.perf_counter()-before))
            (out/f'{i}-graph.json').write_text(json.dumps(graph,indent=2))
            part=dict(name=obj['name'],preset=preset,applyMs=apply_ms,uvMs=uv_ms,charts=summary['islands'])
            result['parts'].append(part)
            print(part,flush=True)
            if i+1<len(scene['items']):call('surface_uv',{'mode':'close'},True)
        if not page.eval_on_selector('#uv-studio','e=>e.open'):page.tap('#uv-studio summary')
        page.select_option('#uv-budget','256')
        before=time.perf_counter()
        page.tap('[data-uv=studio-parts]')
        page.wait_for_function("()=>window.saved||document.getElementById('uv-studio-status').textContent!=='Preparing maps…'")
        data=page.evaluate('window.saved')
        assert data,page.inner_text('#uv-studio-status')
        archive=base64.b64decode(data)
        result.update(zipBytes=len(archive),exportMs=round(1000*(time.perf_counter()-before)))
        (out/'Studio.zip').write_bytes(archive)
        with zipfile.ZipFile(io.BytesIO(archive)) as pack:
            assert pack.testzip() is None and len(pack.namelist())==3+4*scene['total']
        call('surface_uv',{'mode':'close'},True)
        view('painted')
        for fmt in ['glb','scultaproject']:
            # The phone export allows 25 MB. MCP replies stop at 4 MB.
            page.evaluate('window.saved=null')
            page.select_option('#export-format',fmt)
            page.tap('#export-button')
            page.wait_for_function('()=>window.saved')
            data=base64.b64decode(page.evaluate('window.saved'))
            (out/(name+'.'+fmt)).write_bytes(data)
            result[fmt+'Bytes']=len(data)
        assert not errors,errors
    finally:
        stop.set()
        monitor.join()
        result['peakUSS']=max(samples,default=None)
        result['samples']=len(samples)
        (out/'report.json').write_text(json.dumps(result,indent=2))
        page.close()
    print('PASS',name,flush=True)

handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(assets))
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    for name in opts.models or sources:exercise(b,name)
    b.close()
server.shutdown()
