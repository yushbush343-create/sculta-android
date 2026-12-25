"""Phone layout: bottom bar, pull-up sheet, Project page, contextual tools and touch sizes."""
import functools,http.server,os,pathlib,threading
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(ROOT)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH'),args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
    page.wait_for_selector('.scene-item',state='attached')
    height=lambda s:page.locator(s).bounding_box()['height']
    settle=lambda:page.wait_for_timeout(350)
    # The model stays on screen and the page itself never scrolls.
    assert height('#viewport')>300 and page.evaluate('document.documentElement.scrollHeight<=innerHeight&&document.documentElement.scrollWidth<=innerWidth')
    # Tools for a part wait for a selected part.
    assert page.is_visible('#select-first') and page.is_hidden('.modifier-panel')
    page.click('.scene-item')
    assert page.is_hidden('#select-first') and page.is_visible('.modifier-panel')
    # Each mode shows its own tools and only one mode is current.
    for mode,panel in [('sculpt','[aria-label="Sculpting tools"]'),('paint','.material-panel'),('animate','.animation-panel'),('render','#studio'),('model','.mesh-edit-panel')]:
        page.click(f'#mode-bar [data-mode={mode}]')
        assert page.is_visible(panel),mode
        assert page.locator('#mode-bar [aria-current]').count()==1
    # Tapping the current mode, the handle or dragging the handle resizes the sheet.
    page.click('#mode-bar [data-mode=model]');settle();peek=height('#viewport')
    page.click('#sheet-handle',position={'x':195,'y':20});settle();assert height('#viewport')<peek
    box=page.locator('#sheet-handle').bounding_box();x,y=box['x']+100,box['y']+20
    page.mouse.move(x,y);page.mouse.down();page.mouse.move(x,y-120,steps=4);page.mouse.up();settle()
    assert page.evaluate('document.body.dataset.sheet')=='full'
    # Project actions live behind the menu button; Find opens that page when it points there.
    assert page.is_hidden('#export-button')
    page.click('#project-toggle');settle();assert page.is_visible('#export-button') and page.is_hidden('.workspace')
    page.keyboard.press('Escape');assert page.is_hidden('#export-button')
    page.click('#commands');page.fill('#command-query','export format');page.locator('.gap17-command-row button',has_text='Export format').first.click()
    assert page.is_visible('#export-format');page.click('#project-toggle')
    # Script is one tap away from any mode.
    page.click('#mode-bar [data-mode=paint]');page.click('#gap17-script');assert page.is_visible('#code-editor')
    # Full view and back.
    page.locator('#focus-view').click();assert page.is_hidden('#mode-bar') and height('#viewport')>700
    page.click('#focus-view');assert page.is_visible('#mode-bar')
    small="""()=>{const bad=[];for(const e of document.querySelectorAll('button,select,summary,label,p,span,small,output')){
      const r=e.getBoundingClientRect();if(!r.width||e.matches('[class^=pg-],.nla-strip')||getComputedStyle(e).visibility==='hidden'||e.closest('.sr-only'))continue;
      const text=[...e.childNodes].some(n=>n.nodeType===3&&n.data.trim());
      if(text&&parseFloat(getComputedStyle(e).fontSize)<12)bad.push('text '+(e.id||e.className||e.textContent));
      if(e.matches('button,select,summary')&&r.height<47.5&&e.id!=='sheet-handle')bad.push('size '+Math.round(r.height)+' '+(e.id||e.className||e.textContent));
    }return bad}"""
    bad=set()
    for mode in ['model','sculpt','paint','animate','render']:
        page.click(f'#mode-bar [data-mode={mode}]') if page.evaluate('document.body.dataset.mode')!=mode else None
        bad|=set(page.evaluate(small))
    page.click('#project-toggle');bad|=set(page.evaluate(small))
    assert not bad,sorted(bad)
    # Landscape puts the tools beside the model.
    page.click('#project-toggle');page.set_viewport_size({'width':844,'height':390});settle()
    stage,sheet=page.locator('#viewport').bounding_box(),page.locator('#bench-sheet').bounding_box()
    assert sheet['x']>=stage['x']+stage['width']-1 and stage['height']>300,(stage,sheet)
    if os.environ.get('SHOT'):page.screenshot(path=os.environ['SHOT'])
    assert not errors,errors
    browser.close()
server.shutdown();print('PASS')
