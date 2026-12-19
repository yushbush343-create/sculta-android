import test from 'node:test';
import assert from 'node:assert/strict';
import {edit, inspect, trace, obj} from '../app/src/main/assets/js/retopo.mjs';
const cage={points:[[0,0,0],[1,0,0],[1,1,0],[0,1,0]],edges:[],faces:[[0,1,2,3]]};
test('mirror welds seam and reverses winding',()=>{
 const out=edit(cage,'mirror',[]);
 assert.equal(out.points.length,6);
 assert.equal(inspect(out).asymmetric,0);
 assert.equal(obj(out).match(/^f /gm).length,2);
 assert.deepEqual(trace(out,[1,2],'ring').sort(),[0,1,2,3,4,5]);
 assert.deepEqual(trace(out,[0,1],'loop').sort(),[0,1,4]);
});
test('reject invalid edits without damaging source',()=>{
 assert.throws(()=>edit(cage,'face',[3,2,1,0]));
 assert.throws(()=>edit(cage,'merge',[0,2]));
 assert.throws(()=>inspect({...cage,faces:[[0,1,8]]}));
 assert.equal(cage.points.length,4);
});
test('bridge and relax on surface',()=>{
 const out=edit({...cage,edges:[[0,1],[2,3]],faces:[]},'bridge',[0,1,2,3]);
 assert.deepEqual(out.faces,cage.faces);
 assert.equal(edit(out,'relax',[1],p=>[...p.slice(0,2),2]).points[1][2],2);
});
test('reject a third face on an edge and flag reversed neighbors',()=>{
 const patch={...cage,points:[...cage.points,[0,-1,0],[1,-1,0]],faces:[...cage.faces,[0,1,4]]};
 assert.equal(inspect(patch).winding,1);
 assert.throws(()=>edit(patch,'face',[1,0,5]),/Non-manifold/);
});
test('move a corner and slide an edge without mutating originals',()=>{
 const moved=edit(cage,'move',[1],()=>[2,0,0]);
 assert.equal(moved.points[1][0],2);
 const slid=edit(cage,'slide',[0,1,2]);
 assert.equal(slid.points[1][1],0.25);
 assert.equal(cage.points[1][1],0);
});

test('pinched cage vertex is diagnosed without rejecting an editable draft',async()=>{
 const {quadPanels}=await import('../app/src/main/assets/js/retopo.mjs');
 const draft={points:[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[-1,0,0],[-1,-1,0],[0,-1,0]],
   edges:[],faces:[[0,1,2,3],[0,4,5,6]]};
 assert.deepEqual(inspect(draft).pinched,[0]);
 assert.throws(()=>quadPanels(draft),/pinched.*vertex|vertex.*fan/i);
 assert.deepEqual(quadPanels(cage),[0,1,2,0,2,3]);
 const fixed={...draft,points:[...draft.points,[-1,1,0]],faces:[...draft.faces,[0,3,7,4]]};
 assert.deepEqual(inspect(fixed).pinched,[]);
 assert.equal(quadPanels(fixed).length,18);
});
