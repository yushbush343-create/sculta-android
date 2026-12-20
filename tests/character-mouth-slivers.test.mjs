import test from 'node:test';
import assert from 'node:assert/strict';
import {measureAll} from '../scripts/character-mouth-slivers.mjs';

// Before the mouth transition was relaxed (24 skins, six presets x four faces):
// slivers under 5 degrees at faces 0/+1/-1/fixture were 7/40/14/8, and the +1
// face folded Grin 139, Frown 133, AA 154, EE 85, OH 108 degrees.
const rows=measureAll(),at=setting=>rows.filter(r=>r.setting===setting);
const worst=(setting,label)=>Math.max(...at(setting).map(r=>r.folds[label]));

test('the mouth transition keeps few thin triangles on every face',()=>{
  const limit={0:1,1:20,'-1':10,blinkFixture:1};
  for(const r of rows)assert.ok(r.slivers<=limit[r.setting],
    `${r.bodyType} ${r.setting}: ${r.slivers} thin triangles`);
});

test('mouth expressions fold the +1 face less',()=>{
  assert.ok(worst(1,'Grin')<60,'Grin '+worst(1,'Grin'));
  assert.ok(worst(1,'AA')<50,'AA '+worst(1,'AA'));
  assert.ok(worst(1,'Frown')<60,'Frown '+worst(1,'Frown'));
});

test('other faces do not fold more than before',()=>{
  const before={0:{Grin:73.4,AA:65.5,MBP:91.7},'-1':{Grin:17.5,AA:61.9,MBP:81.5},blinkFixture:{Grin:75.9,AA:40.0,MBP:85.3}};
  for(const [setting,labels] of Object.entries(before))for(const [label,v] of Object.entries(labels))
    assert.ok(worst(setting,label)<=v+1,`${setting} ${label}: ${worst(setting,label).toFixed(1)} vs ${v}`);
});
