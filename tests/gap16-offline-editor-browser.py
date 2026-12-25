"""Actual localhost editor queue persists across disconnect, reconnect and sends retained metadata."""
import json,os,shutil,subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
repo=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','scripts/gap16-dev-sync-host.mjs'],cwd=repo,env={**os.environ,'SCULTA_SYNC_PORT':'0'},stdout=subprocess.PIPE,text=True)
try:
 url,token=server.stdout.readline().removeprefix('LOCALHOST ONLY: ').strip().split('; administrator capability: ')
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
  page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(20000);errors=[]
  page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
  page.goto(url+'/index.html?devSync=1&workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
  page.select_option('#workspace','all');page.locator('#gap16-panel > summary').tap();page.locator('#gap16-dev-sync > summary').tap()
  page.fill('#gap16-dev-admin',token);page.tap('#gap16-dev-host');expect(page.locator('#gap16-dev-status')).to_contain_text('Localhost project hosted')
  page.tap('#gap16-dev-owner-resume');expect(page.locator('#gap16-dev-status')).to_contain_text('Private owner reconnect code')
  invite=page.input_value('#gap16-dev-invitation');assert json.loads(invite)['role']=='owner'
  page.locator('#gap16-rows input[type=checkbox]').first.tap();page.fill('#gap16-value','offline persisted edit');page.tap('#gap16-tags')
  page.tap('#gap16-dev-queue');expect(page.locator('#gap16-dev-status')).to_contain_text('1 offline metadata operation')
  page.tap('#gap16-dev-disconnect');expect(page.locator('#gap16-dev-status')).to_contain_text('Disconnected')
  page.fill('#gap16-dev-invitation',invite);page.tap('#gap16-dev-join');expect(page.locator('#gap16-dev-status')).to_contain_text('published verified bundle')
  page.tap('#gap16-dev-flush');expect(page.locator('#gap16-dev-status')).to_contain_text('1 accepted')
  remote=page.evaluate("""async invite=>{const {connectDevSync}=await import('/js/gap16-http-sync.mjs');return await connectDevSync(location.origin,JSON.parse(invite)).snapshot();}""",invite)
  assert remote['revision']==1 and any('offline persisted edit' in node['tags'] for node in remote['nodes'])
  page.tap('#gap16-dev-flush');expect(page.locator('#gap16-dev-status')).to_contain_text('No queued metadata')
  assert not errors,errors
  print('PASS: actual localhost editor metadata queued in IndexedDB, disconnect/reconnect, original revision sync and owner permission verified')
  b.close()
finally:server.terminate();server.wait(timeout=10)
