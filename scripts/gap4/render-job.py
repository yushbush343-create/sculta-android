"""Offline graph map exporter. Requires Python Playwright and a Chromium build with WebGL2."""
import argparse
import base64
import json
import os
from pathlib import Path
import shutil
import tempfile
import threading
from playwright.sync_api import sync_playwright

ASSETS=Path(__file__).resolve().parents[2]/'app/src/main/assets/js'
FILES={'surface-stream.mjs','surface-stream-worker.mjs','surface-renderer.mjs','surface-graph.mjs','surface-patterns.mjs','surface-organic.mjs','core.mjs'}
ORIGIN='https://sculta.invalid/'
SIZES=(64,128,256,512,1024,2048,4096,8192)

def serve(route):
    url=route.request.url
    if url==ORIGIN:
        return route.fulfill(body='<!doctype html><title>Sculta offline export</title>',content_type='text/html')
    if url.startswith(ORIGIN) and url[len(ORIGIN):] in FILES:
        return route.fulfill(path=ASSETS/url[len(ORIGIN):],content_type='text/javascript')
    route.abort()

def measure(call):
    """Sample private memory of this tool and the Chromium processes it launched."""
    import psutil
    process=psutil.Process()
    stop=threading.Event()
    values=[]
    def sample():
        total=0
        for proc in [process,*process.children(recursive=True)]:
            try:total+=proc.memory_full_info().uss
            except psutil.NoSuchProcess:pass
        values.append(total)
    def monitor():
        while not stop.wait(.2):sample()
    sample()
    thread=threading.Thread(target=monitor,daemon=True)
    thread.start()
    try:
        stats=call()
        sample()
    finally:
        stop.set()
        thread.join()
    return {**stats,'samples':len(values),'initialUSS':values[0],'maxUSS':max(values),'finalUSS':values[-1]}

def run(job,folder,sizes,profile):
    if job.stat().st_size>3*1024*1024:raise ValueError('Oversize job')
    request=json.loads(job.read_text(encoding='utf-8'))
    if not isinstance(request,dict) or request.get('size') not in SIZES:raise ValueError('Invalid job resolution')
    folder.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        try:
            context=browser.new_context(service_workers='block')
            context.route('**/*',serve)
            page=context.new_page()
            page.goto(ORIGIN)
            page.evaluate("""async job=>{
              const {renderJob,readJob}=await import('./surface-stream.mjs');
              const {bytesToBase64}=await import('./core.mjs');
              readJob(job);
              window.generate=async size=>{
                const start=performance.now();
                const stats=await renderJob({...job,size},bytes=>window.output(bytesToBase64(bytes)));
                return {...stats,ms:Math.round(performance.now()-start)};
              };
            }""",request)
            page.expose_function('output',lambda chunk: target.write(base64.b64decode(chunk,validate=True)))
            for size in sizes or [request['size']]:
                out=folder/(job.stem+'-'+str(size)+'.png')
                if out.exists():raise FileExistsError(out)
                with tempfile.NamedTemporaryFile(dir=folder) as target:
                    def generate():return page.evaluate('size=>generate(size)',size)
                    stats=measure(generate) if profile else generate()
                    target.flush()
                    # Publish complete files only. A competing writer wins safely.
                    os.link(target.name,out)
                    print(json.dumps({'size':size,'pngBytes':target.tell(),**stats}),flush=True)
        finally:
            browser.close()

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('job',type=Path)
    cli.add_argument('output',type=Path,help='Directory for the PNG files')
    cli.add_argument('--sizes',nargs='+',type=int,choices=SIZES,help='Override saved resolution')
    cli.add_argument('--profile',action='store_true',help='Sample process-tree private memory with psutil')
    args=cli.parse_args()
    run(args.job,args.output,args.sizes,args.profile)
