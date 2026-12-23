"""Longest interface stall during a worst-case camera GLB export, on the page thread and in the worker.
Desktop Chromium only. python3 scripts/gap6-cinema-worker.py"""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


MEASURE = """async mode=>{
  const C=await import('./js/cinematic.mjs'),X=await import('./js/cinematic-export.mjs');
  const sequence={...C.empty(),duration:600,fps:60,
    cameras:[{id:'cam1',keys:Array.from({length:256},(_,i)=>({time:i*2,position:[Math.sin(i),1,5],target:[0,1,0],focal:35,focus:null,ease:'inout'}))}],
    shots:[{camera:'cam1',start:0}]};
  let last=performance.now(),stall=0,running=true;
  const tick=()=>{const now=performance.now();stall=Math.max(stall,now-last);last=now;if(running) setTimeout(tick);};
  tick();
  await new Promise(r=>setTimeout(r,100));
  stall=0;last=performance.now();
  const start=performance.now();
  const made=await X[mode](sequence,{aspect:1});
  const total=performance.now()-start;
  await new Promise(r=>setTimeout(r,50));
  running=false;
  return {mode,stallMs:Math.round(stall),totalMs:Math.round(total),bytes:made.bytes.length};
}"""

with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox'])
        page = browser.new_page()
        # A bare same-origin page, so only the export itself is timed.
        page.goto(f'http://127.0.0.1:{server.server_port}/js/cinematic.mjs')
        page.set_content('<p>') 
        for run in range(3):
            for mode in ('cameraGlb', 'cameraGlbInWorker'):
                print(page.evaluate(MEASURE.replace("'./js/", f"'http://127.0.0.1:{server.server_port}/js/"), mode))
        browser.close()
    server.shutdown()
