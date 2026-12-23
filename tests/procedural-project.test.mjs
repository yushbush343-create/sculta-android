import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject,updateProject,serializeProject,parseProject} from '../app/src/main/assets/js/project-core.mjs';

const settings={segments:[{duration:2,speed:1,turn:0}],terrain:{kind:'scene'}};
const procedural={version:1,last:settings,saved:[{name:'Patrol',settings}]};

test('procedural settings travel with the project and bad ones are refused',()=>{
  const project=createProject({name:'A',script:'x',procedural});
  assert.deepEqual(parseProject(serializeProject(project)).procedural,procedural);
  assert.deepEqual(updateProject(project,{name:'B'}).procedural,procedural);
  assert.equal(updateProject(project,{procedural:null}).procedural,undefined);
  assert.equal(createProject({name:'A',script:'x'}).procedural,undefined);
  for(const bad of [{version:2},{version:1,last:{segments:[]}},{version:1,saved:[{name:'',settings}]},{version:1,saved:[{name:'x',settings},{name:'x',settings}]},
    {version:1,saved:Array.from({length:17},(_,i)=>({name:'b'+i,settings}))},{version:1,last:{segments:[{gesture:'x'.repeat(70000)}]}}])
    assert.throws(()=>createProject({name:'A',script:'x',procedural:bad}),/procedural/i);
});
