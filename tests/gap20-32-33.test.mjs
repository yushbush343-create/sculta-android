import test from 'node:test';
import assert from 'node:assert/strict';
import {LatheGeometry,Vector2,Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {tessellateSculptRegion,createSculptTopologyDelta,applySculptTopologyDelta} from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
import {voxelQuadCage} from '../app/src/main/assets/js/voxel-quad-cage.mjs';
import {transferSkinWeights} from '../app/src/main/assets/js/region-transfer.mjs';

test('dense adaptive strokes keep UVs, color, face sets and masks, and undo back exactly',()=>{
 const N=40,position=[],uv=[],color=[],mask=[],index=[],sets=[];
 for(let y=0;y<=N;y++)for(let x=0;x<=N;x++){const u=x/N,v=y/N;position.push(u*2-1,v*2-1,0);uv.push(u,v);color.push(u,v,(u+v)/2);mask.push(u>.7?1:0);}
 for(let y=0;y<N;y++)for(let x=0;x<N;x++){const a=y*(N+1)+x,set=x<N/2?1:2;index.push(a,a+1,a+N+2,a,a+N+2,a+N+1);sets.push(set,set);}
 let mesh={positions:new Float32Array(position),indices:new Uint32Array(index),mask:new Float32Array(mask),colors:new Float32Array(color),uv:new Float32Array(uv),faceIds:new Uint8Array(sets)};
 const area=set=>mesh.faceIds.reduce((sum,id,f)=>{if(id!==set)return sum;const [a,b,c]=[0,1,2].map(k=>mesh.indices[f*3+k]*2),t=mesh.uv;return sum+((t[b]-t[a])*(t[c+1]-t[a+1])-(t[c]-t[a])*(t[b+1]-t[a+1]))/2;},0);
 const states=[mesh],deltas=[];let operations=0;
 for(let i=0;i<60;i++){
  const a=i*.21,result=tessellateSculptRegion(mesh,{center:[Math.cos(a)*.55,Math.sin(a*1.3)*.55,0],radius:.18,targetLength:i%3?.025:.07,maxOperations:8});
  if(!result.operations)continue;
  operations+=result.operations;deltas.push(createSculptTopologyDelta(mesh,result.mesh));mesh=result.mesh;states.push(mesh);
 }
 assert.ok(operations>300,'operations '+operations);
 for(let i=0;i<mesh.positions.length/3;i++)for(let k=0;k<2;k++){
  const want=(mesh.positions[i*3+k]+1)/2;
  assert.ok(Math.abs(mesh.uv[i*2+k]-want)<1e-6&&Math.abs(mesh.colors[i*3+k]-want)<1e-6);
 }
 assert.ok(Math.abs(area(1)-.5)<1e-4&&Math.abs(area(2)-.5)<1e-4,'the face set border does not move');
 assert.equal(mesh.mask.filter(v=>v===1).length,states[0].mask.filter(v=>v===1).length);
 for(let i=deltas.length;i--;)mesh=applySculptTopologyDelta(mesh,deltas[i],'before');
 for(const key of Object.keys(states[0]))assert.deepEqual(mesh[key],states[0][key],key);
});

test('a dense limb becomes a quad cage that bends like its source',()=>{
 const source=new LatheGeometry(Array.from({length:81},(_,i)=>{const a=i/80*Math.PI;return new Vector2(.3*Math.sin(a)**.4,-1.1*Math.cos(a));}),58);
 // Share the seam and the poles, as an imported solid would.
 const p=source.attributes.position,ids=new Map(),points=[],map=[],indices=[];
 for(let i=0;i<p.count;i++){const q=[p.getX(i),p.getY(i),p.getZ(i)],key=q.map(v=>Math.round(v*1e5)).join();if(!ids.has(key)){ids.set(key,points.length);points.push(q);}map.push(ids.get(key));}
 for(let i=0;i<source.index.count;i+=3){const t=[0,1,2].map(k=>map[source.index.getX(i+k)]);if(new Set(t).size===3)indices.push(...t);}
 source.setIndex(indices);source.setAttribute('position',new p.constructor(points.flat(),3));
 const cage=voxelQuadCage(source,{cells:24,surfaceFit:true}),skinIndices=new Uint16Array(points.length*4),skinWeights=new Float32Array(points.length*4);
 points.forEach(([,y],i)=>{const t=Math.min(1,Math.max(0,(y+.2)/.4)),w=t*t*(3-2*t);skinIndices[i*4]=1;skinWeights[i*4]=w;skinWeights[i*4+1]=1-w;});
 const skin=transferSkinWeights({positions:new Float32Array(points.flat()),indices:new Uint32Array(indices),skinIndices,skinWeights,boneCount:2},new Float32Array(cage.points.flat()),.2);
 const bend=(list,joints,weights)=>list.map((q,i)=>{let w=0;for(let k=0;k<4;k++)if(joints[i*4+k]===1)w+=weights[i*4+k];const v=new Vector3(...q);return v.clone().lerp(v.clone().applyAxisAngle(new Vector3(0,0,1),110*Math.PI/180),w);});
 const volume=(q,faces)=>faces.reduce((sum,f)=>{for(let k=2;k<f.length;k++)sum+=q[f[0]].dot(q[f[k-1]].clone().cross(q[f[k]]))/6;return sum;},0);
 const triangles=[];for(let i=0;i<indices.length;i+=3)triangles.push(indices.slice(i,i+3));
 const ratio=volume(bend(cage.points,skin.skinIndices,skin.skinWeights),cage.faces)/volume(bend(points,skinIndices,skinWeights),triangles);
 assert.ok(ratio>.95&&ratio<1.02,'volume when bent 110 degrees: '+ratio);
});
