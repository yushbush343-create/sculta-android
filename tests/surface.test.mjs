import test from 'node:test';
import assert from 'node:assert/strict';
import {surface,patch,precision} from '../app/src/main/assets/js/surface.mjs';
import {Mesh,BoxGeometry,Group} from '../app/src/main/assets/vendor/three/build/three.module.js';

test('clamped cubic NURBS matches Bézier for unit weights and interpolates corners',()=>{
 const a=surface(patch),b=surface({...patch,type:'Bezier'});
 assert.deepEqual(a.geometry.attributes.position.array,b.geometry.attributes.position.array);
 const p=a.geometry.attributes.position;
 assert.equal(p.getX(0),-1.5);
 assert.equal(p.getX(p.count-1),1.5);
 const points=structuredClone(patch.points);
 points[5][3]=6;
 const c=surface({...patch,points}).geometry.attributes.position;
 assert.ok(c.getY((c.count-1)/2)>p.getY((p.count-1)/2));
 points[5][3]=0;
 assert.throws(()=>surface({...patch,points}));
 assert.throws(()=>surface({...patch,steps:10000}));
});
test('precision dimensions keep the chosen local minimum fixed under rotation',()=>{
 const m=new Mesh(new BoxGeometry());new Group().add(m);
 m.rotation.z=Math.PI/2;
 const result=precision(m,'size',0,'min',4);
 assert.equal(result.scale.x,4);
 assert.ok(Math.abs(result.position.y-1.5)<1e-7);
 assert.equal(m.scale.x,1);
 assert.throws(()=>precision(m,'size',0,'min',0));
});
test('independent pivot, proportions and volume constraints',()=>{
 const mesh=new Mesh(new BoxGeometry());
 const turn=precision(mesh,'rotate',2,'min',90,0);
 assert.ok(Math.abs(turn.position.y-.5)<1e-6);
 assert.deepEqual(precision(mesh,'uniform',0,'center',3).scale.toArray(),[3,3,3]);
 assert.deepEqual(precision(mesh,'volume',0,'center',4).scale.toArray(),[4,.5,.5]);
 mesh.position.x=.6;
 assert.equal(precision(mesh,'snap',0,'center',1).position.x,1);
 assert.equal(precision(mesh,'align',0,'max',2).position.x,1.5);
});
test('trim domain and custom knots survive regeneration',()=>{
 const trim=[.25,.75,0,1],m=surface({...patch,trim});
 assert.equal(m.geometry.attributes.position.getX(0),-.75);
 assert.deepEqual(m.userData.scultaSurface.trim,trim);
 assert.throws(()=>surface({...patch,knotsU:[0,1]}));
 assert.throws(()=>surface({...patch,trim:[.8,.1,0,1]}));
});
test('joined continuation shares seam and matches the tangent',()=>{
 const m=surface({...patch,extend:true});
 const p=m.geometry.attributes.position;
 assert.equal(p.count,49*25);
 assert.equal(p.getX(48),4.5);
 assert.ok(Math.abs(p.getY(12*49+23)+p.getY(12*49+25)-2*p.getY(12*49+24))<.01);
});
test('sketch solves linked dimensions and rejects conflicts',async()=>{
 const {solve,example}=await import('../app/src/main/assets/js/sketch.mjs');
 const points=solve(example);
 assert.ok(Math.abs(points[1][0]-3)<1e-5);
 assert.throws(()=>solve({...example,rules:[...example.rules,['x',1,5]]}));
});
