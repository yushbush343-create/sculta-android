import test from 'node:test';
import assert from 'node:assert/strict';
import {studio,titles,variation} from '../app/src/main/assets/js/surface-presets.mjs';
import {editGraph,validateGraph,shader} from '../app/src/main/assets/js/surface-graph.mjs';
import {surfacePlan} from '../app/src/main/assets/js/mcp-surface.mjs';

for(const name of ['table','tread','cast','honey','absBlack','saddle']){
  test(name+' has editable color, relief and finish at a shared procedural location',()=>{
    const g=validateGraph(studio[name]());
    assert.ok(titles[name]);
    assert.deepEqual(surfacePlan({preset:name,seed:778}),variation(g,778));
    const changed=editGraph(g,{id:'color',param:'low',value:'#00ffcc'});
    const smoother=editGraph(g,{id:'out',param:'relief',value:0});
    const glossy=editGraph(g,{id:'finish',param:'low',value:.01});
    for(const [key,field] of [['map','pigment'],['normalMap','height'],['roughnessMap','polish']]){
      const plan=shader(g,key);
      assert.ok(plan.order.includes('field')&&plan.order.includes(field));
      for(const [edit,affected] of [[changed,'map'],[smoother,'normalMap'],[glossy,'roughnessMap']])
        assert.equal(plan.source!==shader(edit,key).source,key===affected);
      assert.notEqual(shader(variation(g,778),key).source,plan.source);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(g)),g);
  });
}
