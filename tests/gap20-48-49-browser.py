"""Mobile editor: import/export notes before a file is written, and same-field sync conflicts that keep both revisions."""
import base64,json,os,shutil,subprocess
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
  page.add_init_script("window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b}}")
  page.goto(url+'/index.html?devSync=1&workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
  def choose(fmt):
   page.evaluate("f=>{const e=document.querySelector('#export-format');e.value=f;e.dispatchEvent(new Event('change'))}",fmt)
   assert page.evaluate("document.querySelector('#preflight').open");return page.locator('#export-report').text_content()
  for fmt,want in {'stl':'millimeters','obj':'Colors, textures','3mf':'colors, textures','step':'Millimeters','svg':'not a 3D model'}.items():
   assert want in choose(fmt),fmt
  assert not page.evaluate('window.lastExport')
  page.evaluate("document.querySelector('#export-button').click()");page.wait_for_function('()=>window.lastExport')
  obj=base64.b64encode(b'mtllib a.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n').decode()
  page.evaluate("b=>window.onNativeImport('tri.obj','model/obj',b)",obj)
  expect(page.locator('#toast')).to_contain_text('external MTL files and textures are not loaded');expect(page.locator('#toast')).to_contain_text('read as millimeters')
  # Same-field conflict
  page.select_option('#workspace','all');page.locator('#gap16-panel > summary').tap();page.locator('#gap16-dev-sync > summary').tap()
  status=page.locator('#gap16-dev-status')
  page.fill('#gap16-dev-admin',token);page.tap('#gap16-dev-host');expect(status).to_contain_text('Localhost project hosted')
  page.tap('#gap16-dev-owner-resume');expect(status).to_contain_text('Private owner reconnect code');invite=page.input_value('#gap16-dev-invitation')
  def remote(call):return page.evaluate("async([invite,call])=>{const {connectDevSync}=await import('/js/gap16-http-sync.mjs');const c=connectDevSync(location.origin,JSON.parse(invite)),s=await c.snapshot();if(call)await c.apply({id:'bob-'+s.revision,baseRevision:s.revision,updates:[{id:s.nodes[0].id,changes:call}]});return await c.snapshot();}",[invite,call])
  def edit(kind,value):
   page.fill('#gap16-value',value);page.tap('#gap16-'+kind)
  def queue(text):
   page.tap('#gap16-dev-queue');expect(status).to_contain_text('offline metadata operation');page.tap('#gap16-dev-flush');expect(status).to_contain_text(text)
  page.locator('#gap16-rows input[type=checkbox]').first.tap()
  remote({'collection':'Bob'})
  edit('tags','ann');queue('1 accepted')
  edit('collection','Ann');queue('Conflict')
  now=remote(None)['nodes'][0];assert now['collection']=='Bob' and now['tags']==['ann'],now
  page.tap('#gap16-dev-discard-meta');expect(status).to_contain_text('discarded')
  queue('Conflict')
  assert remote(None)['nodes'][0]['collection']=='Bob'
  page.tap('#gap16-dev-discard-meta');expect(status).to_contain_text('discarded')
  page.tap('#gap16-dev-pull-meta');expect(status).to_contain_text('Remote scene metadata pulled')
  assert any('Local edits before pull' in x for x in page.locator('#gap16-versions option').all_text_contents())
  edit('collection','Both agreed');queue('1 accepted');assert remote(None)['nodes'][0]['collection']=='Both agreed'
  # Reconnecting with an old scene says so
  page.tap('#gap16-dev-disconnect');remote({'collection':'Bob again'})
  page.fill('#gap16-dev-invitation',invite);page.tap('#gap16-dev-join');expect(status).to_contain_text('1 object(s) differ from the host')
  # A live edit blocks script-based formats before export
  assert 'Export blocked' in choose('stl')
  assert not errors,errors
  print('PASS: notes before writing, import losses shown, same-field conflict kept both revisions')
  b.close()
finally:server.terminate();server.wait(timeout=10)
