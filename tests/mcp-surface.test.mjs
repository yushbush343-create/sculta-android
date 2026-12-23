import test from 'node:test';
import assert from 'node:assert/strict';
import {surfacePlan,describeSurface} from '../app/src/main/assets/js/mcp-surface.mjs';
import {createAccess} from '../app/src/main/assets/js/mcp-access.mjs';
import {SCULTA_TOOLS} from '../app/src/main/assets/js/mcp-tools.mjs';
import {shader} from '../app/src/main/assets/js/surface-graph.mjs';

test('MCP creates, wires, edits and compiles a copy of a preset and preserves the source',()=>{
  const a=surfacePlan({preset:'walnut'}),saved=JSON.stringify(a);
  const ops=[{add:{type:'value',id:'dry',params:{value:.8}}},{id:'out',port:'roughnessMap',from:'dry'},
    {id:'field',param:'scale',value:9}];
  const changes=JSON.stringify(ops);
  const b=surfacePlan({changes},a);
  assert.deepEqual(shader(b,'roughnessMap').order,['dry']);
  assert.equal(b.nodes.find(x=>x.id==='field').params.scale,9);
  assert.deepEqual(surfacePlan({graph:saved,changes}),b);
  assert.equal(JSON.stringify(a),saved);
  assert.deepEqual(surfacePlan({preset:'corrosion',seed:42}),surfacePlan({preset:'corrosion',seed:42}));
  assert.notDeepEqual(surfacePlan({preset:'corrosion',seed:41}),surfacePlan({preset:'corrosion',seed:42}));
  assert.ok(shader(surfacePlan({preset:'weather'}),'map').fields);
  const detail=describeSurface();
  assert.ok(detail.presets.includes('glass'));
  assert.equal(detail.nodes.surface.ports.map,'color');
  assert.equal(detail.nodes.value.params.value.max,8);
});

test('MCP surface edits are bounded typed data, with useful errors before mutation',()=>{
  for(const [args,pattern] of [
    [{preset:'constructor'},/preset/],[{graph:'{}'},/graph|nodes/i],[{preset:'linen',graph:'{}'},/either/i],
    [{changes:'{}'},/array/],[{changes:'['},/JSON/],[{changes:JSON.stringify(Array(33).fill({}))},/32/],
    [{changes:'[{"add":{"type":"glsl","id":"x"}}]'},/Edit 1.*operation/],
    [{changes:'[{"id":"out","param":"ior","value":42}]'},/Edit 1.*ior/],
    [{changes:'[{"id":"out","port":"map","from":"field"}]',preset:'steel'},/Edit 1.*color/],
    [{changes:'[{"id":"out","port":"map","from":null,"remove":"field"}]'},/Edit 1/],
    [{changes:'[{"__proto__":true}]'},/Edit 1/]
  ])assert.throws(()=>surfacePlan(args),pattern);
});

test('MCP prevents surface edits in read mode and checks primitive bounds before review',async()=>{
  const calls=[];
  const api=createAccess({mode:()=>'read',target:()=>'mesh',changed(){},run:(n)=>calls.push(n)});
  for(const [name,args] of Object.entries({uv:{mode:'unwrap',size:'256'},apply:{preset:'steel'},
    layer:{action:'add'},bake:{mode:'normal',source:'self'}})){
    await assert.rejects(api.call('sculta_surface_'+name,args),/read-only/);
    assert.equal((await api.call('sculta_surface_'+name,{...args,previewOnly:true})).previewOnly,true);
  }
  for(const args of [{seed:65536},{graph:'x'.repeat(65537)},{url:'x'},{channel:'vertex'},{angle:-181}])
    await assert.rejects(api.call('sculta_surface_preview',args),/Invalid/);
  for(const name of ['inspect','preview','roblox'])await api.call('sculta_surface_'+name,{});
  assert.equal(calls.length,3);
  // surface_detail is Gap 3's skin baking; the other seven are the material tools.
  assert.deepEqual(SCULTA_TOOLS.filter(t=>t.name.startsWith('sculta_surface_')).map(t=>t.name.slice(15)).sort(),
    ['apply','bake','detail','inspect','layer','preview','roblox','uv']);
});

test('disconnect during rendering revokes the write before publishing maps',async()=>{
  let available=false;
  const access=createAccess({mode:()=>'review',target:()=>'mesh',changed:ok=>{available=ok;},
    review:()=>true,snapshot:()=>new Uint8Array(1),run:async(name,args,check)=>{
      await Promise.resolve();
      access.revoke();
      check();
      assert.fail('published after revoke');
    }});
  await assert.rejects(access.call('sculta_surface_apply',{preset:'linen'}),/changed/i);
  assert.ok(!available);
});

test('a revoked read cannot publish a completed material preview',async()=>{
  const access=createAccess({mode:()=>'read',changed(){},run:async()=>{
    access.revoke();
    return {data:'preview'};
  }});
  await assert.rejects(access.call('sculta_surface_preview',{}),/changed/);
});
