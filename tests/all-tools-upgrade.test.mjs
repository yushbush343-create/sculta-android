import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.core.js';
import {createModifier,evaluateModifierStack as run,restoreModifiers} from '../app/src/main/assets/js/modifier-core.mjs';
import {deformDefaults} from '../app/src/main/assets/js/deform-modifiers.mjs';
import {SCULPT_FALLOFFS,falloffWeight} from '../app/src/main/assets/js/sculpt-core.mjs';
import {EASING,ease} from '../app/src/main/assets/js/cinematic.mjs';
import {validatePaint} from '../app/src/main/assets/js/uv.mjs';

const data=g=>({positions:Array.from(g.attributes.position.array),indices:Array.from(g.index.array),uv:Array.from(g.attributes.uv.array)});
const box=data(new BoxGeometry(2,4,2).translate(5,0,0));
const mod=(type,params={})=>({...createModifier(type,type),...params});
function measure({positions:p,indices:t}) {
  let volume=0;const min=[1e9,1e9,1e9],max=[-1e9,-1e9,-1e9],edges=new Map(),key=i=>[0,1,2].map(k=>Math.round(p[3*i+k]*1e4)).join();
  p.forEach((x,i)=>{min[i%3]=Math.min(min[i%3],x);max[i%3]=Math.max(max[i%3],x);});
  for(let i=0;i<t.length;i+=3) {
    const [a,b,c]=[t[i]*3,t[i+1]*3,t[i+2]*3];
    for(let j=0;j<3;j++) {
      volume+=p[a+j]*(p[b+(j+1)%3]*p[c+(j+2)%3]-p[b+(j+2)%3]*p[c+(j+1)%3])/6;
      const u=key(t[i+j]),v=key(t[i+(j+1)%3]),back=v+'|'+u;
      if(edges.get(back)) edges.set(back,edges.get(back)-1); else edges.set(u+'|'+v,(edges.get(u+'|'+v)??0)+1);
    }
  }
  return {volume,size:min.map((x,k)=>max[k]-x),min,max,open:[...edges.values()].filter(Boolean).length};
}

test('every shape modifier keeps a box closed, right way out and textured',()=>{
  for(const type of Object.keys(deformDefaults)) {
    const m=run(box,[mod(type)]),r=measure(m);
    assert.equal(r.open,0,type); assert.ok(r.volume>0,type+' '+r.volume);
    assert.equal(m.uv.length,m.positions.length/3*2,type);
    assert.deepEqual(restoreModifiers({...box,stack:[mod(type)]}).stack,[mod(type)]);
  }
});
test('shape modifiers do what their name says',()=>{
  const near=(a,b,e=.03)=>assert.ok(Math.abs(a-b)<e*Math.abs(b),a+' vs '+b);
  near(measure(run(box,[mod('twist',{angle:360})])).volume,16);
  const bent=measure(run(box,[mod('bend',{angle:180})])); near(bent.volume,16); assert.ok(Math.abs(bent.size[1]-4.546)<.05,String(bent.size)); // outer radius 4/pi+1, both sides
  near(measure(run(box,[mod('taper',{amount:-.5})])).volume,16*7/12);
  near(measure(run(box,[mod('spherify',{strength:1})])).volume,4/3*Math.PI*8,.05);
  assert.ok(Math.abs(measure(run(box,[mod('ring')])).volume-96)<.01);
  assert.equal(run(box,[mod('wireframe')]).indices.length/3,144); // 12 box edges, no diagonals
  assert.deepEqual(run(box,[mod('noise')]).positions,run(box,[mod('noise')]).positions);
  assert.notDeepEqual(run(box,[mod('noise')]).positions,run(box,[mod('noise',{seed:2})]).positions);
  for(const bad of [{type:'twist',angle:NaN},{type:'twist',axis:'w'},{type:'taper',amount:-1},{type:'ring',count:2.5},{type:'wireframe',thickness:0}])
    assert.throws(()=>run(box,[mod(bad.type,bad)]));
  assert.doesNotThrow(()=>run(data(new PlaneGeometry(2,2)),[mod('twist',{axis:'z'}),mod('bend',{angle:0})]));
});
test('new brush edges, camera easings and blend modes stay in range',()=>{
  for(const name of SCULPT_FALLOFFS) for(let e=0;e<=1;e+=.05) { const w=falloffWeight(name,e); assert.ok(w>=0&&w<=1,name); }
  for(const name of EASING) { let last=ease(name,0); assert.equal(last,0); for(let u=.01;u<1;u+=.01) { const x=ease(name,u); assert.ok(x>=0&&x<=1.000001&&Math.abs(x-last)<.08,name+u); last=x; } }
  assert.throws(()=>validatePaint({layers:[{blend:'nope'}]}),/blend mode/);
});
