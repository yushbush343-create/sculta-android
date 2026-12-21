import test from 'node:test';
import assert from 'node:assert/strict';
import {measure} from '../scripts/character-lid-crease.mjs';

// Six body presets by four face settings, both eyes. Baseline before the
// closing curve followed the rest rim: nose corner mean 91.8 and max 135.0,
// worst fold added by the blink mean 98.4 and max 132.7 degrees.
const records=measure();
const mean=key=>records.reduce((sum,r)=>sum+r[key],0)/records.length;

test('the fixture covers 24 skins and both eyes',()=>{
  assert.equal(records.length,48);
});

test('closing the lids no longer folds the surface into the nasal canthus',()=>{
  for(const r of records){
    assert.ok(r.cornerClosed<60,
      `${r.bodyType} ${r.setting} side ${r.side}: nose corner fold ${r.cornerClosed.toFixed(1)} deg`);
  }
  assert.ok(mean('cornerClosed')<42,`mean nose corner fold ${mean('cornerClosed').toFixed(1)} deg`);
});

test('the blink adds a bounded fold around each lid',()=>{
  for(const r of records){
    assert.ok(r.worstIncrease<110,
      `${r.bodyType} ${r.setting} side ${r.side}: edge ${r.worstEdge} gains ${r.worstIncrease.toFixed(1)} deg`);
  }
  assert.ok(mean('worstIncrease')<57,`mean worst added fold ${mean('worstIncrease').toFixed(1)} deg`);
  assert.ok(mean('p95Increase')<24,`mean p95 added fold ${mean('p95Increase').toFixed(1)} deg`);
});

test('the rest skin is unchanged and the closed rims still meet on one curve',()=>{
  for(const r of records){
    assert.ok(r.cornerOpen<30,`${r.bodyType} ${r.setting}: rest nose corner fold ${r.cornerOpen.toFixed(1)} deg`);
    assert.ok(r.closureGap<1e-4,`${r.bodyType} ${r.setting} side ${r.side}: closed rim gap ${(r.closureGap*1000).toFixed(3)} mm`);
  }
});
