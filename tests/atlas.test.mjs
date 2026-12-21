import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {atlas,withUV,bakeColors} from '../app/src/main/assets/js/atlas.mjs';
import {overlaps} from '../app/src/main/assets/js/uv.mjs';
import {monster} from '../app/src/main/assets/js/monster.mjs';
import {blocky} from '../app/src/main/assets/js/blocky.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';

const parts=root=>root.children.filter(m=>m.isSkinnedMesh);
const crawler=(await monster({kind:'Crawler',size:100,bulk:100,detail:'game'})).root;
const hound=(await monster({kind:'Hound',size:100,bulk:100,detail:'game'})).root;
const brute=blocky({style:'Brute',scale:100}).root;
const at=(a,i)=>new T.Vector3().fromBufferAttribute(a,i);

test('rigged parts share one atlas without overlaps, flips or wasted space',()=>{
  for(const [root,limit,use] of [[crawler,350,.4],[hound,350,.4],[brute,300,.8]]){
    const {uvs,islands,coverage}=atlas(parts(root)),all=uvs.flatMap(u=>[...u]);
    assert.ok(all.every(v=>v>=0&&v<=1));
    assert.equal(overlaps(all),0,root.name);
    assert.ok(islands<=limit,`${root.name} ${islands} islands`);
    assert.ok(coverage>=use,`${root.name} covers ${coverage}`);
    for(let i=0;i<all.length;i+=6)
      assert.ok((all[i+2]-all[i])*(all[i+5]-all[i+1])-(all[i+3]-all[i+1])*(all[i+4]-all[i])<0,root.name+' mirrored or collapsed');
  }
});

test('texel density stays within a factor of two across every part',()=>{
  for(const root of [crawler,hound]){
    const meshes=parts(root),{uvs}=atlas(meshes),ratios=[];
    meshes.forEach((m,k)=>{
      const p=m.geometry.attributes.position,ix=m.geometry.index.array,u=uvs[k];
      for(let i=0;i<ix.length;i+=3){
        const area=at(p,ix[i+1]).sub(at(p,ix[i])).cross(at(p,ix[i+2]).sub(at(p,ix[i]))).length(),j=i*2;
        ratios.push(Math.sqrt(Math.abs((u[j+2]-u[j])*(u[j+5]-u[j+1])-(u[j+3]-u[j+1])*(u[j+4]-u[j]))/area));
      }
    });
    ratios.sort((a,b)=>a-b);
    assert.ok(ratios.at(-1)/ratios[0]<2,root.name+' '+ratios.at(-1)/ratios[0]);
  }
});

test('splitting seams keeps the shape, skin and normals of every corner',()=>{
  for(const m of parts(crawler)){
    const g=m.geometry,uv=atlas([m]).uvs[0],h=withUV(g,uv);
    assert.equal(h.index.count,g.index.count);
    assert.ok(h.attributes.position.count<g.index.count);
    for(let i=0;i<g.index.count;i++){
      const a=g.index.getX(i),b=h.index.getX(i);
      for(const key of Object.keys(g.attributes)) for(let c=0;c<g.attributes[key].itemSize;c++)
        if(key!=='uv') assert.equal(h.attributes[key].getComponent(b,c),g.attributes[key].getComponent(a,c),key);
      assert.ok(Math.abs(h.attributes.uv.getX(b)-uv[2*i])<1e-6&&Math.abs(h.attributes.uv.getY(b)-uv[2*i+1])<1e-6);
    }
  }
});

test('baked texture reproduces vertex colors and pads the gutters',()=>{
  const meshes=parts(crawler),{uvs}=atlas(meshes),size=512;
  const pixels=bakeColors(meshes.map((mesh,i)=>({mesh,uv:uvs[i]})),size);
  assert.equal(pixels.length,size*size*4);
  assert.ok(pixels.every((v,i)=>i%4!==3||v===255));
  const read=(u,v)=>{const i=4*(Math.min(size-1,Math.floor(v*size))*size+Math.min(size-1,Math.floor(u*size)));return new T.Color().setRGB(pixels[i]/255,pixels[i+1]/255,pixels[i+2]/255,T.SRGBColorSpace);};
  meshes.slice(0,2).forEach((m,k)=>{
    const c=m.geometry.attributes.color,ix=m.geometry.index.array,u=uvs[k];
    let error=0,count=0;
    for(let i=0;i<ix.length;i+=3){
      const mid=[0,1].map(q=>(u[2*i+q]+u[2*i+2+q]+u[2*i+4+q])/3),got=read(...mid);
      const want=[0,1,2].map(q=>(c.getComponent(ix[i],q)+c.getComponent(ix[i+1],q)+c.getComponent(ix[i+2],q))/3);
      error+=Math.abs(got.r-want[0])+Math.abs(got.g-want[1])+Math.abs(got.b-want[2]);count+=3;
    }
    assert.ok(error/count<.012,m.name+' '+error/count);
  });
});

test('an existing texture is carried onto the new layout',()=>{
  const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({color:'#ffffff'}));
  // Left half red, right half blue in the old map.
  const old={width:2,height:1,data:new Uint8ClampedArray([255,0,0,255,0,0,255,255])};
  const uv=atlas([mesh]).uvs[0],pixels=bakeColors([{mesh,uv,old}],256),g=mesh.geometry;
  for(let i=0;i<g.index.count;i+=3){
    const mean=q=>[0,1].map(c=>(q(i,c)+q(i+1,c)+q(i+2,c))/3);
    const [u,v]=mean((k,c)=>uv[2*k+c]),[s]=mean((k,c)=>g.attributes.uv.getComponent(g.index.getX(k),c));
    const p=4*(Math.floor(v*256)*256+Math.floor(u*256));
    assert.deepEqual([...pixels.slice(p,p+3)],s<.5?[255,0,0]:[0,0,255]);
  }
});

test('Studio preflight stops warning about missing UVs',()=>{
  const meshes=parts(hound),{uvs}=atlas(meshes),before=meshes.map(m=>m.geometry);
  meshes.forEach((m,i)=>{m.geometry=withUV(m.geometry,uvs[i]);});
  const r=preflight({modelRoot:hound,animationTracks:new Map(),riggedMeshes:new Map()},'roblox');
  meshes.forEach((m,i)=>{m.geometry=before[i];});
  assert.deepEqual(r.errors,[]);
  assert.deepEqual(r.warnings.filter(w=>/UV|open boundary|manifold/.test(w)),[]);
});

test('bad input is refused',()=>{
  assert.throws(()=>atlas([]));
  assert.throws(()=>bakeColors([],100));
  const flat=new T.BufferGeometry();
  flat.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,2,0,0],3));flat.setIndex([0,1,2]);
  assert.throws(()=>atlas([new T.Mesh(flat)]),/zero-area/);
});
