// Full app accessibility-tree inspection at mobile viewport; not TalkBack.
// KIT=./gap8-browser-kit.mjs PLAYWRIGHT=... CHROMIUM=... ROOT=... node tests/gap8-accessibility-browser.mjs
import assert from 'node:assert/strict';
const {open} = await import(process.env.KIT ?? './gap8-browser-kit.mjs');
const {page,errors,close}=await open();
try {
  page.setDefaultTimeout(120000);
  await page.waitForFunction(() => document.querySelector('#engine-status')?.textContent.includes('ready'),null,{timeout:60000});
  await page.locator('#vfx > summary').tap();
  await page.getByLabel('Effect quality').selectOption('low');
  const root=page.locator('#vfx-root'), btn=n=>root.getByRole('button',{name:n,exact:true});
  await btn('Emitters').tap(); await btn('Add emitter').tap();
  const cdp=await page.context().newCDPSession(page);
  const inspect=async(label)=>{
    const {nodes}=await cdp.send('Accessibility.getFullAXTree');
    const names=nodes.filter(n=>!n.ignored && ['button','checkbox','combobox','spinbutton','slider','textbox','searchbox'].includes(n.role?.value));
    const {root:doc}=await cdp.send('DOM.getDocument');
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:doc.nodeId,selector:'#vfx'});
    const {node:section}=await cdp.send('DOM.describeNode',{nodeId});
    const sectionAX=nodes.find(n=>n.backendDOMNodeId===section.backendNodeId);
    assert.ok(sectionAX,label+': VFX section exists in accessibility tree');
    const byId=new Map(nodes.map(n=>[n.nodeId,n]));
    const scoped=names.filter(n=>{
      for(let p=n;p;p=byId.get(p.parentId)) if(p.nodeId===sectionAX.nodeId)return true;
      return false;
    });
    const missing=scoped.filter(n=>!String(n.name?.value??'').trim()).map(n=>n.role.value);
    console.log(label, 'visible interactive AX elements', scoped.length, 'missing names', missing);
    assert.deepEqual(missing,[],label+': accessible names');
  };
  for(const tab of ['Quick','Emitters','Nodes','Materials','Volumes','Colliders','Timeline','Effect']){
    await btn(tab).tap(); await inspect(tab);
  }
  await btn('Nodes').tap();
  await btn('Add node').tap(); await root.getByLabel('Find a node').fill('particle'); await btn('Particle').tap();
  await btn('Add node').tap(); await root.getByLabel('Find a node').fill('curve'); await btn('Curve').tap();
  const source=root.getByRole('button',{name:/Particle output age01/}), sink=root.getByRole('button',{name:/Curve input t,/});
  await source.focus(); await page.keyboard.press('Enter');
  assert.equal(await source.getAttribute('aria-pressed'),'true');
  await sink.focus(); await page.keyboard.press('Enter');
  assert.equal(await source.getAttribute('aria-pressed'),'false');
  const graph=await page.evaluate(async()=>(await import('./js/vfx-host.mjs')).vfxAsset().emitters[0].graph);
  assert.equal(graph.edges.length,1);
  await inspect('Nodes wired by keyboard');
  assert.deepEqual(errors.filter(e=>!e.includes("'frame-ancestors' is ignored")),[]);
  console.log('Desktop Chromium AX/keyboard check passed; physical TalkBack not tested.');
} finally { await close(); }
