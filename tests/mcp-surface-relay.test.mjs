import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import sessionEndpoint from '../mcp-relay/api/mcp.js';
import keyedEndpoint from '../mcp-relay/api/mcp/[key].js';
import {saveMcpSession,saveTunnel,claimDeviceJob,resolveDeviceJob} from '../mcp-relay/lib/store.js';

test('both in-memory MCP endpoints return PNG image content and avoid base64 text duplication',async()=>{
  // Never connect to external persistence or a live phone in this fixture.
  for(const k of ['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','VERCEL'])delete process.env[k];
  const key='sc_'+randomUUID(),token=randomUUID(),session=randomUUID();
  await saveTunnel(key,{mode:'poll',token,registrationToken:token});
  await saveMcpSession(session,key,token);
  for(const handler of [sessionEndpoint,keyedEndpoint]){
    for(const [name,mimeType,data] of [
      ['sculta_surface_preview','image/png','iVBORw0KGgo='],['sculta_render','image/png','iVBORw0KGgo='],
      ['sculta_ai_inspect_views','image/png','iVBORw0KGgo='],['sculta_ai_render_still','image/png','iVBORw0KGgo='],
      ['sculta_surface_roblox','application/zip','UEsDBA==']
    ]){
      const req=Readable.from([Buffer.from(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{}}}))]);
      Object.assign(req,{method:'POST',headers:{'mcp-session-id':session},query:{key}});
      const res={setHeader(){},status(code){assert.equal(code,200);return this;},end(body){this.result=JSON.parse(body).result;}};
      const pending=handler(req,res);
      await new Promise(resolve=>setImmediate(resolve));
      const job=await claimDeviceJob(key);
      assert.equal(job.name,name);
      const result={data,mimeType,encoding:'base64'};
      await resolveDeviceJob(key,job.id,{ok:true,result});
      await pending;
      const {content,structuredContent}=res.result;
      assert.ok(!content[0].text.includes(data));
      assert.equal(JSON.parse(content[0].text).mimeType,mimeType);
      assert.equal(structuredContent.data,mimeType==='image/png'?undefined:data);
      if(mimeType==='image/png')assert.deepEqual(content[1],{type:'image',mimeType,data});
      else assert.equal(content.length,1);
    }
  }
});

test('both relay endpoints preserve a structured editor error code',async()=>{
  for(const k of ['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','VERCEL'])delete process.env[k];
  const key='sc_'+randomUUID(),token=randomUUID(),session=randomUUID();
  await saveTunnel(key,{mode:'poll',token,registrationToken:token});
  await saveMcpSession(session,key,token);
  for(const handler of [sessionEndpoint,keyedEndpoint]){
    const req=Readable.from([Buffer.from(JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'sculta_ai_batch_apply',arguments:{steps:'[]',token:'a'.repeat(64)}}}))]);
    Object.assign(req,{method:'POST',headers:{'mcp-session-id':session},query:{key}});
    const res={setHeader(){},status(code){assert.equal(code,200);return this;},end(body){this.result=JSON.parse(body).result;}};
    const pending=handler(req,res);
    await new Promise(resolve=>setImmediate(resolve));
    const job=await claimDeviceJob(key);
    assert.equal(job.name,'sculta_ai_batch_apply');
    await resolveDeviceJob(key,job.id,{ok:false,error:'Batch changed',code:'AI_STALE'});
    await pending;
    assert.equal(res.result.isError,true);
    assert.equal(res.result.structuredContent.code,'AI_STALE');
  }
});
