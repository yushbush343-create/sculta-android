"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.locator('.scene-item').last.tap()
    page.tap('#sculpt-mode-toggle')
    page.fill('#project-name','First')
    page.tap('#level-add')
    page.wait_for_selector('#level-recover:enabled')
    page.fill('#project-name','Second')
    page.tap('#level-add')
    page.wait_for_function("() => document.querySelector('#level-save').textContent.startsWith('Saved locally')")
    page.tap('#level-recover')
    page.wait_for_selector('#level-dialog[open]')
    assert page.locator('#checkpoint-choice option').count() == 2
    page.tap('#level-cancel')
    for name in ['Third','Fourth']:
        page.fill('#project-name',name)
        page.tap('#checkpoint-save')
        page.wait_for_function("() => document.querySelector('#level-save').textContent.startsWith('Saved locally')")
    # Abort after pruning has been scheduled. Both the records and index must roll back.
    page.evaluate("""() => {
      const original = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value,key) {
        const result = original.call(this,value,key);
        if (this.name === 'checkpoints' && key === 'history') {
          IDBObjectStore.prototype.put = original;
          this.transaction.abort();
        }
        return result;
      };
    }""")
    page.fill('#project-name','Interrupted')
    page.tap('#checkpoint-save')
    page.wait_for_function("() => document.querySelector('#level-save').textContent.includes('failed')")
    page.evaluate("""async () => {
      const db = await new Promise(resolve => {
        const req = indexedDB.open('sculta-mobile-assets');
        req.onsuccess = () => resolve(req.result);
      });
      const tx = db.transaction('checkpoints','readwrite');
      const store = tx.objectStore('checkpoints');
      const list = store.get('history');
      list.onsuccess = () => store.put(new Uint8Array([1,2]), list.result[0].id);
      await new Promise(resolve => tx.oncomplete = resolve);
      db.close();
    }""")
    page.reload()
    page.wait_for_selector('#run-button:enabled')
    page.wait_for_selector('#level-recover:enabled')
    page.tap('#level-recover')
    page.wait_for_selector('#level-dialog[open]')
    names = page.locator('#checkpoint-choice option').all_text_contents()
    assert [n.split(' · ')[0] for n in names] == ['Fourth','Third','Second'], names
    page.tap('#level-confirm')
    page.wait_for_selector('#checkpoint-choice option:disabled',state='attached')
    assert page.locator('#level-dialog').is_visible()
    assert page.input_value('#project-name') != 'Third'
    page.tap('#level-confirm')
    page.wait_for_selector('#level-dialog',state='hidden')
    assert page.input_value('#project-name') == 'Third'
    # Replace the test database contents with the single-checkpoint format from 3509beb.
    page.evaluate("""async () => {
      const db = await new Promise(resolve => {
        const req = indexedDB.open('sculta-mobile-assets');
        req.onsuccess = () => resolve(req.result);
      });
      const tx = db.transaction('checkpoints','readwrite');
      const store = tx.objectStore('checkpoints');
      const list = store.get('history');
      list.onsuccess = () => {
        const old = store.get(list.result[1].id);
        old.onsuccess = () => {
          store.clear();
          store.put({time:Date.now(),project:{name:'Third'},packageBytes:old.result},'sculpt');
        };
      };
      await new Promise(resolve => tx.oncomplete = resolve);
      db.close();
    }""")
    page.reload()
    page.wait_for_selector('#run-button:enabled')
    page.wait_for_selector('#level-recover:enabled')
    page.fill('#project-name','Upgrade')
    page.tap('#checkpoint-save')
    page.wait_for_function("() => document.querySelector('#level-save').textContent.startsWith('Saved locally')")
    page.tap('#level-recover')
    page.wait_for_selector('#level-dialog[open]')
    page.select_option('#checkpoint-choice','1')
    page.tap('#level-confirm')
    page.wait_for_selector('#level-dialog',state='hidden')
    assert page.input_value('#project-name') == 'Third'
    assert not errors
    print('PASS rotation, cancellation, aborted write, reload, damaged copy and legacy recovery')
