// Mobile-sized production Sculta editor: SFX edit/history, merge, native-bridge project and file package round trip.
// ROOT=<assets> KIT=./gap8-browser-kit.mjs PLAYWRIGHT=... CHROMIUM=... node tests/gap8-sfx-project-browser.mjs [screenshot]
import assert from 'node:assert/strict';
const {open} = await import(process.env.KIT ?? './gap8-browser-kit.mjs');
const {page,errors,close}=await open();
try {
 page.setDefaultTimeout(120000);
 await page.waitForFunction(()=>document.querySelector('#engine-status')?.textContent.includes('ready'));
 // Browser tests capture the Android bridge boundary, not the Android picker.
 await page.evaluate(()=>{window.qaFiles=[];window.qaPicker=0;window.NativeBridge={
   ...window.NativeBridge,saveExport(name,mime,encoded){qaFiles.push({name,mime,encoded});},chooseImport(){qaPicker++;}
 };});
 await page.locator('#vfx > summary').tap();
 await page.getByLabel('Effect quality').selectOption('low');
 const root=page.locator('#vfx-root'), btn=n=>root.getByRole('button',{name:n,exact:true});
 const shown=()=>root.locator('.vfxe-page:not([hidden])');
 const get=()=>page.evaluate(async()=>(await import('./js/vfx-host.mjs')).vfxAsset());
 const edit=async(n,v)=>{await shown().getByLabel(n,{exact:true}).fill(String(v));await page.keyboard.press('Tab');};
 const rows=()=>shown().locator('.vfxe-list li');
 await btn('Emitters').tap();await btn('Add emitter').tap();await edit('Most particles at once',40);
 await btn('Sounds').tap();await btn('Add sound cue').tap();
 await shown().getByLabel('Sound',{exact:true}).selectOption({label:'Rain'});await edit('Cue time (s)',.25);await edit('Gain',.55);await edit('Pitch',1.5);
 const initial=(await get()).sfx;
 assert.deepEqual(initial,[{id:'cue1',sound:'rain',time:.25,gain:.55,pitch:1.5,enabled:true}]);
 await btn('Copy cue1: rain at 0.25 s').tap();await edit('Cue time (s)',.4);
 await shown().getByLabel('cue2: rain at 0.4 s enabled').tap();
 assert.equal((await get()).sfx[1].enabled,false);
 await btn('Delete cue2: rain at 0.4 s').tap();assert.equal((await get()).sfx.length,1);
 await btn('Undo').tap();assert.equal((await get()).sfx[1].enabled,false);
 await btn('Redo').tap();assert.deepEqual((await get()).sfx,initial);
 assert.equal(await rows().count(),1);
 // Touch targets and names of visible interactive fields.
 const small=await page.evaluate(()=>[...document.querySelectorAll('#vfx-root .vfxe-page:not([hidden]) :is(button,select,input:not([type=checkbox]),label.vfxe-check)')].filter(el=>el.offsetWidth).map(el=>[el.getAttribute('aria-label')??el.textContent,el.offsetWidth,el.offsetHeight]).filter(([,w,h])=>w<44||h<44));
 assert.deepEqual(small,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 for(const label of ['Sound','Cue time (s)','Gain','Pitch','Enabled'])assert.ok(await shown().getByLabel(label,{exact:true}).isVisible());
 const savedCue=structuredClone((await get()).sfx[0]);
 // Add a preset, which must preserve current cues and append distinct timed cues.
 await btn('Emitters').tap();
 const select=shown().getByLabel('Preset',{exact:true});await select.selectOption({label:'Campfire'});
 await btn('Add to effect').tap();await page.waitForFunction(async()=> (await (await import('./js/vfx-host.mjs')).vfxAsset()).sfx.length>1);
 let merged=await get();assert.deepEqual(merged.sfx[0],savedCue);
 assert.equal(new Set(merged.sfx.map(c=>c.id)).size,merged.sfx.length);
 await btn('Undo').tap();assert.deepEqual((await get()).sfx,initial);
 await btn('Redo').tap();assert.deepEqual((await get()).sfx,merged.sfx);
 await btn('Sounds').tap();
 if(process.argv[2])await shown().screenshot({path:process.argv[2]});
 // Real effect-package save and browser file input import, including original cues.
 await page.locator('#vfx-save').tap();await page.waitForFunction(()=>qaFiles.some(f=>f.name.endsWith('.sculta-vfx')));
 const pkg=await page.evaluate(()=>qaFiles.findLast(f=>f.name.endsWith('.sculta-vfx')));
 await page.evaluate(async()=>{const h=await import('./js/vfx-host.mjs');await h.loadVfx(null);});
 await page.locator('#vfx-open').setInputFiles({name:pkg.name,mimeType:pkg.mime,buffer:Buffer.from(pkg.encoded,'base64')});
 await page.waitForFunction(async()=> (await import('./js/vfx-host.mjs')).vfxAsset()?.sfx?.length>1);
 assert.deepEqual(await get(),merged);
 // Actual editable project Export + app's real open callback restores the full saved asset.
 await page.locator('#project-name').fill('Gap8 SFX project QA');
 await page.locator('#export-format').selectOption('scultaproject');
 await page.locator('#export-button').tap();
 await page.waitForFunction(()=>qaFiles.some(f=>f.name.endsWith('.scultaproject')));
 const project=await page.evaluate(()=>qaFiles.findLast(f=>f.name.endsWith('.scultaproject')));
 await page.evaluate(async()=>{const h=await import('./js/vfx-host.mjs');await h.loadVfx(null);});
 await page.locator('#import-button').tap();assert.equal(await page.evaluate(()=>qaPicker),1);
 await page.evaluate(p=>window.onNativeImport(p.name,p.mime,p.encoded),project);
 await page.waitForFunction(async()=> (await import('./js/vfx-host.mjs')).vfxAsset()?.sfx?.length>1);
 assert.deepEqual(await get(),merged);
 assert.deepEqual(errors.filter(e=>!e.includes("'frame-ancestors' is ignored")),[]);
 assert.equal(await page.locator('#vfx-status').textContent(),'');
 console.log('SFX mobile editor touch, names/44px, merge, history, effect package and project round-trip passed.');
}finally{await close();}
