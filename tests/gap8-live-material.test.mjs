import test from 'node:test';
import assert from 'node:assert/strict';
import { materialView } from '../app/src/main/assets/js/vfx-runtime.mjs';
test('runtime material drivers are sampled from the real emitter plan for live and cached views', () => {
 const plan = { material: (time, dt) => ({alpha:time,dt}) };
 const emitter = {def:{id:'a'},pool:{count:1},plan};
 const live = {time:1,emitters:[emitter]}, cached={time:.4,emitters:[{def:emitter.def,pool:emitter.pool}]};
 assert.equal(materialView(live,live,1).emitters[0].materialDriver.alpha,1);
 assert.equal(materialView(cached,live,.4).emitters[0].materialDriver.alpha,.4);
 assert.equal(live.emitters[0].materialDriver,undefined);
 assert.equal(materialView(cached, {emitters:[]}, .4).emitters[0].materialDriver,null);
});
test('native GPU descriptors are lazy and never taken from a different cached frame', () => {
  let access=0;
  const live={time:1,emitters:[{def:{id:'a'},pool:{count:4},get gpu(){access++;return {live:4,buffer:{}}}}]};
  const cached={time:.4,emitters:[{def:{id:'a'},pool:{count:2}}]};
  const v=materialView(live,live,1);
  assert.equal(access,0); assert.equal(v.emitters[0].gpu.live,4); assert.equal(access,1);
  assert.equal(materialView(cached,live,.4).emitters[0].gpu,null);assert.equal(access,1);
});
