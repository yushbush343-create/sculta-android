"""Two actual isolated browser contexts: authenticated localhost bundle transfer and restore."""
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
  a=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
  b=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
  errors=[]
  for page in (a,b):
   page.set_default_timeout(60000);page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
   page.bring_to_front();page.goto(url+'/index.html?devSync=1&workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
   page.locator('#gap16-panel > summary').tap();expect(page.locator('#gap16-rows input[type=checkbox]').first).to_be_visible()
   page.locator('#gap16-dev-sync > summary').tap()
  a.bring_to_front();a.locator('#gap16-rows input[type=checkbox]').first.tap();a.fill('#gap16-value','remote bundle tag');a.tap('#gap16-tags')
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
  a.tap('#gap16-dev-upload');expect(a.locator('#gap16-dev-status')).to_contain_text('1 published')
  b.bring_to_front();b.fill('#gap16-dev-invitation','{');b.tap('#gap16-dev-join');expect(b.locator('#gap16-dev-status')).to_contain_text('Invalid localhost invitation')
  b.fill('#gap16-dev-invitation',invitation);b.tap('#gap16-dev-join');expect(b.locator('#gap16-dev-status')).to_contain_text('1 published')
  b.tap('#gap16-dev-restore');expect(b.locator('#gap16-dev-status')).to_contain_text('Verified localhost project restored')
  b.select_option('#workspace','all')
  if not b.locator('#gap16-panel').evaluate('(e)=>e.open'):b.locator('#gap16-panel > summary').tap()
  if not b.locator('#gap16-dev-sync').evaluate('(e)=>e.open'):b.locator('#gap16-dev-sync > summary').tap()
  b.fill('#gap16-search','remote bundle tag');expect(b.locator('#gap16-status')).to_contain_text('1 results')
  b.tap('#gap16-dev-upload');expect(b.locator('#gap16-dev-status')).to_contain_text('Read-only')
  a.bring_to_front();a.tap('#gap16-dev-revoke');expect(a.locator('#gap16-dev-status')).to_contain_text('revoked')
  b.bring_to_front();b.tap('#gap16-dev-refresh');expect(b.locator('#gap16-dev-status')).to_contain_text('Permission denied')
  assert not errors,errors
  print('PASS: isolated Chromium contexts, explicit owner invitation, authenticated HTTP browse/download, actual project restore/tag, viewer denied upload and revoked resource access')
  browser.close()
finally:
 server.terminate();server.wait(timeout=10)
