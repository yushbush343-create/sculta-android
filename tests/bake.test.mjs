import test from 'node:test';
import assert from 'node:assert/strict';
import {Mesh,PlaneGeometry,SphereGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {capture,bake,pattern} from '../app/src/main/assets/js/bake.mjs';
const low=new Mesh(new PlaneGeometry());
const sample=(image,x=8,y=8)=>Array.from(image.slice((y*16+x)*4,(y*16+x)*4+4));
test('flat transfer, AO and curvature use linear map values',async()=>{
 const source=capture(low);
 for(const [mode,rgb] of [['normal',[128,128,255]],['ao',[255,255,255]],['curvature',[0,0,0]]]){
   assert.deepEqual(sample(await bake(source,low,16,mode)),[...rgb,255]);
 }
});
test('capture freezes high resolution relief and projects into low tangent frame',async()=>{
 const sculpt=new Mesh(new PlaneGeometry(1,1,24,24));
 const p=sculpt.geometry.attributes.position;
 for(let i=0;i<p.count;i++) p.setZ(i,.04*Math.sin(10*p.getX(i)));
 sculpt.geometry.computeVertexNormals();
 const high=capture(sculpt);
 sculpt.position.z=10;
 const image=await bake(high,low,16,'normal');
 assert.ok(sample(image)[0]<110);
 assert.ok(sample(image,3)[0]>145);
 await assert.rejects(bake(capture(sculpt),low,16,'normal'),/align/i);
});
test('curved and occluded surfaces differ from flat',async()=>{
 const sphere=new Mesh(new SphereGeometry(.5,24,16));
 sphere.position.z=-.48;
 assert.ok(sample(await bake(capture(sphere),new Mesh(new PlaneGeometry(.4,.4)),16,'curvature'))[0]>0);
 const ceiling=new PlaneGeometry(1,1).translate(0,0,.05);
 const g=new PlaneGeometry().toNonIndexed();
 const p=g.attributes.position;
 const both=new Float32Array([...p.array,...ceiling.toNonIndexed().attributes.position.array]);
 g.setAttribute('position',new p.constructor(both,3));
 g.deleteAttribute('normal');
 assert.ok(sample(await bake(capture(new Mesh(g)),low,16,'ao'))[0]<255);
});
test('procedural chain is reproducible, ordered, and bounded',()=>{
 const nodes=[{kind:'stripes',scale:3}];
 const recipe={nodes,low:'#000000',high:'#ffffff'};
 const a=pattern(recipe,16);
 assert.deepEqual(a,pattern(JSON.parse(JSON.stringify(recipe)),16));
 assert.notDeepEqual(a,pattern({...recipe,nodes:[...nodes,{kind:'invert',scale:1}]},16));
 assert.throws(()=>pattern({...recipe,nodes:Array(10).fill(nodes[0])},16));
});
test('bake extends two pixels into the UV gutter',async()=>{
 const mesh=new Mesh(new PlaneGeometry());
 const uv=mesh.geometry.attributes.uv;
 for(let i=0;i<uv.count;i++) uv.setXY(i,.25+uv.getX(i)*.5,.25+uv.getY(i)*.5);
 const result=await bake(capture(mesh),mesh,16,'normal');
 assert.equal(sample(result,2)[3],255);
 assert.equal(sample(result,1)[3],0);
});
