import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {loadWear,wearNeeds} from '../app/src/main/assets/js/human.mjs';
import {readWear} from './human-base.mjs';
import {createCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';
import {applySculptBrushSample,beginSculptStroke} from '../app/src/main/assets/js/sculpt-core.mjs';
import {SculptNormalCache} from '../app/src/main/assets/js/sculpt-normals.mjs';
import {firstCopies,joinedNormals,setSoftCopies} from '../app/src/main/assets/js/seams.mjs';
import {startLevels,subdivide,commitDetail,packLevels,unpackLevels} from '../app/src/main/assets/js/multires.mjs';

const spec=detail=>({bodyType:'average',heightMeters:1.75,surface:512,detail,skinColor:'#c18a62',hair:{seed:1,id:'hair-side'}});
async function skin(detail='game'){
  const s=spec(detail);await loadWear(wearNeeds(s),readWear);const m=createCharacter(s).meshes[0],g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(Float32Array.from(m.positions),3));g.setAttribute('normal',new T.BufferAttribute(Float32Array.from(m.normals),3));
  g.setAttribute('uv',new T.BufferAttribute(Float32Array.from(m.uvs),2));g.setIndex(new T.BufferAttribute(Uint32Array.from(m.indices),1));
  return g;
}
const at=(a,i)=>[a.getX(i),a.getY(i),a.getZ(i)];
// Points that UV seams split into copies.
function copies(g){
  const groups=new Map(),p=g.attributes.position;
  for(let i=0;i<p.count;i++){const k=at(p,i).join();if(!groups.has(k)) groups.set(k,[]);groups.get(k).push(i);}
  return [...groups.values()].filter(v=>v.length>1);
}
const apart=(g,groups)=>Math.max(...groups.map(ids=>Math.max(...ids.map(i=>Math.hypot(...at(g.attributes.position,i).map((v,k)=>v-at(g.attributes.position,ids[0])[k]))))));
const bent=(g,groups)=>Math.max(...groups.map(ids=>Math.max(...ids.map(i=>1-at(g.attributes.normal,i).reduce((s,v,k)=>s+v*at(g.attributes.normal,ids[0])[k],0)))));

test('smooth, relax and inflate move both sides of a UV seam together and keep the shading joined',async()=>{
  for(const brush of ['smooth','inflate']){
    const g=await skin(),groups=copies(g),mesh=new T.Mesh(g),view=Object.create(ScultaViewport.prototype);
    assert.ok(groups.length>300,'the skin has seams');assert.equal(apart(g,groups),0);
    const neighbors=view.getSculptNeighbors(mesh),stroke=beginSculptStroke(mesh.uuid),cache=new SculptNormalCache(),p=g.attributes.position,before=p.array.slice();
    // Rough up the skin first, so there is something to smooth.
    groups.forEach((ids,n)=>ids.forEach(i=>p.setZ(i,p.getZ(i)+.002*Math.sin(n*7))));
    for(const ids of groups.filter((_,n)=>n%12===0)){
      const moved=new Set();
      applySculptBrushSample({positions:p.array,stroke,center:at(p,ids[0]),normal:at(g.attributes.normal,ids[0]),radius:.06,strength:.8,brush,vertexNormals:g.attributes.normal.array,neighbors,geometryRadius:.9,onVertexMoved:v=>moved.add(v)});
      p.needsUpdate=true;cache.update(g,moved);
    }
    assert.notDeepEqual(p.array,before);
    assert.ok(apart(g,groups)<1e-7,`${brush} opened a seam by ${(apart(g,groups)*1000).toFixed(2)} mm`);
    assert.ok(bent(g,groups)<1e-6,`${brush} left a shading seam`);
  }
});

test('a light person takes two smooth levels without cracks, creases or lost UVs',async()=>{
  const g=await skin('light'),state=startLevels(g,undefined,{characterRest:true});
  subdivide(state,'smooth');subdivide(state,'smooth');
  const top=state.levels[2].geometry,groups=copies(top);
  assert.equal(top.index.count/3,3634*16);assert.ok(top.attributes.uv);
  assert.ok(groups.length>300&&bent(top,groups)<1e-6,'shading breaks at a seam');
  // The surface must be the one a body without any seam gets.
  const first=firstCopies(g.attributes.position.array),whole=new T.BufferGeometry();
  whole.setAttribute('position',g.attributes.position.clone());whole.setIndex(new T.BufferAttribute(g.index.array.map(v=>first[v]),1));
  const plain=startLevels(whole,undefined,{characterRest:true});subdivide(plain,'smooth');subdivide(plain,'smooth');
  const want=plain.levels[2].geometry,p=top.attributes.position,q=want.attributes.position,n=want.attributes.normal,ix=top.index.array,iy=want.index.array;let far=0,turned=0;
  assert.equal(ix.length,iy.length);
  for(let i=0;i<ix.length;i++){far=Math.max(far,Math.hypot(...at(p,ix[i]).map((v,k)=>v-at(q,iy[i])[k])));turned=Math.max(turned,1-at(top.attributes.normal,ix[i]).reduce((s,v,k)=>s+v*at(n,iy[i])[k],0));}
  assert.ok(far<1e-6&&turned<1e-5,`${far} m and ${turned} from the seamless body`);

  // Sculpt the middle level on a seam, save, reopen: same shape, same shading. Hard edges stay out of it.
  const mid=state.levels[1].geometry.attributes.position,ids=copies(state.levels[1].geometry)[40];ids.forEach(i=>mid.setZ(i,mid.getZ(i)+.004));joinedNormals(state.levels[1].geometry);commitDetail(state,1);
  const saved=JSON.parse(JSON.stringify(packLevels(state,{compactDetail:true}))),again=unpackLevels(saved,{characterRest:true});
  for(const k of [0,1,2]) for(const name of ['position','uv',...(k?['normal']:[])]) assert.deepEqual(again.levels[k].geometry.attributes[name].array,state.levels[k].geometry.attributes[name].array,name+' '+k);
  assert.ok(apart(again.levels[2].geometry,copies(again.levels[2].geometry))===0);
  assert.throws(()=>unpackLevels({...saved,seams:undefined},{characterRest:true}),/seam/);
  const pairs=new Uint32Array(new Uint8Array(Buffer.from(saved.seams,'base64')).buffer);pairs[1]=pairs[0]+1;
  assert.throws(()=>unpackLevels({...saved,seams:Buffer.from(pairs.buffer).toString('base64')},{characterRest:true}),/seams/);
  const box=new T.BoxGeometry(1,1,1),hard=startLevels(box);subdivide(hard,'smooth');
  assert.equal(packLevels(hard).seams,undefined);assert.deepEqual(new Set([...hard.levels[1].geometry.attributes.position.array].map(Math.abs)),new Set([0,.5]),'a box with hard edges stays a box');
});

test('levels saved before seams were joined reopen with the shape they had',async()=>{
  const g=await skin('game'),state=startLevels(g),position=g.attributes.position.array.slice();
  setSoftCopies(g,null);subdivide(state,'linear');
  const saved=JSON.parse(JSON.stringify(packLevels(state)));assert.equal(saved.version,1);assert.equal(saved.seams,undefined);
  const again=unpackLevels(saved);assert.deepEqual(again.levels[0].geometry.attributes.position.array,position);
  assert.deepEqual(again.levels[1].geometry.attributes.position.array,state.levels[1].geometry.attributes.position.array);
});
