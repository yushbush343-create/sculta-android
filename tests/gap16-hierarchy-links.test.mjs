import test from 'node:test';import assert from 'node:assert/strict';
import {Group,Mesh,BoxGeometry,MeshBasicMaterial} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {ensureSceneMetadata,sceneMetadataFor,updateSceneMetadata} from '../app/src/main/assets/js/gap16-scene.mjs';
import {matchExternalHierarchy,planExternalHierarchyLink,applyExternalHierarchyLink} from '../app/src/main/assets/js/gap16-linked-project.mjs';
function fixture(){
 const root=new Group(),group=new Group(),nested=new Group(),a=new Mesh(new BoxGeometry(),new MeshBasicMaterial()),b=new Mesh(new BoxGeometry(),new MeshBasicMaterial());
 group.name='Props';nested.name='Inside';a.name='Door';b.name='Hinge';root.add(group);group.add(a,nested);nested.add(b);
 const view={modelRoot:root,componentMode:'object',modifierStacks:new Map(),riggedMeshes:new Map(),history:[],swapSurfaces(rows){this.history.push(rows.map(r=>({mesh:r.mesh,geometry:r.mesh.geometry,linkedProject:sceneMetadataFor(r.mesh)?.linkedProject??null})));for(const r of rows){r.mesh.geometry=r.geometry;updateSceneMetadata(r.mesh,{linkedProject:r.linkedProject});}}};
 return {root,group,nested,a,b,view};
}
function record(source){return {projectId:'source-p',label:'External props',sha256:'f'.repeat(64),byteLength:100,candidates:[source.a,source.b].map(mesh=>({id:ensureSceneMetadata(mesh).id,index:mesh.id,label:mesh.name}))};}
test('hierarchy link maps matching relative mesh paths, supports distinct nested groups, preserves local matrices and materials',async()=>{
 const from=fixture(),to=fixture();from.a.geometry.translate(.1,.2,.3);from.b.geometry.translate(.4,.5,.6);to.group.position.x=8;to.b.position.y=4;
 const r=record(from),mapping=matchExternalHierarchy(to.group,from.group,r.candidates.map((c,i)=>({mesh:[from.a,from.b][i],id:c.id})));
 assert.equal(mapping.length,2);const before=to.b.material;
 const plan=await planExternalHierarchyLink(to.view,to.group,from.group,r.candidates.map((c,i)=>({mesh:[from.a,from.b][i],id:c.id})),r,{currentProjectId:'host-p'});
 applyExternalHierarchyLink(to.view,to.group,plan);
 assert.equal(to.view.history.length,1);assert.equal(to.view.history[0].length,2);
 assert.equal(to.group.position.x,8);assert.equal(to.b.position.y,4);assert.equal(to.b.material,before);
 assert.deepEqual(to.b.geometry.attributes.position.array,from.b.geometry.attributes.position.array);
 assert.equal(sceneMetadataFor(to.a).linkedProject.objectId,r.candidates[0].id);
});
test('ambiguous/missing relative path and concurrent target mutation fail without partially replacing any mesh',async()=>{
 const from=fixture(),to=fixture(),r=record(from),sourceMeshes=r.candidates.map((c,i)=>({mesh:[from.a,from.b][i],id:c.id}));
 const extra=new Mesh(new BoxGeometry(),new MeshBasicMaterial());extra.name='Door';to.group.add(extra);
 assert.throws(()=>matchExternalHierarchy(to.group,from.group,sourceMeshes),/duplicate|ambiguous/i);
 extra.removeFromParent();
 const plan=await planExternalHierarchyLink(to.view,to.group,from.group,sourceMeshes,r,{currentProjectId:'host-p'});
 const oldA=to.a.geometry;to.b.geometry.attributes.position.setX(0,100);
 assert.throws(()=>applyExternalHierarchyLink(to.view,to.group,plan),/changed/i);
 assert.equal(to.a.geometry,oldA);assert.equal(to.view.history.length,0);
});
