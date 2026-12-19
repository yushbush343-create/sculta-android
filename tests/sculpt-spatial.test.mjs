import test from 'node:test';
import assert from 'node:assert/strict';
import { SculptSpatialIndex } from '../app/src/main/assets/js/sculpt-spatial.mjs';
test('queries match exhaustive search across negative cells and large radii',()=>{
 const p=Float32Array.from({length:3000},(_,i)=>Math.sin(i*17.13)*10);
 const index=new SculptSpatialIndex(p,0.5);
 for(const c of [[0,0,0],[-5,3,2],[10,10,10]]) for(const r of [.1,2,100]){
 const expected=[]; for(let i=0;i<p.length/3;i++) if(Math.hypot(p[i*3]-c[0],p[i*3+1]-c[1],p[i*3+2]-c[2])<r) expected.push(i);
 assert.deepEqual(index.query(c,r),expected);
 }
});
test('dirty updates relocate vertices and support undo',()=>{
 const p=new Float32Array([0,0,0, 10,0,0, -10,0,0]); const index=new SculptSpatialIndex(p,1);
 p[3]=.2; index.update([1]); assert.deepEqual(index.query([0,0,0],1),[0,1]);
 p[3]=10; index.update([1]); assert.deepEqual(index.query([0,0,0],1),[0]);
});
test('invalid inputs are rejected',()=>{
 assert.throws(()=>new SculptSpatialIndex(new Float32Array([NaN,0,0]),1));
 const index=new SculptSpatialIndex(new Float32Array([0,0,0]),1);
 assert.throws(()=>index.query([0,0,0],0)); assert.throws(()=>index.update([2]));
});

import { beginSculptStroke, applySculptBrushSample, cancelSculptStroke } from '../app/src/main/assets/js/sculpt-core.mjs';
test('indexed brush matches exhaustive symmetry strokes and relocates dirty vertices',()=>{
 const a=Float32Array.from({length:3000},(_,i)=>Math.sin(i*17.13)*10), b=a.slice();
 const index=new SculptSpatialIndex(b,.5), sa=beginSculptStroke('a'), sb=beginSculptStroke('b');
 let queries=0; const query=index.query.bind(index); index.query=(...args)=>{queries++;return query(...args);};
 for(const brush of ['draw','grab','smooth']) {
 const opts={center:[3,2,1],normal:[0,1,0],radius:5,strength:.7,symmetry:['x'],brush,grabDelta:[2,1,0],neighbors:Array.from({length:1000},(_,i)=>[(i+1)%1000])};
 applySculptBrushSample({...opts,positions:a,stroke:sa}); applySculptBrushSample({...opts,positions:b,stroke:sb,spatialIndex:index}); assert.deepEqual(a,b);
 }
 assert.ok(queries>=6); cancelSculptStroke(b,sb,index); assert.deepEqual(index.query([3,2,1],5),new SculptSpatialIndex(b,.5).query([3,2,1],5));
});

test('centers that coincide on enabled symmetry planes share candidate lookup but keep their brush frames',()=>{
 const a=Float32Array.from([-.3,.2,0,.3,.2,0,0,.4,0,-.3,-.2,0,.3,-.2,0,0,0,0]);
 const b=a.slice(),index=new SculptSpatialIndex(b,.4);
 let queries=0;const query=index.query.bind(index);
 index.query=(...args)=>{queries++;return query(...args);};
 const config={center:[0,0,0],normal:[0,0,1],symmetry:['x','y'],brush:'rake',
  radius:.8,strength:.35,grabDelta:[.05,.24,0]};
 applySculptBrushSample({...config,positions:a,stroke:beginSculptStroke('reference')});
 applySculptBrushSample({...config,positions:b,stroke:beginSculptStroke('indexed'),spatialIndex:index});
 assert.deepEqual(a,b);
 assert.equal(queries,1);
});
import { commitSculptStroke, applySculptHistoryEntry } from '../app/src/main/assets/js/sculpt-core.mjs';
test('indexed undo and redo keep query results current',()=>{
 const p=new Float32Array([0,0,0, 1,0,0, 2,0,0]); const index=new SculptSpatialIndex(p,.1), stroke=beginSculptStroke('mesh');
 applySculptBrushSample({positions:p,stroke,center:[0,0,0],normal:[0,1,0],radius:.5,strength:1,spatialIndex:index});
 const entry=commitSculptStroke(stroke,p); assert.deepEqual(index.query([0,1,0],.1),[0]);
 applySculptHistoryEntry(p,entry,'undo',index); assert.deepEqual(index.query([0,0,0],.1),[0]);
 applySculptHistoryEntry(p,entry,'redo',index); assert.deepEqual(index.query([0,1,0],.1),[0]);
});

import { readFileSync } from 'node:fs';
test('viewport acquires a cached index and passes it to brush and cancellation',()=>{
 const source=readFileSync(new URL('../app/src/main/assets/js/viewport.mjs',import.meta.url),'utf8');
 assert.match(source,/this\.sculptStroke\.spatialIndex = this\.sculptSpatialCache\.acquire/);
 assert.match(source,/spatialIndex: this\.sculptStroke\.spatialIndex/);
 assert.match(source,/cancelSculptStroke\(mesh\.geometry\.getAttribute\('position'\)\.array, this\.sculptStroke, this\.sculptStroke\.spatialIndex\)/);
});

test('construction avoids the dirty-update staging path',()=>{
 class Index extends SculptSpatialIndex { update(){throw Error('constructor must not stage every vertex');} }
 const index=new Index(new Float32Array([0,0,0,1,0,0]),1);
 assert.deepEqual(index.query([0,0,0],2),[0,1]);
});

import { SculptSpatialCache } from '../app/src/main/assets/js/sculpt-spatial.mjs';
test('cache reuses unchanged buffers and rebuilds after external version or buffer changes',()=>{
 const cache=new SculptSpatialCache(), attr={array:new Float32Array([0,0,0,2,0,0]),version:0};
 const first=cache.acquire(attr,1); assert.equal(cache.acquire(attr,1),first);
 attr.array[3]=.2; attr.version++; const second=cache.acquire(attr,1); assert.notEqual(second,first); assert.deepEqual(second.query([0,0,0],1),[0,1]);
 attr.array[3]=2; second.update([1]); attr.version++; cache.markCurrent(attr,second); assert.equal(cache.acquire(attr,1),second);
 attr.array=attr.array.slice(); assert.notEqual(cache.acquire(attr,1),second);
});

test('cache releases old geometry and refuses to bless multiple unseen version changes',()=>{
 const cache=new SculptSpatialCache(), a={array:new Float32Array([0,0,0,2,0,0]),version:0};
 const first=cache.acquire(a,1); a.array[3]=.2; a.version+=2; cache.markCurrent(a,first);
 const second=cache.acquire(a,1); assert.notEqual(second,first); assert.deepEqual(second.query([0,0,0],1),[0,1]);
 cache.clear(); assert.notEqual(cache.acquire(a,1),second);
});

test('local layer refit keeps a current brush index and never blesses skipped edits',()=>{
 const cache=new SculptSpatialCache(),attr={array:new Float32Array([0,0,0,3,0,0]),version:0};
 const first=cache.acquire(attr,1);
 attr.array[0]=2; attr.version++;
 cache.refit(attr,[0]);
 assert.equal(cache.acquire(attr,1),first);
 assert.deepEqual(first.query([2,0,0],.2),[0]);
 attr.array[3]=4;attr.version+=2;
 cache.refit(attr,[0]);
 assert.notEqual(cache.acquire(attr,1),first);
 assert.deepEqual(cache.entry.index.query([4,0,0],.2),[1]);
});
