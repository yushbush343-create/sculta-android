// Actual app project export/reimport with a sprite-sheet and graph. Desktop Chromium only.
// ROOT=<assets> SHEET=<balls.png; drawn here if unset> PLAYWRIGHT=... CHROMIUM=... node tests/gap8-project-vfx-browser.mjs
import assert from 'node:assert/strict';
const {open} = await import(process.env.KIT ?? './gap8-browser-kit.mjs');
const {page,errors,close}=await open();
try {
 page.setDefaultTimeout(120000);
 await page.waitForFunction(() => document.querySelector('#engine-status')?.textContent.includes('ready'));
 await page.locator('#vfx > summary').tap();
 await page.getByLabel('Effect quality').selectOption('low');
 const root=page.locator('#vfx-root'), btn=n=>root.getByRole('button',{name:n,exact:true}), shown=root.locator('.vfxe-page:not([hidden])');
 await btn('Emitters').tap(); await btn('Add emitter').tap(); await btn('Nodes').tap();
 await btn('Add node').tap(); await shown.getByLabel('Find a node').fill('particle'); await btn('Particle').tap();
 await btn('Add node').tap(); await shown.getByLabel('Find a node').fill('curve'); await btn('Curve').tap();
 const source=root.getByRole('button',{name:/Particle output age01/}), sink=root.getByRole('button',{name:/Curve input t,/});
 await source.focus(); await page.keyboard.press('Enter'); await sink.focus(); await page.keyboard.press('Enter');
 await btn('Materials').tap(); await btn('Add material').tap(); await btn('Use for Emitter 1').tap();
 await root.locator('summary',{hasText:'Import a sprite sheet'}).tap();
 await shown.getByLabel('Picture file (PNG, JPEG or WebP)').setInputFiles(process.env.SHEET ?? {name:'balls.png',mimeType:'image/png',buffer:Buffer.from(await page.evaluate(()=>{
  const c=Object.assign(document.createElement('canvas'),{width:128,height:64}),g=c.getContext('2d');g.fillStyle='#fc4';
  for(let i=0;i<8;i++){g.beginPath();g.arc(i%4*32+16,(i>>2)*32+16,4+i,0,7);g.fill();}
  return c.toDataURL('image/png').split(',')[1];
 }),'base64')});
 await shown.getByLabel('Sheet rows',{exact:true}).fill('2'); await page.keyboard.press('Tab');
 await btn('Import').tap();
 await root.locator('.vfxe-name',{hasText:'balls'}).waitFor();
 await btn('Use for Emitter 1').tap();
 const data=()=>page.evaluate(async()=>{const h=await import('./js/vfx-host.mjs');return {asset:h.vfxAsset(),sheets:h.vfxSheets()}});
 const before=await data(); assert.equal(before.sheets.length,1); assert.equal(before.asset.emitters[0].graph.edges.length,1);
 // The Android host injects a Java bridge, absent on desktop. Capture only
 // the bridge boundary; Export and onNativeImport use production UI code.
 await page.evaluate(()=>{window.qaProject=null;window.qaPicker=0;window.NativeBridge={
  ...window.NativeBridge,
  saveExport(name,mime,encoded){ window.qaProject={name,mime,encoded}; },
  chooseImport(){window.qaPicker++;}
 };});
 // Use the real Export command, not an independent project-core serialization.
 await page.locator('#project-name').fill('Gap8 VFX project QA');
 await page.locator('#export-format').selectOption('scultaproject');
 await page.locator('#export-button').tap();
 await page.waitForFunction(()=>window.qaProject!==null);
 const file=await page.evaluate(()=>window.qaProject);
 assert.match(file.name,/\.scultaproject$/); assert.ok(file.encoded.length>200);
 await page.evaluate(async()=>{const h=await import('./js/vfx-host.mjs'); await h.loadVfx(null)});
 assert.equal((await data()).asset,null);
 await page.locator('#import-button').tap();
 assert.equal(await page.evaluate(()=>window.qaPicker),1);
 await page.evaluate(({name,mime,encoded})=>window.onNativeImport(name,mime,encoded),file);
 await page.waitForFunction(async()=>{const h=await import('./js/vfx-host.mjs'); return h.vfxSheets().length===1},null,{timeout:120000});
 const after=await data(); assert.deepEqual(after,before);
 console.log('Production project Export and Import callback restored complete VFX graph and original sprite data/metadata.');
 assert.deepEqual(errors.filter(e=>!e.includes("'frame-ancestors' is ignored")),[]);
}finally{await close();}
