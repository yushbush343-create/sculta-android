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
