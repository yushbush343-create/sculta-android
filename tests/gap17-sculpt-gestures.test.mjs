import test from 'node:test';
import assert from 'node:assert/strict';
import * as gestures from '../app/src/main/assets/js/gap17-workspace.mjs';

test('sculpt gesture preferences migrate old layouts to original touch behavior',()=>{
 const p=gestures.normalizeWorkspacePrefs({version:1});
 assert.deepEqual(gestures.sculptGestureProfile(p,'draw','sculpt'),{one:'brush',two:'zoom-pan-twist',speed:1});
 assert.deepEqual(gestures.sculptGestureProfile(p,'draw','paint'),{one:'brush',two:'zoom-pan-twist',speed:1});
});

test('sculpt gesture overrides are tool-specific and mask modes have independent overrides',()=>{
 let p=gestures.defaultWorkspacePrefs();
 p=gestures.assignSculptGesture(p,'all',{one:'orbit',two:'zoom-pan',speed:.5});
 p=gestures.assignSculptGesture(p,'draw',{one:'brush',two:'zoom-only',speed:1.5});
 p=gestures.assignSculptGesture(p,'mask-paint',{one:'pan',two:'zoom-orbit',speed:1});
 assert.deepEqual(gestures.sculptGestureProfile(p,'draw','sculpt'),{one:'brush',two:'zoom-only',speed:1.5});
 assert.deepEqual(gestures.sculptGestureProfile(p,'smooth','sculpt'),{one:'orbit',two:'zoom-pan',speed:.5});
 assert.deepEqual(gestures.sculptGestureProfile(p,'draw','paint'),{one:'pan',two:'zoom-orbit',speed:1});
 assert.deepEqual(gestures.sculptGestureProfile(p,'draw','erase'),{one:'orbit',two:'zoom-pan',speed:.5});
 assert.throws(()=>gestures.assignSculptGesture(p,'draw',{one:'erase',two:'zoom-only',speed:1}),/Unsupported gesture/);
 assert.throws(()=>gestures.assignSculptGesture(p,'__proto__',{one:'brush',two:'zoom-only',speed:1}),/Unknown/);
 const reset=gestures.assignSculptGesture(p,'draw',null);
 assert.deepEqual(gestures.sculptGestureProfile(reset,'draw','sculpt'),gestures.sculptGestureProfile(p,'smooth','sculpt'));
});

test('invalid persisted tool mappings are sanitized and cannot replace pen editing',()=>{
 const p=gestures.normalizeWorkspacePrefs({version:1,sculptNavigation:{one:'paint',two:'invalid',speed:8},sculptToolNavigation:{'draw':{one:'pan',two:'zoom-orbit',speed:.5},'not-a-brush':{one:'orbit'},'mask-erase':{one:'rotate',two:'zoom-only',speed:1}}});
 assert.deepEqual(gestures.sculptGestureProfile(p,'clay','sculpt'),{one:'brush',two:'zoom-pan-twist',speed:1});
 assert.deepEqual(gestures.sculptGestureProfile(p,'draw','sculpt'),{one:'pan',two:'zoom-orbit',speed:.5});
 assert.deepEqual(gestures.sculptGestureProfile(p,'draw','erase'),{one:'brush',two:'zoom-only',speed:1});
 assert.equal(Object.hasOwn(p.sculptToolNavigation,'not-a-brush'),false);
});

test('named presets include isolated sculpt controls and reset preserves safe defaults',()=>{
 const original=gestures.defaultWorkspacePrefs();
 let p=gestures.assignSculptGesture(original,'draw',{one:'pan',two:'zoom-only',speed:.5});
 p=gestures.saveLayoutPreset(p,'Pen studio');
 p=gestures.assignSculptGesture(p,'draw',null);
 assert.deepEqual(gestures.sculptGestureProfile(p,'draw','sculpt'),{one:'brush',two:'zoom-pan-twist',speed:1});
 assert.deepEqual(gestures.sculptGestureProfile(gestures.applyLayoutPreset(p,'Pen studio'),'draw','sculpt'),{one:'pan',two:'zoom-only',speed:.5});
 assert.deepEqual(original,gestures.defaultWorkspacePrefs());
});

test('camera nudge actions avoid geometry edits and are blocked by active input',async()=>{
 const {ScultaViewport}=await import('../app/src/main/assets/js/viewport.mjs');
 const {Vector3,PerspectiveCamera}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const camera=new PerspectiveCamera(42,1,.01,100);
 camera.position.set(0,0,8);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
 const target=new Vector3();
 const view={
  activePointers:new Map(), modelRoot:{}, camera, container:{clientHeight:400},
  controls:{target,minDistance:.01,maxDistance:100,update(){camera.lookAt(target);camera.updateMatrixWorld(true);}},
  navigateSculptMidpoint:ScultaViewport.prototype.navigateSculptMidpoint,
 };
 const nudge=ScultaViewport.prototype.nudgeCamera.bind(view);
 const start=camera.position.clone();
 assert.equal(nudge('orbit-left'),true);
 assert.ok(camera.position.distanceTo(start)>1);
 assert.equal(target.length(),0);
 assert.ok(Math.abs(camera.position.distanceTo(target)-8)<1e-10);
 assert.equal(nudge('zoom-in'),true);
 assert.ok(Math.abs(camera.position.distanceTo(target)-6.8)<1e-10);
 assert.equal(nudge('pan-up'),true);
 assert.ok(target.length()>0);
 assert.ok(Math.abs(camera.position.distanceTo(target)-6.8)<1e-10);
 const previous=camera.position.clone(), previousTarget=target.clone();
 for(const property of ['sculptStroke','shapeDrag','paint','weights']){
  view[property]=property==='paint'||property==='weights'?{drawing:true}:{};
  assert.equal(nudge('zoom-in'),false);
  delete view[property];
 }
 view.activePointers.set(1,{type:'pen'});
 assert.equal(nudge('orbit-up'),false);
 view.activePointers.clear();
 assert.equal(nudge('rotate-infinite'),false);
 assert.equal(nudge(null),false);
 assert.deepEqual(camera.position,previous);
 assert.deepEqual(target,previousTarget);
});

test('releasing a rejected palm never resets a pen profile or surviving touch sequence',async()=>{
 const {ScultaViewport}=await import('../app/src/main/assets/js/viewport.mjs');
 const profile={one:'orbit',two:'zoom-only',speed:1};
 const pending={distance:8},view={activePointers:new Map([[1,{type:'touch'}],[2,{type:'touch'}],[3,{type:'touch'}]]),sculptOneNavigationId:null,
  sculptContactProfile:profile,sculptGesture:{distance:4},measureSculptGesture:()=>pending};
 const release=ScultaViewport.prototype.releaseSculptContact.bind(view);
 release(1234);assert.deepEqual(view.sculptGesture,{distance:4});
 release(1);assert.equal(view.sculptGesture,pending);
 release(2);assert.equal(view.sculptGesture,null);
 assert.equal(view.sculptContactProfile,profile);assert.equal(view.sculptOneNavigationId,null);
 release(3);assert.equal(view.sculptContactProfile,null);
});
