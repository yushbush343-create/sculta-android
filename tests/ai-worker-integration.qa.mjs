// Actual Python worker over loopback -> JS client (not mocked transport).
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {webcrypto} from 'node:crypto';
import {createAiJobClient} from '../app/src/main/assets/js/ai-jobs.mjs';
const token='integration-token-'.repeat(3);
test('actual worker client reconstructs a registered foreground and reconnects to saved project jobs',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'sculta-ai-http-'));
 let child;
 try{
  child=spawn('python',['-u','-c',`
import sys, os, pathlib
sys.path.insert(0,'ai-worker')
from server import Worker, make_server
w=Worker(pathlib.Path(sys.argv[1]), os.environ['SCULTA_AI_TOKEN'])
s=make_server(w,'127.0.0.1',0)
print(s.server_port,flush=True)
try:s.serve_forever()
finally:s.server_close();w.close()
`,root],{env:{...process.env,SCULTA_AI_TOKEN:token},stdio:['ignore','pipe','pipe']});
  let stderr='';
  child.stderr.on('data',b=>stderr+=b);
  const port=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Worker startup timeout '+stderr)),20000);
   child.once('error',e=>{clearTimeout(timer);reject(e);});
   child.once('exit',code=>{clearTimeout(timer);reject(Error('Worker exited '+code+' '+stderr));});
   child.stdout.once('data',b=>{clearTimeout(timer);resolve(Number(b.toString().trim()));});
  });
  assert.ok(port>0);
  const client=()=>createAiJobClient({project:()=> 'integration',bridge:null,storage:null,crypto:webcrypto,interval:30,fetchImpl:(route,opts)=>fetch('http://127.0.0.1:'+port+route.replace('/ai-worker',''),opts)});
  const c=client();c.configure({url:'/ai-worker',token});
  const providers=await c.providers(),reconstruct=providers.find(p=>p.operations.includes('image-to-3d')&&p.available);
  assert.ok(reconstruct,'A real reconstruction provider must be installed for integration QA');
  // PPM fixture with known centered foreground mask; Pillow recognizes bytes independent of extension.
  const colors=[];
  for(let y=0;y<32;y++)for(let x=0;x<32;x++)colors.push(...(x>=8&&x<24&&y>=4&&y<28?[255,100,30]:[0,0,0]));
  const fixture=new Uint8Array([...new TextEncoder().encode('P6\n32 32\n255\n'),...colors]);
  const ref=await c.upload(fixture,{consent:true});
  const req={provider:reconstruct.id,operation:'image-to-3d',project:'integration',seed:7,idempotencyKey:'fixture',consent:true,files:{front:ref},input:{views:[{file:'front',direction:'front',background:[0,0,0],tolerance:0}],bounds:[2,2,1],resolution:16}};
  let s=await c.submit(req);s=await c.wait(s.id);assert.equal(s.state,'succeeded',JSON.stringify(s));
  assert.ok(s.manifest.metrics.silhouetteIoU.front>.98);
  const c2=client();c2.configure({url:'/ai-worker',token});
  assert.equal((await c2.list())[0].id,s.id);
  assert.equal((await c2.submit(req)).id,s.id);
  const mesh=JSON.parse(new TextDecoder().decode(await c2.download(s.id,'asset.mesh.json')));
  assert.ok(mesh.positions.length>100);assert.ok(mesh.indices.length>100);
  assert.equal(s.manifest.provenance.seed,7);
 }finally{
  if(child&&child.exitCode===null){child.kill();await new Promise(resolve=>child.once('exit',resolve));}
  await rm(root,{recursive:true,force:true});
 }
});
