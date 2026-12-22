import test from 'node:test';
import assert from 'node:assert/strict';
import {editGraph,shader,validateGraph} from '../app/src/main/assets/js/surface-graph.mjs';
import {physicalStudio,finishFor,physicalNames} from '../app/src/main/assets/js/surface-physical.mjs';
import {surfacePlan} from '../app/src/main/assets/js/mcp-surface.mjs';

for(const name of ['skin','skinDeep','viper']){
  test(name+' exposes separate editable surface response, pigment, height and finish',()=>{
    const g=physicalStudio[name]();
    assert.deepEqual(validateGraph(JSON.parse(JSON.stringify(g))),g);
    assert.ok(physicalNames[name]);
    const seeded=surfacePlan({preset:name,seed:325});
    assert.ok(finishFor(g).ior>=1.36&&finishFor(g).clearcoat>0);
    for(const channel of ['map','normalMap','roughnessMap','aoMap']){
      const code=shader(g,channel);
      assert.ok(code.order.includes('field'));
      assert.notEqual(code.source,shader(seeded,channel).source);
    }
    const changes=name==='viper'?[['color','high','#dddddd']]:
      [['color','melanin',.95],['color','flush',.91],['color','diffusion',0],['color','tone','#e9bf99']];
    for(const [id,param,value] of changes){
      const other=editGraph(g,{id,param,value});
      assert.notEqual(shader(g,'map').source,shader(other,'map').source);
      for(const key of ['normalMap','roughnessMap','aoMap']){
        assert.equal(shader(g,key).source,shader(other,key).source);
      }
    }
    if(name!=='viper'){
      for(const [id,param] of [['field','scar'],['field','wrinkles'],['field','pores'],['color','diffusion']]){
        assert.throws(()=>editGraph(g,{id,param,value:2}),new RegExp(param));
      }
    }
  });
}

test('skin wrap is a bounded preview parameter that leaves the baked source maps intact',()=>{
  const g=physicalStudio.skin();
  assert.ok(finishFor(g).skinWrap>.4);
  const plain=editGraph(g,{id:'out',param:'skinWrap',value:0});
  assert.equal(finishFor(plain).skinWrap,0);
  assert.throws(()=>editGraph(g,{id:'out',param:'skinWrap',value:1.5}),/skinWrap/);
  assert.equal(shader(plain,'map').source,shader(g,'map').source);
  assert.equal(finishFor(physicalStudio.hair()).skinWrap,0);
});
