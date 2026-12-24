import test from 'node:test';
import assert from 'node:assert/strict';
import * as policy from '../app/src/main/assets/js/gap19-network.mjs';
import {sealAddon,createAddonRegistry,addonCapabilities} from '../app/src/main/assets/js/gap19-sdk.mjs';
const url='https://docs.example.org/manual/index.html';
const manifest=(u=url)=>({schema:1,sdk:1,id:'example.docs',version:'1.0.0',name:'Docs',permissions:{'network.open':'Open a reviewed external documentation link'},dependencies:{},nodes:[],operators:[{id:'open',label:'Read documentation',steps:[{op:'network-open',url:u}]}]});
const scene=()=>({root:'root',project:'Scene',revision:0});
async function install(r,m=manifest()){const p=await r.prepare(await sealAddon(m));return r.install(p,{confirmDigest:p.sha256,grant:Object.keys(m.permissions)});}
test('strict static public HTTPS link only, excludes credentials, query, fragment, encoded paths, local endpoints and internal host',()=>{
 assert.deepEqual(policy.reviewExternalLink(url),{url,origin:'https://docs.example.org'});
 for(const bad of ['http://docs.example.org/a','https://user:pass@docs.example.org/a','https://docs.example.org/a?secret=x','https://docs.example.org/a#scene','https://docs.example.org/%2e%2e/a','https://docs.example.org/../a','https://localhost/a','https://127.0.0.1/a','https://[::1]/a','https://192.168.0.1/a','https://private.local/a','https://appassets.androidplatform.net/assets/index.html','https://docs.example.org:443/a','https://docs.example.org//a','https://docs.example.org\\evil','https://docs.example.org/a b','https://xn--e1afmkfd.xn--p1ai/a'])assert.throws(()=>policy.reviewExternalLink(bad));
});
test('link capability is distinct from arbitrary network, requires exact per-run typed origin and reviewed digest',async()=>{
 assert.equal(addonCapabilities().network,false);
 assert.equal(addonCapabilities().networkHandoff,true);
 const r=createAddonRegistry(),m=manifest();await install(r,m);
 let current=scene(),opened=[];
 const host={fileContext:()=>current,networkConfirmation:()=>'',networkOpen:u=>opened.push(u)};
 const p=r.preview(m.id,'open',current);assert.deepEqual(p.external,{url,origin:'https://docs.example.org'});assert.deepEqual(opened,[]);
 assert.throws(()=>r.commit(p,host),/origin|confirm/i);assert.deepEqual(opened,[]);
 const verified=r.preview(m.id,'open',current);
 r.commit(verified,{...host,networkConfirmation:()=>p.external.origin});assert.deepEqual(opened,[url]);
 await assert.rejects(sealAddon({...m,permissions:{'file.import':'wrong'}}),/permission/i);
});
test('stale context or revoked grant never reaches browser handoff; mixed actions forbidden',async()=>{
 const r=createAddonRegistry(),m=manifest();await install(r,m);let current=scene(),count=0;
 const host={fileContext:()=>current,networkConfirmation:()=>{r.revoke(m.id,'network.open');return 'https://docs.example.org';},networkOpen:()=>count++};
 const p=r.preview(m.id,'open',current);assert.throws(()=>r.commit(p,host),/stale|permission/i);assert.equal(count,0);
 const token=await sealAddon(m);r.grant(m.id,{confirmDigest:token.sha256,grant:['network.open']});
 const q=r.preview(m.id,'open',current);current={...current,revision:1};assert.throws(()=>r.commit(q,host),/context|project/i);assert.equal(count,0);
 await assert.rejects(sealAddon({...m,permissions:{...m.permissions,'scene.transform':'move'},operators:[{id:'run',label:'Mixed',steps:[m.operators[0].steps[0],{op:'move',values:[1,0,0]}]}]}),/single|mix/i);
});


test('newline terminator is never accepted by JavaScript anchor policy',()=>{
 assert.throws(()=>policy.reviewExternalLink('https://docs.example.org/a\n'));
});
