"""Three isolated editor contexts: exact external project pins travel through HTTP bundle and local version restoration."""
import json, os, shutil, subprocess, time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
repo=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','scripts/gap16-dev-sync-host.mjs'],cwd=repo,env={**os.environ,'SCULTA_SYNC_PORT':'0'},stdout=subprocess.PIPE,text=True)
try:
 line=server.stdout.readline()
 url,token=line.removeprefix('LOCALHOST ONLY: ').strip().split('; administrator capability: ')
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
  source=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
  errors=[]
  def init(page):
   page.set_default_timeout(15000);page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
   page.bring_to_front();page.goto(url+'/index.html?devSync=1&workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
   page.tap('#reset-button');page.fill('#code-editor','block = box(2,2,2)');page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
   page.select_option('#workspace','model');page.locator('.scene-item').last.tap()
  init(source);print('Source ready',flush=True)
  source.bring_to_front()
  source.evaluate("window.saved=null;window.NativeBridge={saveExport:(n,m,d)=>window.saved=d}")
  source.tap('[data-view=front]');source.tap('[data-component-mode=face]')
  canvas=source.locator('#viewport-canvas');canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
  source.wait_for_timeout(300);rect=canvas.bounding_box();source.touchscreen.tap(rect['x']+rect['width']/2,rect['y']+rect['height']/2)
  source.fill('#transform-z','.3');source.tap('#apply-transform');source.tap('[data-component-mode=object]')
  source.select_option('#export-format','scultaproject');source.tap('#export-button');source.wait_for_function('()=>!!window.saved')
  source_bytes=source.evaluate('window.saved')
  source.close();print('Source saved',flush=True)
  a=browser.new_page(viewport={'width':390,'height':844},has_touch=True);init(a);print('Host ready',flush=True)
  a.bring_to_front();a.locator('#gap16-panel > summary').tap();a.locator('#gap16-external-project > summary').tap()
  a.evaluate("(data)=>window.onNativeExternalProjectImport('source.scultaproject',data)",source_bytes)
  expect(a.locator('#gap16-external-status')).to_contain_text('compatible source mesh')
  a.tap('#gap16-external-link');expect(a.locator('#gap16-external-status')).to_contain_text('External source linked')
  a.tap('#gap16-external-check');expect(a.locator('#gap16-external-status')).to_contain_text('available');print('Host linked',flush=True)
  a.locator('#gap16-dev-sync > summary').tap()
  a.locator('#gap16-rows input[type=checkbox]').first.tap();a.fill('#gap16-value','remote bundle tag');a.tap('#gap16-tags')
  a.fill('#gap16-dev-admin',token);a.tap('#gap16-dev-host');expect(a.locator('#gap16-dev-status')).to_contain_text('Localhost project hosted')
  # Force delayed grant response (network/CPU scheduling can produce the same delay).
  # Verify actual completion, not a guessed sleep after clicking.
  def delay_grant(route):
   if route.request.post_data_json.get('method')=='grant':
    response=route.fetch();time.sleep(.15);route.fulfill(response=response)
   else:route.continue_()
  a.route('**/gap16-sync',delay_grant)
  a.select_option('#gap16-dev-role','viewer');a.tap('#gap16-dev-invite')
  expect(a.locator('#gap16-dev-status')).to_contain_text('Invitation ready')
  invitation=a.input_value('#gap16-dev-invitation');assert json.loads(invitation)['role']=='viewer'
  a.tap('#gap16-dev-upload');expect(a.locator('#gap16-dev-status')).to_contain_text('1 published');print('Host uploaded',flush=True)
  b=browser.new_page(viewport={'width':390,'height':844},has_touch=True);init(b);print('Guest ready',flush=True)
  b.bring_to_front();b.locator('#gap16-panel > summary').tap();b.locator('#gap16-dev-sync > summary').tap();b.fill('#gap16-dev-invitation','{');b.tap('#gap16-dev-join');expect(b.locator('#gap16-dev-status')).to_contain_text('Invalid localhost invitation')
  b.fill('#gap16-dev-invitation',invitation);b.tap('#gap16-dev-join');expect(b.locator('#gap16-dev-status')).to_contain_text('1 published')
  b.tap('#gap16-dev-restore');expect(b.locator('#gap16-dev-status')).to_contain_text('Verified localhost project restored');print('Guest restored',flush=True)
  b.evaluate("()=>{const el=document.querySelector('#workspace');el.value='all';el.dispatchEvent(new Event('change'));}")
  if not b.locator('#gap16-panel').evaluate('(e)=>e.open'):b.locator('#gap16-panel > summary').tap()
  if not b.locator('#gap16-dev-sync').evaluate('(e)=>e.open'):b.locator('#gap16-dev-sync > summary').tap()
  b.fill('#gap16-search','remote bundle tag');expect(b.locator('#gap16-status')).to_contain_text('1 results')
  b.locator('.scene-item').last.tap()
  if not b.locator('#gap16-external-project').evaluate('(e)=>e.open'):b.locator('#gap16-external-project > summary').tap()
  b.tap('#gap16-external-check');expect(b.locator('#gap16-external-status')).to_contain_text('available')
  # New client has never loaded original external source; verified bundle populated its separate cache.
  b.fill('#gap16-description','Portable recovery version');b.tap('#gap16-version-save');expect(b.locator('#gap16-version-status')).to_contain_text('1 verified local versions');print('Version saved',flush=True)
  b.tap('#gap16-external-remove');expect(b.locator('#gap16-external-status')).to_contain_text('Cached source removed');b.tap('#gap16-external-check');expect(b.locator('#gap16-external-status')).to_contain_text('missing');print('Cache missing verified',flush=True)
  b.tap('#gap16-version-restore');expect(b.locator('#toast')).to_contain_text('Verified version restored');print('Version restored',flush=True)
  b.evaluate("()=>{const el=document.querySelector('#workspace');el.value='all';el.dispatchEvent(new Event('change'));}")
  if not b.locator('#gap16-panel').evaluate('(e)=>e.open'):b.locator('#gap16-panel > summary').tap()
  if not b.locator('#gap16-external-project').evaluate('(e)=>e.open'):b.locator('#gap16-external-project > summary').tap()
  if not b.locator('#gap16-dev-sync').evaluate('(e)=>e.open'):b.locator('#gap16-dev-sync > summary').tap()
  b.locator('.scene-item').last.tap();b.tap('#gap16-external-check');expect(b.locator('#gap16-external-status')).to_contain_text('available')
  b.tap('#gap16-external-reload');expect(b.locator('#gap16-external-status')).to_contain_text('compatible source mesh')
  b.tap('#gap16-dev-upload');expect(b.locator('#gap16-dev-status')).to_contain_text('Read-only')
  a.bring_to_front();a.tap('#gap16-dev-revoke');expect(a.locator('#gap16-dev-status')).to_contain_text('revoked')
  b.bring_to_front();b.tap('#gap16-dev-refresh');expect(b.locator('#gap16-dev-status')).to_contain_text('Permission denied')
  assert not errors,errors
  print('PASS: exact external pin transferred by authenticated bundle into independent client, missing cache recovered via local version restore, viewer denied mutation and revoked access')
  browser.close()
finally:
 server.terminate();server.wait(timeout=10)
