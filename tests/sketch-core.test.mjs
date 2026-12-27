import test from 'node:test';
import assert from 'node:assert/strict';
import {SHAPE_KINDS,drawMesh,shapeMesh} from '../app/src/main/assets/js/sketch-core.mjs';

function measure({positions:p,normals,uv,indices:t}) {
  let volume=0;const low=[1e9,1e9,1e9],high=[-1e9,-1e9,-1e9],edges=new Map(),key=i=>[0,1,2].map(k=>Math.round(p[3*i+k]*1e6)).join();
  assert.ok(p.every(Number.isFinite)&&normals.length===p.length&&uv.length===p.length/3*2);
  p.forEach((x,i)=>{low[i%3]=Math.min(low[i%3],x);high[i%3]=Math.max(high[i%3],x);});
  for(let i=0;i<t.length;i+=3) for(let j=0;j<3;j++) {
    const [a,b,c]=[3*t[i],3*t[i+1],3*t[i+2]],u=key(t[i+j]),v=key(t[i+(j+1)%3]);
    volume+=p[a+j]*(p[b+(j+1)%3]*p[c+(j+2)%3]-p[b+(j+2)%3]*p[c+(j+1)%3])/6;
    if(u===v) continue;
    if(edges.get(v+'|'+u)) edges.set(v+'|'+u,edges.get(v+'|'+u)-1); else edges.set(u+'|'+v,(edges.get(u+'|'+v)??0)+1);
  }
  return {volume,low,high,open:[...edges.values()].filter(Boolean).length};
}
const near=(a,b,slack)=>assert.ok(Math.abs(a-b)<=slack,a+' is not '+b);

test('every extra shape is one closed solid of the asked size across its settings',()=>{
  for(const kind of SHAPE_KINDS) for(const thickness of [.05,.5,1]) for(const count of [undefined,kind==='gear'?60:9]) {
    const r=measure(shapeMesh({kind,thickness,count,size:2,seed:7}));
    assert.equal(r.open,0,kind+thickness+count); if(kind!=='grass') assert.ok(r.volume>0,kind); near(Math.max(...r.high.map((v,k)=>v-r.low[k])),2,1e-6); near(r.low[1],0,1e-9);
  }
  assert.deepEqual(shapeMesh({kind:'rock',seed:4}),shapeMesh({kind:'rock',seed:4})); assert.notDeepEqual(shapeMesh({kind:'rock',seed:4}).positions,shapeMesh({kind:'rock',seed:5}).positions);
  assert.throws(()=>shapeMesh({kind:'cube'}),/Choose/); assert.throws(()=>shapeMesh({kind:'gear',count:4}),/between 5 and 60/);
});
test('a body stroke has the volume of a capsule and melts with its neighbours',()=>{
  const one=measure(drawMesh({mode:'body',strokes:[[[0,0],[0,4]]],radius:1,detail:64})); assert.equal(one.open,0); near(one.volume,Math.PI*(4+4/3),.15);
  const ball=measure(drawMesh({mode:'body',strokes:[[[5,5,5,1]]],stay:true})); near(ball.volume,4/3*Math.PI,.05); near(ball.low[0],4,.02);
  const pair=b=>measure(drawMesh({mode:'body',strokes:[[[0,0,0,1]],[[1.8,0,0,1]]],blend:b})); assert.ok(pair(1).volume>pair(0).volume); assert.equal(pair(0).open,0);
  assert.throws(()=>drawMesh({mode:'body',strokes:[[[0,0],[0,100]]],radius:.2}),/too thin/);
});
test('pipes and solids are closed, either way round, and bad drawings are refused',()=>{
  const line=measure(drawMesh({strokes:[[[0,0],[0,5]]],radius:1})); near(line.volume,5*6*Math.sin(Math.PI/6),1e-3); assert.equal(line.open,0);
  for(const closed of [false,true]) { const r=measure(drawMesh({closed,strokes:[[[0,0,0],[2,1,2],[4,0,0],[2,-1,-2]]],radius:.2})); assert.equal(r.open,0); assert.ok(r.volume>0); }
  const L=[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]];
  for(const s of [L,[...L].reverse(),[...L,[0,0]]]) { const r=measure(drawMesh({mode:'solid',strokes:[s],depth:2})); near(r.volume,6,1e-3); assert.equal(r.open,0); }
  const arrow=measure(drawMesh({mode:'solid',strokes:[[[0,3],[2,1],[1,1],[1,0],[-1,0],[-1,1],[-2,1]]]})); assert.equal(arrow.open,0);
  for(const [wrong,words] of [[{mode:'solid',strokes:[[[0,0],[2,0],[2,2],[1,0],[0,2]]]},/crosses/],[{mode:'solid',strokes:[[[0,0],[1,1],[1,0],[0,1]]]},/crosses/],[{strokes:[[[0,0]]]},/bigger|dot/],[{strokes:[]},/Draw/],[{strokes:[[[0,NaN],[1,1]]]},/numbers/],[{strokes:[[[0,0,0,0],[1,1,0,0]]]},/radius/]]) assert.throws(()=>drawMesh(wrong),words);
});
