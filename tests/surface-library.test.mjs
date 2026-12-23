import test from 'node:test';
import assert from 'node:assert/strict';
import {validateGraph,editGraph,shader} from '../app/src/main/assets/js/surface-graph.mjs';
import {driftwood} from '../app/src/main/assets/js/surface-presets.mjs';
import {makeGroup,expandGroup,loadLibrary,storeEntry} from '../app/src/main/assets/js/surface-library.mjs';

test('custom node instances share no state, preserve typed ports and expand losslessly',()=>{
  const g=driftwood();
  const macro=makeGroup(g,'tone','Timber');
  assert.equal(macro.type,'group');
  assert.equal(macro.members.length,3);
  const next=editGraph(g,{add:macro});
  const wired=editGraph(next,{id:'out',port:'map',from:macro.id});
  assert.equal(shader(wired,'map').source,shader(g,'map').source);
  const modified=editGraph(wired,{id:macro.id,param:'p0_seed',value:712});
  assert.notEqual(shader(modified,'map').source,shader(g,'map').source);
  assert.equal(g.nodes[0].params.seed,19);
  const linked=editGraph(modified,{id:macro.id,port:'p0_uv',from:null});
  const unpacked=expandGroup(linked,macro.id);
  assert.equal(shader(unpacked,'map').source,shader(modified,'map').source);
  assert.equal(unpacked.nodes.length,7);
  assert(!unpacked.nodes.some(n=>n.type==='group'));
});
test('reject nesting, oversized expanded graphs, invalid inner links, duplicate IDs and arbitrary titles',()=>{
  const g=driftwood();
  const macro=makeGroup(g,'tone','Wood');
  for(const change of [
    n=>n.members.push(macro),n=>n.members[0].links.uv='missing',
    n=>n.members[1].id=n.members[0].id,n=>n.title='<script>',n=>n.members.push(...Array(65).fill(n.members[0]))
  ]){
    const n=structuredClone(macro);change(n);
    assert.throws(()=>editGraph(g,{add:n}));
  }
  const heavy=structuredClone(g);
  for(let i=0;i<25;i++)heavy.nodes.push({...macro,id:'m'+i});
  assert.throws(()=>validateGraph(heavy));
});
test('local library survives malformed entries, validates templates and refuses unexpected replacement',()=>{
  const mem=new Map(),storage={getItem:k=>mem.get(k),setItem:(k,v)=>mem.set(k,v)};
  const g=driftwood();
  storeEntry(storage,'Oak',g);
  storeEntry(storage,'Twist',makeGroup(g,'rings','Twist'));
  assert.throws(()=>storeEntry(storage,'Oak',g),/exists/);
  const key=[...mem.keys()][0],entries=JSON.parse(mem.get(key));
  entries.splice(1,0,['broken',{version:7}]);
  mem.set(key,JSON.stringify(entries));
  const loaded=loadLibrary(storage);
  assert.equal(loaded.size,2);
  assert.deepEqual(loaded.get('Oak'),g);
  assert.equal(loaded.get('Twist').members.length,2);
});
