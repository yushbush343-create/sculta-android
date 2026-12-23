import test from 'node:test';
import assert from 'node:assert/strict';
import {settings,tier,fitShadow,texelsPerMetre,shadowBytes,indirect,ShadowGovernor,SHADOW_TIERS} from '../app/src/main/assets/js/lighting-core.mjs';

test('settings validate quality, indirect and bounce',()=>{
  for(const bad of [{shadowQuality:'extreme'},{indirect:3},{indirect:-1},{bounce:2},{bounce:NaN}]) assert.throws(()=>settings(bad));
  assert.deepEqual(settings({}),{shadowQuality:'auto',indirect:1,bounce:0});
  assert.throws(()=>tier('nope'));
});

test('each tier step doubles linear resolution and the fitted map gains texel density over the old fixed box',()=>{
  const sizes=SHADOW_TIERS.filter(t=>t.map).map(t=>t.map);
  assert.deepEqual(sizes,[4096,2048,1024,512]);
  const r=2;
  for(const name of ['ultra','high','medium']) assert.ok(Math.abs(texelsPerMetre(r,name)/texelsPerMetre(r,{ultra:'high',high:'medium',medium:'low'}[name])-2)<1e-9);
  const oldTexelsPerMetre=2048/(4*r); // previous setup: a 2048 map over +-2 r
  assert.ok(texelsPerMetre(r,'high')/oldTexelsPerMetre>1.8,'the fitted high tier is about 1.9x denser per axis than before');
  assert.equal(texelsPerMetre(r,'off'),0);
});

test('the fitted frustum encloses the bounding sphere and keeps depth range tight',()=>{
  const r=1.7,f=fitShadow(r,'high');
  assert.ok(f.half>=r&&f.half<=1.1*r);
  assert.ok(f.near<=4*r-r&&f.far>=4*r+r,'near and far straddle the sphere');
  assert.ok(f.far-f.near<=2.2*r+1e-9,'depth range is just the sphere');
  assert.ok(f.normalBias>=1.5*f.texel-1e-12);
  assert.equal(fitShadow(r,'off').enabled,false);
  assert.throws(()=>fitShadow(0,'high'));assert.throws(()=>fitShadow(NaN,'high'));
});

test('shadow map memory follows the tier',()=>{
  assert.equal(shadowBytes('ultra'),64*1024*1024);assert.equal(shadowBytes('low'),1024*1024);assert.equal(shadowBytes('off'),0);
});

test('indirect light scales with the slider and bounce is stronger over a visible floor',()=>{
  assert.equal(indirect({indirect:0}).hemisphere,0);
  assert.ok(indirect({indirect:2}).hemisphere>indirect({indirect:1}).hemisphere);
  const a=indirect({bounce:.5},{ground:true}),b=indirect({bounce:.5},{ground:false});
  assert.ok(a.bounce>b.bounce&&b.bounce>0);
  assert.equal(indirect({bounce:0},{ground:true}).bounce,0);
});

test('auto mode lowers shadow quality when frames run long and restores it with headroom',()=>{
  const g=new ShadowGovernor({budgetMs:16,window:10,upAfter:2});
  assert.equal(g.current.name,'high');
  const feed=(ms,n)=>{let last=null;for(let i=0;i<n;i++){const r=g.record(ms);if(r)last=r;}return last;};
  assert.equal(feed(30,10).name,'medium');
  assert.equal(feed(30,10).name,'low');
  assert.equal(feed(30,10),null,'low is the floor in auto mode (off is manual only)');
  assert.equal(feed(2,10),null);
  assert.equal(feed(2,10).name,'medium','sustained headroom steps back up');
  g.set('ultra');assert.equal(g.current.map,4096);
  assert.throws(()=>g.set('off'));
});
