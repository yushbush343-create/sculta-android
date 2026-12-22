import {test} from 'node:test';
import assert from 'node:assert/strict';
import {layerSettings,stackChange,undoStack,checkGroups} from '../app/src/main/assets/js/texture-stack.mjs';

const make=name=>({ctx:{name},visible:true,blend:'source-over',opacity:1,style:layerSettings({name})});
test('layer operations preserve pixel owners and undo removal, ordering and group opacity without copying canvases',()=>{
  const layers=['Paper','Print','Glaze'].map(make),refs=layers.map(l=>l.ctx);
  const group=stackChange(layers,2,{kind:'group'});
  assert.equal(layers[1].style.group,layers[2].style.group);
  assert(layers[2].style.group);
  const fade=stackChange(layers,1,{kind:'style',patch:{groupOpacity:.31}});
  assert.equal(layers[2].style.groupOpacity,.31);
  undoStack(layers,fade);
  assert.equal(layers[2].style.groupOpacity,1);
  const cut=stackChange(layers,1,{kind:'remove'});
  assert.equal(layers.length,2);
  assert.equal(layers[1].style.group,0);
  const redo=undoStack(layers,cut);
  assert.equal(layers.length,3);
  assert(layers[1].style.group);
  assert.equal(redo.action.kind,'remove');
  undoStack(layers,group);
  const move=stackChange(layers,2,{kind:'move',to:1});
  assert.equal(layers[1].ctx,refs[2]);
  undoStack(layers,move);
  layers.forEach((l,i)=>assert.equal(l.ctx,refs[i]));
});
test('invalid metadata and noncontiguous groups fail without partially editing the stack',()=>{
  const layers=['A','B','C'].map(make);
  for(const patch of [{brightness:-1},{generator:'eval'},{seed:Infinity},{group:7},{name:'x'.repeat(55)}]){
    assert.throws(()=>stackChange(layers,1,{kind:'style',patch}));
    assert.deepEqual(layers,['A','B','C'].map(make));
  }
  assert.throws(()=>stackChange(layers,2,{kind:'move',to:11}));
  assert.throws(()=>stackChange([make('old')],0,{kind:'remove'}));
  layers[0].style.group=layers[2].style.group=1;
  assert.throws(()=>checkGroups(layers));
});
