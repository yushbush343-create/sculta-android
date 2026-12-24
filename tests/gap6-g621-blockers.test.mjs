// The scene as the planner sees it: other characters and moving meshes become movers, a turned wall keeps its outline.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import {sceneBlockers} from '../app/src/main/assets/js/procedural-blockers.mjs';

function character(root,x){
  const hips=new THREE.Bone(),foot=new THREE.Bone();hips.position.set(x,1,0);foot.position.set(.2,-1,0);hips.add(foot);
  const skin=new THREE.Mesh(new THREE.BoxGeometry(.6,2,.3));skin.isSkinnedMesh=true;skin.position.set(x,1,0);root.add(hips,skin);
  return [skin,{bones:new Map([['hips',hips],['foot',foot]]),rig:{bones:[{id:'hips',parentId:null},{id:'foot',parentId:'hips'}]}}];
}

test('other characters and moving meshes move, still meshes keep their outline, and the time on screen returns',()=>{
  const root=new THREE.Group(),mine=character(root,0),other=character(root,3);
  const wall=new THREE.Mesh(new THREE.BoxGeometry(4,1.5,.2));wall.position.set(0,.75,4);wall.rotation.y=Math.PI/4;
  const step=new THREE.Mesh(new THREE.BoxGeometry(1,.1,1)),door=new THREE.Mesh(new THREE.BoxGeometry(.4,1.5,.4));door.position.set(-2,.75,2);root.add(wall,step,door);
  const view={modelRoot:root,riggedMeshes:new Map([mine,other]),animationCurrentTime:.7,
    seekAnimation(t){this.animationCurrentTime=t;other[1].bones.get('hips').position.set(3,1,t);door.position.x=-2+t/2;}};
  const {obstacles,movers}=sceneBlockers(view,mine[0],mine[1],2);
  assert.equal(obstacles.length,1,'the wall only: the step is low and the door moves');
  const area=Math.abs(obstacles[0].reduce((n,[x,z],i)=>{const [a,b]=obstacles[0][(i+1)%obstacles[0].length];return n+x*b-a*z;},0))/2;
  assert.ok(Math.abs(area-.8)<1e-6,'the turned wall covers its own 4 × 0.2, not its axis box: '+area);
  assert.equal(movers.length,2);
  const [walker,sliding]=movers;
  assert.ok(Math.abs(walker.path.at(-1)[1]-2)<1e-6&&Math.abs(walker.radius-.3)<1e-6,JSON.stringify([walker.path.at(-1),walker.radius]));
  assert.ok(Math.abs(sliding.path.at(-1)[0]+1)<1e-6&&sliding.path.length===21);
  assert.equal(view.animationCurrentTime,.7);
});
