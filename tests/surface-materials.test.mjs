import {test} from 'node:test';
import assert from 'node:assert/strict';
import {studio,variation} from '../app/src/main/assets/js/surface-presets.mjs';
import {validateGraph,shader} from '../app/src/main/assets/js/surface-graph.mjs';

test('studio materials produce full independently editable PBR graphs with reproducible variations',()=>{
  const known=new Set();
  for(const [name,create] of Object.entries(studio)){
    const source=create(),g=JSON.parse(JSON.stringify(source));
    validateGraph(g);
    assert.deepEqual(create(),source);
    const changed=variation(g,4511);
    assert.deepEqual(variation(g,4511),changed);
    assert.deepEqual(source,g);
    const base=shader(g,'map').source;
    assert(!known.has(base),name);
    known.add(base);
    for(const key of ['map','roughnessMap','metalnessMap','aoMap','normalMap'])
      assert(shader(g,key).order.length>0,name+' '+key);
    if(!shader(g,'map').image)assert.notEqual(shader(changed,'map').source,base,name);
  }
  assert(known.size>=12);
});
