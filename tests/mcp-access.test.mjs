import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccess} from '../app/src/main/assets/js/mcp-access.mjs';
import {SCULTA_TOOLS} from '../app/src/main/assets/js/mcp-tools.mjs';
import {SCULTA_TOOLS as relay,SCULTA_GUIDE as relayGuide} from '../mcp-relay/lib/tools.mjs';
const args={operation:'move',x:2,y:0,z:0};
function setup(){
 const state={mode:'read',approved:false,count:0,snapshots:0,target:'A'};
 const access=createAccess({
   mode:()=>state.mode, target:()=>state.target, review:async()=>state.approved,
   snapshot:async()=>++state.snapshots, restore:async s=>state.restored=s,
   run:async()=>++state.count, changed:()=>{}
 });
 return {state,...access};
}
test('relay schemas match all phone tools',()=>assert.deepEqual(relay,SCULTA_TOOLS));
test('blocked, read-only, preview, denial and approved rollback',async()=>{
 const {state,call}=setup();
 state.mode='off';
 await assert.rejects(call('sculta_get_script',{}),/disabled/);
 state.mode='read';
 await assert.rejects(call('sculta_transform',args),/read-only/);
 assert.equal((await call('sculta_transform',{...args,previewOnly:true})).previewOnly,true);
 state.mode='review';
 await assert.rejects(call('sculta_transform',args),/declined/);
 assert.equal(state.count+state.snapshots,0);
 state.approved=true;
 await call('sculta_transform',args);
 assert.equal(state.count,1);
 await call('sculta_rollback',{});
 assert.equal(state.restored,1);
 await assert.rejects(call('sculta_rollback',{}),/No rollback/);
});
test('invalid arguments and concurrent calls cannot edit',async()=>{
 const {state,call}=setup();
 state.mode='review';state.approved=true;
 for(const bad of [{}, {...args,x:NaN},{...args,x:'2'},{...args,approved:true},{...args,previewOnly:0}]){
   await assert.rejects(call('sculta_transform',bad));
 }
 const pending=call('sculta_transform',args);
 state.target='B';
 await assert.rejects(call('sculta_transform',args),/busy/);
 await assert.rejects(pending,/changed/);
 assert.equal(state.count,0);
});
test('transform sequence previews, denial, rollback on partial failure and successful undo',async()=>{
 let value=0,approve=false,fail=true;
 const access=createAccess({mode:()=>'review',target:()=>'mesh',review:async()=>approve,
 snapshot:async()=>value,restore:async v=>value=v,changed:()=>{},
 run:async(name,args)=>{assert.equal(name,'sculta_transform');value+=args.x;if(fail&&value>1) throw Error('blocked');}});
 const input={steps:JSON.stringify([{operation:'move',x:1,y:0,z:0},{operation:'move',x:2,y:0,z:0}])};
 await access.call('sculta_sequence',{...input,previewOnly:true});
 await assert.rejects(access.call('sculta_sequence',input),/declined/);
 approve=true;
 await assert.rejects(access.call('sculta_sequence',input),/blocked/);
 assert.equal(value,0);
 fail=false;
 await access.call('sculta_sequence',input);
 assert.equal(value,3);
 await access.call('sculta_rollback');
 assert.equal(value,0);
 await assert.rejects(access.call('sculta_sequence',{steps:'[{}]'}));
});
test('revoking access during a sequence cancels remaining transforms and restores the snapshot',async()=>{
 let calls=0,restored=false;
 const access=createAccess({mode:()=>'review',target:()=>'mesh',review:async()=>true,
 snapshot:async()=>1,restore:async()=>{restored=true;},changed:()=>{},
 run:async()=>{calls++;access.revoke();}});
 await assert.rejects(access.call('sculta_sequence',{steps:JSON.stringify([args,args])}),/cancelled/);
 assert.equal(calls,1);
 assert.equal(restored,true);
});

test('always allow edits without review and stops when access is lowered',async()=>{
 const {state,call,revoke}=setup();
 state.mode='always';
 await call('sculta_transform',args);
 assert.equal(state.count,1);
 await call('sculta_rollback',{});
 assert.equal(state.restored,1);
 const pending=call('sculta_transform',args);
 state.mode='read';revoke();
 await assert.rejects(pending,/changed/);
 assert.equal(state.count,1);
});

test('review and preview share a read-only transform diff and refuse changed starting state', async()=>{
 const {changePreview}=await import('../app/src/main/assets/js/mcp-access.mjs');
 const mesh={uuid:'object',name:'Cube',position:{toArray:()=>[1,2,3]},rotation:{toArray:()=>[0,0,0]},scale:{toArray:()=>[1,1,1]}};
 let called=0, preview;
 const api=createAccess({changed(){},mode:()=> 'review',target:()=> 'same',preview:(n,a)=>changePreview(mesh,n,a),
   review:async s=>{preview=s.impact;mesh.position.toArray=()=>[2,2,3];return true;},
   snapshot:async()=>called++,run:async()=>called++});
 const x=await api.call('sculta_transform',{...args,previewOnly:true});
 assert.deepEqual(x.impact.changes[0].after,[3,2,3]);
 await assert.rejects(api.call('sculta_transform',args),/changed/);
 assert.deepEqual(x.impact,preview);
 assert.equal(called,0);
});

test('phone and relay give the same guide, and it names real tools',async()=>{
  const {SCULTA_GUIDE}=await import('../app/src/main/assets/js/mcp-tools.mjs');
  assert.equal(relayGuide,SCULTA_GUIDE);
  for(const [name] of SCULTA_GUIDE.matchAll(/\bsculta_\w+/g)) assert.ok(relay.some(t=>t.name===name),name);
});
