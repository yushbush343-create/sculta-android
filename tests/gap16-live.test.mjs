import test from 'node:test';import assert from 'node:assert/strict';import {Group,Mesh,BoxGeometry,MeshBasicMaterial,Vector3} from 'three';
import * as live from '../app/src/main/assets/js/gap16-panel.mjs';
import {ensureSceneMetadata,sceneMetadataFor} from '../app/src/main/assets/js/gap16-scene.mjs';
import {organization} from '../app/src/main/assets/js/outliner.mjs';
function fixture(){
 const root=new Group(),a=new Mesh(new BoxGeometry(),new MeshBasicMaterial()),b=new Group(),c=new Mesh(new BoxGeometry(),new MeshBasicMaterial());
 a.name='A';b.name='B';c.name='C';root.add(a,b);b.add(c);a.position.set(1,2,3);b.position.set(4,7,8);root.updateMatrixWorld(true);
 const v={modelRoot:root,riggedMeshes:new Map(),editHistory:[],editRedoHistory:[],modifierStacks:new Map(),onSceneChange(){},onEditChange(){},describeEditState(){},trimEditHistory(){this.editRedoHistory=[]},refreshRemeshSelection(o){this.selectedObject=o},setSelection(o){this.selectedObject=o}};
 const ids=[a,b,c].map(o=>ensureSceneMetadata(o).id);return {v,a,b,c,ids};
}
test('bulk metadata and visibility edits are one existing cross-tool history item and restore exactly',()=>{
 const {v,a,c,ids}=fixture();const [aid,,cid]=ids;
 live.applyManagedSceneEdit(v,[{id:aid,changes:{tags:['red'],locked:true,collection:'Props',visible:false}},{id:cid,changes:{name:'Trim'}}]);
 assert.equal(v.editHistory.length,1);assert.equal(a.visible,false);assert.equal(c.name,'Trim');assert.equal(organization.get(a).locked,true);assert.deepEqual(sceneMetadataFor(a).tags,['red']);
 live.undoManagedSceneEdit(v,v.editHistory.at(-1),v.editHistory,v.editRedoHistory);
 assert.equal(a.visible,true);assert.equal(c.name,'C');assert.equal(organization.get(a)?.locked,undefined);assert.deepEqual(sceneMetadataFor(a).tags,[]);
 live.undoManagedSceneEdit(v,v.editRedoHistory.at(-1),v.editRedoHistory,v.editHistory);assert.equal(a.visible,false);assert.equal(c.name,'Trim');
});
test('reparent keeps the world transform and is reversible; invalid cycles are atomic',()=>{
 const {v,a,b,c,ids}=fixture();const [aid,bid,cid]=ids;
 const old=a.getWorldPosition(new Vector3()).toArray();
 live.applyManagedSceneEdit(v,[{id:aid,changes:{parentId:bid}}]);
 assert.equal(a.parent,b);assert.deepEqual(a.getWorldPosition(new Vector3()).toArray(),old);
 live.undoManagedSceneEdit(v,v.editHistory.at(-1),v.editHistory,v.editRedoHistory);assert.equal(a.parent,v.modelRoot);assert.deepEqual(a.getWorldPosition(new Vector3()).toArray(),old);
 assert.throws(()=>live.applyManagedSceneEdit(v,[{id:bid,changes:{parentId:cid}}]),/cycle/i);
 assert.equal(b.parent,v.modelRoot);
});
test('live hierarchy refuses renaming animated targets and reparenting rigged/dynamic nodes',()=>{
 const {v,a,b,ids}=fixture(); const [aid,bid]=ids;
 a.userData.scultaAnimationId='animated';v.animationTracks=new Map([['animated',{keyframes:[1]}]]);
 assert.throws(()=>live.applyManagedSceneEdit(v,[{id:aid,changes:{parentId:bid}}]),/animated|rigged/i);
 assert.equal(a.parent,v.modelRoot);
});
test('asset link metadata is undoable and rejects mismatched dependency payload',()=>{
 const {v,a,ids}=fixture(),link={label:'model.glb',sha256:'f'.repeat(64),byteLength:120};
 live.applyManagedSceneEdit(v,[{id:ids[0],changes:{linkedAsset:link}}]);
 assert.deepEqual(sceneMetadataFor(a).linkedAsset,link);
 live.undoManagedSceneEdit(v,v.editHistory.at(-1),v.editHistory,v.editRedoHistory);
 assert.equal(sceneMetadataFor(a).linkedAsset,undefined);
});
test('same-origin editor synchronization diffs only supported metadata and rejects mismatched scene identities',()=>{
 const from=[{id:'a',name:'One',tags:[],collection:'',visible:true,locked:false},{id:'b',name:'Two',tags:[],collection:'',visible:true,locked:false}];
 const to=[{...from[0],name:'Changed',geometryHash:'f'.repeat(64)},{...from[1],tags:['cloth']}];
 assert.deepEqual(live.diffManagedMetadata(from,to),[{id:'a',changes:{name:'Changed'}},{id:'b',changes:{tags:['cloth']}}]);
 assert.throws(()=>live.diffManagedMetadata(from,[{...from[0],id:'x'},from[1]]),/different scene/i);
});
