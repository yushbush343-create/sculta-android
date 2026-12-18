import test from 'node:test';
import assert from 'node:assert/strict';
import {profile,preview,frameDue} from '../app/src/main/assets/js/performance.mjs';

test('profiles constrain custom values and recover corrupt preferences',()=>{
  assert.deepEqual(profile(null),profile({name:'balanced'}));
  assert.equal(profile({name:'battery',fps:60}).fps,30);
  const custom=profile({name:'custom',scale:99,adaptive:false,fps:-1});
  assert.equal(custom.scale,100);
  assert.equal(custom.adaptive,false);
  assert.equal(custom.fps,60);
  assert.equal(profile({name:'quality'}).scale,100);
});
test('budget pressure and navigation lower preview resolution without stacking penalties',()=>{
  const p=profile({name:'balanced'});
  const normal=preview(p,2,false,0,0);
  assert.equal(normal.ratio,1.75);
  assert.equal(normal.shadows,true);
  const heavy=preview(p,2,false,p.triangles+1,0);
  assert.ok(heavy.ratio<normal.ratio);
  assert.equal(heavy.shadows,false);
  assert.equal(preview(p,2,true,0,p.texture+1).ratio,heavy.ratio);
  assert.equal(preview({...p,adaptive:false},2,true,0,0).ratio,normal.ratio);
});
test('cap tracks display timestamps and resumes after backgrounding',()=>{
  let last,frames=0;
  for(let i=0;i<120;i++){
    const next=frameDue(last,i*1000/120,30);
    if(next!==null){last=next;frames++}
  }
  assert.equal(frames,30);
  assert.equal(frameDue(last,10000,30),10000);
});

test('scene diagnostics count instances and shared textures once per texture',async()=>{
  const {sceneCost}=await import('../app/src/main/assets/js/performance.mjs');
  const map={isTexture:true,image:{width:1024,height:1024}};
  const mesh={isMesh:true,userData:{},isInstancedMesh:true,count:3,
    geometry:{index:{count:36}},material:[{map},{map}]};
  assert.deepEqual(sceneCost({traverseVisible:visit=>visit(mesh)}),{triangles:36,texture:4});
});

test('diagnostic samples distinguish process memory, thermal status and unavailable data',async()=>{
 const {deviceSample}=await import('../app/src/main/assets/js/performance.mjs');
 assert.match(deviceSample(50,'102400,2'),/20.0 ms.*100 MiB.*moderate/);
 assert.match(deviceSample(0,null),/unavailable/);
 assert.doesNotMatch(deviceSample(0,'0,-1'),/Infinity|NaN|normal/);
});
