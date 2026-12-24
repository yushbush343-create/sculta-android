import test from 'node:test';
import assert from 'node:assert/strict';
import * as gestures from '../app/src/main/assets/js/gap17-workspace.mjs';
import * as routed from '../app/src/main/assets/js/gap17-edit-contacts.mjs';

test('component/cage camera profiles inherit safe defaults and reject unsupported tap edits',()=>{
 const defaults=gestures.defaultWorkspacePrefs();
 assert.deepEqual(gestures.resolvePickGesture(defaults,'vertex'),{one:'orbit',two:'zoom-pan',speed:1,tap:'select'});
 let p=gestures.assignPickGesture(defaults,'vertex',{one:'pan',two:'zoom-orbit',speed:.5,tap:'none'});
 assert.deepEqual(gestures.resolvePickGesture(p,'vertex'),{one:'pan',two:'zoom-orbit',speed:.5,tap:'none'});
 assert.equal(gestures.resolvePickGesture(p,'edge').tap,'select');
 assert.throws(()=>gestures.assignPickGesture(p,'vertex',{one:'pan',two:'zoom-orbit',speed:.5,tap:'delete'}),/Unsupported/);
 assert.throws(()=>gestures.assignPickGesture(p,'__proto__',{one:'pan',two:'zoom-orbit',speed:.5,tap:'none'}),/Unknown/);
 assert.deepEqual(gestures.resolvePickGesture(gestures.assignPickGesture(p,'vertex',null),'vertex'),gestures.resolvePickGesture(defaults,'vertex'));
});

test('paint and weight tools independently configure finger camera gestures without overriding pen or map edits',()=>{
 const defaults=gestures.defaultWorkspacePrefs();
 assert.deepEqual(gestures.resolveEditGesture(defaults,'texture-paint'),{one:'edit',two:'none',speed:1});
 const p=gestures.assignEditGesture(defaults,'texture-paint',{one:'pan',two:'zoom-only',speed:1.5});
 assert.deepEqual(gestures.resolveEditGesture(p,'texture-paint'),{one:'pan',two:'zoom-only',speed:1.5});
 assert.equal(gestures.resolveEditGesture(p,'weight-add').one,'edit');
 assert.throws(()=>gestures.assignEditGesture(p,'texture-paint',{one:'delete',two:'zoom-only',speed:1}),/Unsupported/);
 assert.deepEqual(gestures.resolveEditGesture(gestures.applyLayoutPreset(gestures.saveLayoutPreset(p,'Paint'),'Paint'),'texture-paint'),gestures.resolveEditGesture(p,'texture-paint'));
});

const event=(id,type,x=0,y=0)=>({pointerId:id,pointerType:type,button:0,clientX:x,clientY:y});
function fixture(profile={one:'edit',two:'zoom-pan',speed:1},canNavigate=true){
 const log=[];let capture=new Set();
 const contact=new routed.EditContactGesture({profile:()=>profile,canNavigate,
  capture:e=>{capture.add(e.pointerId);return true;},release:id=>capture.delete(id),
  start:e=>log.push(['start',e.pointerId]),edit:e=>log.push(['edit',e.pointerId]),
  finish:cancel=>log.push(['finish',cancel]),one:(dx,dy,p)=>log.push(['one',dx,dy,p.one]),
  two:(a,b,p)=>log.push(['two',a.distance,b.distance,p.two])});
 return {contact,log,capture};
}

test('second finger rolls back captured edit; trailing contacts never restart an edit',()=>{
 const {contact,log,capture}=fixture();
 contact.down(event(1,'touch',0,0));contact.move(event(1,'touch',1,1));
 contact.down(event(2,'touch',8,1));contact.move(event(2,'touch',12,1));
 contact.up(event(2,'touch'));contact.move(event(1,'touch',4,4));contact.up(event(1,'touch'));
 assert.deepEqual(log,[['start',1],['edit',1],['finish',true],['two',7,11,'zoom-pan']]);
 assert.equal(capture.size,0);
 contact.down(event(3,'touch'));contact.up(event(3,'touch'));
 assert.deepEqual(log.slice(-2),[['start',3],['finish',false]]);
});

test('finger navigation cannot edit, pen ignores palm and only fresh down edits after cancellation',()=>{
 const {contact,log}=fixture({one:'pan',two:'zoom-only',speed:.5});
 contact.down(event(1,'touch'));contact.move(event(1,'touch',8,4));contact.up(event(1,'touch'));
 contact.down(event(2,'pen'));contact.down(event(3,'touch'));contact.move(event(3,'touch',99,99));contact.up(event(3,'touch'));
 contact.move(event(2,'pen',2,2));contact.up(event(2,'pen'));
 assert.deepEqual(log,[['one',8,4,'pan'],['start',2],['edit',2],['finish',false]]);
 contact.down(event(4,'pen'));contact.cancelAll();contact.move(event(4,'pen',5,5));contact.up(event(4,'pen'));
 assert.deepEqual(log.slice(-2),[['start',4],['finish',true]]);
});

test('UV map remains editable even with a remapped viewport finger and ignores two-finger camera motion',()=>{
 const {contact,log}=fixture({one:'pan',two:'zoom-pan',speed:1},false);
 contact.down(event(1,'touch'));contact.move(event(1,'touch',4,4));
 contact.down(event(2,'touch',8,0));contact.move(event(2,'touch',12,0));contact.up(event(2,'touch'));contact.up(event(1,'touch'));
 assert.deepEqual(log,[['start',1],['edit',1],['finish',true]]);
});

test('pick contact rejects out-and-back drags, multi-touch, stale modes and disabled finger picks',()=>{
 const p=new routed.PickContactGesture();
 const e=(id,x=0,y=0,type='touch')=>event(id,type,x,y);
 p.down(e(1),'vertex');p.move(e(1,20,0));p.move(e(1,0,0));
 assert.equal(p.up(e(1),'vertex'),false);
 p.down(e(1),'vertex');p.down(e(2),'vertex');assert.equal(p.up(e(2),'vertex'),false);assert.equal(p.up(e(1),'vertex'),false);
 p.down(e(3),'vertex');assert.equal(p.up(e(3),'edge'),false);
 p.down(e(4),'vertex','none');assert.equal(p.up(e(4),'vertex'),false);
 p.down(e(5,0,0,'pen'),'vertex','none');assert.equal(p.up(e(5,1,1,'pen'),'vertex'),true);
 p.down(e(6),'vertex');p.cancel(e(6));assert.equal(p.up(e(6),'vertex'),false);
});

test('pen cancels palm-first edits, disabled pair navigation never moves a camera',()=>{
 const {contact,log,capture}=fixture({one:'edit',two:'none',speed:1});
 contact.down(event(1,'touch'));
 contact.down(event(2,'pen'));
 contact.move(event(1,'touch',3,4));
 contact.up(event(1,'touch'));contact.up(event(2,'pen'));
 assert.deepEqual(log,[['start',1],['finish',true],['start',2],['finish',false]]);
 assert.equal(capture.size,0);
 contact.down(event(3,'touch'));contact.down(event(4,'touch',12,0));
 contact.move(event(4,'touch',20,5));contact.up(event(4,'touch'));contact.up(event(3,'touch'));
 assert.deepEqual(log.slice(-2),[['start',3],['finish',true]]);
});
