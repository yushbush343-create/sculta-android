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

// MBP used to squash the whole mouth vertically, so the outer lip border
// overtook the inner rim and the red lip band folded: worst 92, 121, 82, 85
// degrees at faces 0, +1, -1 and the blink fixture.
test('pressing the lips together moves each lip without folding it',()=>{
  for(const setting of [0,1,'-1','blinkFixture'])
    assert.ok(worst(setting,'MBP')<70,`${setting} MBP ${worst(setting,'MBP').toFixed(1)}`);
});

test('the lip rim still closes as authored when pressing the lips together',async()=>{
  const {buildFixture,SETTINGS}=await import('../scripts/character-lid-crease.mjs');
  const {deltas}=await import('../app/src/main/assets/js/performance-face.mjs');
  for(const setting of SETTINGS){
    const f=buildFixture('average',setting),g=f.geometry,p=g.attributes.position,ix=g.index.array,fp=f.character.facePoints;
    const count=new Map();
    for(let i=0;i<ix.length;i+=3)for(let k=0;k<3;k++){
      const a=ix[i+k],b=ix[i+(k+1)%3],key=a<b?a+':'+b:b+':'+a;
      count.set(key,(count.get(key)??0)+1);
    }
    const mbp=deltas(g,fp)[8],size=fp.fitScale,m=fp.mouth;
    let rim=0;
    for(const [key,n] of count)if(n===1)for(const v of key.split(':').map(Number)){
      const x=(p.getX(v)-m[0])/size,y=(p.getY(v)-m[1])/size,z=(p.getZ(v)-m[2])/size;
      if(Math.abs(x)>.65||Math.abs(y)>.38)continue;
      const w=Math.max(0,1-(x/.65)**2-(y/.38)**2-(z/.4)**2);
      rim++;
      // The triangle-flip guard may shorten a corner on the smallest mouth.
      assert.ok(Math.abs(mbp.getY(v)+.88*y*w*size)<.00025,`${setting} rim ${v}`);
    }
    assert.equal(rim,26*2,`${setting}: every mouth rim vertex checked`);
  }
});
