import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {sampleBSDF} from '../app/src/main/assets/js/pathtrace-material.mjs';
import {PathTraceSession} from '../app/src/main/assets/js/pathtrace-core.mjs';
import {snapshotTraceScene} from '../app/src/main/assets/js/pathtrace-scene.mjs';
import {evaluateCompositor} from '../app/src/main/assets/js/render-compositor.mjs';
import {evaluateGraph,collapseToSubgraph,normalizeGraph} from '../app/src/main/assets/js/pg-runtime.mjs';
import {registry} from '../app/src/main/assets/js/pg-registry.mjs';

const random=seed=>()=>((seed=Math.imul(1664525,seed)+1013904223|0)>>>0)/4294967296;
const W=64,image=pixel=>{const out=new Float32Array(W*W*4);for(let y=0;y<W;y++)for(let x=0;x<W;x++)out.set(pixel(x,y),(y*W+x)*4);return out;};
const compose=(type,params,beauty)=>evaluateCompositor({version:1,nodes:[{id:'in',type:'pass',params:{pass:'beauty'}},{id:'out',type,inputs:{image:'in'},params}],output:'out'},{width:W,height:W,passes:{beauty}});

test('white metal keeps the light it gets at every roughness and angle',()=>{
 for(const roughness of [.1,.5,1])for(const c of [1,.4]){
  const rng=random(7);let sum=0;
  for(let i=0;i<20000;i++)sum+=sampleBSDF({baseColor:[1,1,1],metalness:1,roughness},[0,0,1],[Math.sqrt(1-c*c),0,c],rng)?.weight[0]??0;
  assert.ok(Math.abs(sum/20000-1)<.04,roughness+' at '+c+': '+sum/20000);
 }
});
test('light through a solid of colored glass takes its color once',()=>{
 let through=[1,1,1];
 for(const hit of [{frontFace:true},{frontFace:false}]){
  let step;const rng=random(3);do step=sampleBSDF({baseColor:[1,.25,0],transmission:1,roughness:0},[0,0,1],[0,0,1],rng,hit);while(!step?.transmission);
  through=through.map((v,i)=>v*step.weight[i]);
 }
 assert.ok(Math.abs(through[0]-1)<1e-6&&Math.abs(through[1]-.25)<1e-6&&through[2]===0,through.join());
});
test('light scattering under skin does not dim its highlight',()=>{
 const shine=subsurface=>{
  const s=new PathTraceSession({triangles:[{positions:[-5,-5,0,5,-5,0,0,5,0],material:0,objectId:1}],materials:[{baseColor:[0,0,0],roughness:.25,metalness:0,subsurface,subsurfaceColor:[1,.5,.35],subsurfaceRadius:.02}],lights:[{type:'directional',direction:[0,0,1],color:[3,3,3]}],environment:[0,0,0],camera:{position:[0,0,2],forward:[0,0,-1],up:[0,1,0],fov:10}},{width:4,height:4,seed:1,maxDepth:1});
  s.renderPass({samples:64});return s.result().beauty[(2*4+2)*4];
 };
 const plain=shine(0);assert.ok(plain>.1&&shine(1)>=plain*.98,plain+' '+shine(1));
});
test('an object keeps its mask number while another one is hidden',()=>{
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(),mesh=name=>{const m=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());m.name=name;scene.add(m);return m;};
 const first=mesh('first');mesh('second');scene.updateMatrixWorld(true);
 const id=()=>snapshotTraceScene(scene,camera).triangles.find(t=>t.name==='second').objectId,before=id();
 first.visible=false;assert.equal(id(),before);
});
test('glow keeps growing past strength 1 on a solid picture',()=>{
 const spot=image((x,y)=>x>28&&x<36&&y>28&&y<36?[4,4,4,1]:[0,0,0,1]),at=strength=>compose('glow',{radius:8,threshold:1,strength},spot)[(32*W+40)*4];
 assert.ok(Math.abs(at(4)/at(1)-4)<1e-3);
});
test('a shrunken picture keeps the light of a thin line and stays sharp-edged in alpha',()=>{
 const small=compose('transform',{scale:.25},image(x=>x===20?[1,1,1,1]:[0,0,0,1]));let sum=0;
 for(let x=0;x<W;x++)sum+=small[(32*W+x)*4];
 assert.ok(Math.abs(sum-.25)<.01,'light '+sum);
 let alpha=0;for(let i=3;i<small.length;i+=4)alpha+=small[i];
 assert.ok(Math.abs(alpha-(W/4)**2)<1,'area '+alpha);
});
test('modules inside modules, saved, give the same water as the plain graph',()=>{
 const node=(id,type,params={})=>({id,type,params}),edge=(a,b)=>({from:[a,'heightfield'],to:[b,'heightfield']});
 const graph={version:1,seed:5,nodes:[node('h','terrainHeightfield',{width:33,height:33}),node('w','terrainHydraulic',{steps:20}),node('m','terrainMesh',{simulationWater:true})],edges:[edge('h','w'),edge('w','m')],output:['m','geometry']};
 const inner=collapseToSubgraph(graph,['w','m'],'inner',registry),call=inner.nodes.find(n=>n.type==='module.inner').id;
 const outer=collapseToSubgraph(inner,['h',call],'outer',registry);
 assert.deepEqual(evaluateGraph(normalizeGraph(JSON.stringify(outer),registry),registry),evaluateGraph(graph,registry));
});
