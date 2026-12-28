import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {shapeMesh} from '../app/src/main/assets/js/sketch-core.mjs';
import {MOTIONS,PRESETS,motionKeys,readPresets} from '../app/src/main/assets/js/quick-motion.mjs';

const measure=({positions:p,indices})=>{
  const at=i=>[0,1,2].map(k=>Math.round(p[3*i+k]*1e5)).join(),edges=new Map(); let volume=0;
  for(let i=0;i<indices.length;i+=3) {
    const t=[...indices.slice(i,i+3)],[a,b,c]=t.map(j=>new T.Vector3().fromArray(p,3*j)); volume+=a.dot(b.clone().cross(c))/6;
    t.forEach((j,k)=>{ const A=at(j),B=at(t[(k+1)%3]); edges.set(A+'|'+B,(edges.get(A+'|'+B)??0)+1); });
  }
  let open=0; for(const [key,n] of edges) { const [a,b]=key.split('|'); if((edges.get(b+'|'+a)??0)!==n) open++; }
  return {open,volume};
};
test('scene shapes are closed, face outward and take their limits',()=>{
  for(const kind of ['terrain','rope','chain','fence','bricks','grass']) for(const o of [{},{count:2,thickness:.05},{count:30,thickness:1,seed:9}]) {
    const m=shapeMesh({kind,...o,...(kind==='terrain'&&o.count===30?{count:12}:{}),size:2}),{open,volume}=measure(m);
    assert.ok(m.positions.every(Number.isFinite)&&m.normals.every(Number.isFinite),kind);
    assert.equal(open,0,kind); if(kind!=='grass') assert.ok(volume>0,kind+volume);
    assert.ok(m.indices.length/3<100000,kind);
    for(let i=0;i<m.indices.length;i+=3) { // normals agree with the winding
      const [a,b,c]=m.indices.slice(i,i+3),v=j=>new T.Vector3().fromArray(m.positions,3*j),n=v(b).sub(v(a)).cross(v(c).sub(v(a)));
      if(n.length()>1e-9) assert.ok(n.normalize().dot(new T.Vector3().fromArray(m.normals,3*a))>0,kind+i);
    }
  }
  assert.deepEqual(shapeMesh({kind:'terrain',seed:4}),shapeMesh({kind:'terrain',seed:4}));
  assert.notDeepEqual(shapeMesh({kind:'terrain',seed:4}).positions,shapeMesh({kind:'terrain',seed:5}).positions);
  assert.throws(()=>shapeMesh({kind:'chain',count:41}),/Count/);
});
test('quick motions loop, keep their pivot and work under a turned parent',()=>{
  const parent=new T.Group(),part=new T.Mesh(new T.BoxGeometry(1,2,1).translate(3,0,0)); parent.add(part);
  parent.rotation.x=-Math.PI/2; parent.scale.setScalar(2); part.rotation.y=.3; part.position.set(1,2,3); part.scale.setScalar(.5);
  parent.updateMatrixWorld(true);
  const rest=new T.Box3().setFromObject(part,true),middle=rest.getCenter(new T.Vector3()),high=rest.max.y-rest.min.y;
  const pose=k=>{ part.position.fromArray(k.transform.position); part.quaternion.fromArray(k.transform.quaternion); part.scale.fromArray(k.transform.scale); parent.updateMatrixWorld(true); return new T.Box3().setFromObject(part,true); };
  for(const motion of MOTIONS) {
    const keys=motionKeys(part,{motion,seconds:2,times:2}),boxes=keys.map(pose),center=b=>b.getCenter(new T.Vector3());
    assert.equal(keys.length,49); assert.equal(keys.at(-1).time,4);
    for(const i of [0,24,48]) assert.ok(center(boxes[i]).distanceTo(middle)<1e-6,motion+i);
    if(motion==='bounce') assert.ok(Math.abs(boxes[12].min.y-rest.min.y-high)<1e-6);
    if(motion==='float') assert.ok(Math.abs(boxes[6].min.y-rest.min.y-.15*high)<1e-6);
    if(motion==='pulse') assert.ok(Math.abs((boxes[12].max.y-boxes[12].min.y)/high-1.2)<1e-6);
    if(['spin','pulse','shake'].includes(motion)) assert.ok(boxes.every(b=>center(b).distanceTo(middle)<1e-6),motion);
    if(motion==='spin') assert.ok(boxes.every(b=>Math.abs(b.max.y-rest.max.y)<1e-6),'spin stays level');
    if(motion==='swing') assert.ok(center(boxes[6]).distanceTo(middle)>.1*high);
    pose(keys[0]);
  }
  assert.throws(()=>motionKeys(part,{motion:'spin',seconds:0}),/Seconds/); assert.throws(()=>motionKeys(part,{motion:'fly'}),/Choose/);
  assert.deepEqual(MOTIONS.slice(0,6),['spin','bounce','float','swing','pulse','shake']); // older projects and tools name these
  assert.deepEqual(readPresets(JSON.stringify(PRESETS)),PRESETS);
  assert.deepEqual(readPresets(JSON.stringify([{name:'ok',motion:'nod',seconds:1,strength:50,times:2,extra:1},{name:'gone',motion:'moonwalk',seconds:1,strength:50,times:2},{name:'bad',motion:'spin',seconds:1e9,strength:50,times:2},null])),[{name:'ok',motion:'nod',seconds:1,strength:50,times:2}]);
  for(const text of [null,'{','{}','5']) assert.deepEqual(readPresets(text),[]);
});
