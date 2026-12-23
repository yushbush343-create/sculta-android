import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject,parseProject,packProject,unpackProject,serializeProject} from '../app/src/main/assets/js/project-core.mjs';
import {compileAnimationTrack} from '../app/src/main/assets/js/animation-core.mjs';
import {packTrack,unpackTrack} from '../app/src/main/assets/js/rig-key-pack.mjs';

const scene=new Uint8Array([0x67,0x6c,0x54,0x46]);
const rest={position:[0,.1,0],quaternion:[0,0,0,1],scale:[1,1,1]};
function take(count,frames){
  const bones=Array.from({length:count},(_,i)=>({id:'b'+i,name:'Bone '+i,parentId:i?'b'+(i-1):null,restTransform:rest}));
  const tracks=bones.map((b,i)=>({objectId:b.id,keyframes:Array.from({length:frames},(_,f)=>{
    const t=f/30,a=Math.sin(t*1.7+i)*.6,c=Math.cos(t*.9+i*.3)*.4;
    const q=[Math.sin(a/2)*.8,Math.sin(c/2)*.5,Math.sin(a*c/2),Math.cos(a/2)],l=Math.hypot(...q);
    return {time:t,transform:{position:i?[0,.1,0]:[Math.sin(t)*2,1+Math.sin(t*4)*.05,t*.7],quaternion:q.map(v=>v/l),scale:[1,1,1]}};
  })}));
  return createProject({name:'Take',script:'x',rigs:[{meshObjectId:'m',bones,tracks}]},{now:'2026-01-01T00:00:00Z',id:'p'});
}
const metadata=file=>JSON.parse(new TextDecoder().decode(file.subarray(16,16+new DataView(file.buffer).getUint32(4,true))));
const angle=(a,b)=>{const s=a.reduce((n,v,i)=>n+v*b[i],0)<0?-1:1;return 4*Math.asin(Math.min(1,Math.hypot(...a.map((v,i)=>v-s*b[i]))/2));};

test('a 60 bone, 60 s take packs below 10 MiB and reopens within tolerance',t=>{
  const project=take(60,1801),file=packProject(project,scene);
  t.diagnostic((file.length/1048576).toFixed(2)+' MiB');
  assert.ok(file.length<10*1048576,String(file.length));
  const back=unpackProject(file).project;
  for(const [i,track] of project.rigs[0].tracks.entries()){
    const got=back.rigs[0].tracks[i];
    assert.equal(got.keyframes.length,track.keyframes.length);
    for(const [k,key] of track.keyframes.entries()){
      assert.equal(got.keyframes[k].time,key.time);
      for(const name of ['position','quaternion','scale'])
        key.transform[name].forEach((v,c)=>assert.ok(Math.abs(v-got.keyframes[k].transform[name][c])<=1e-8,name));
    }
    if(i%10)continue;
    const a=compileAnimationTrack(track),b=compileAnimationTrack(got);
    for(let time=.0171;time<60;time+=.737){
      const x=a(time),y=b(time);
      assert.ok(angle(x.quaternion,y.quaternion)<=1e-6);
      for(const name of ['position','scale']) x[name].forEach((v,c)=>assert.ok(Math.abs(v-y[name][c])<=1e-6));
    }
  }
  assert.deepEqual(packProject(back,scene),file);
});

test('ease, step, constant and single-key tracks survive exactly',()=>{
  for(const track of [
    {objectId:'a',step:true,keyframes:[{time:0,ease:[.1,.2,.3,.4],transform:rest},{time:1/3,transform:rest}]},
    {objectId:'a',keyframes:[{time:2.5,transform:{position:[1,2,3],quaternion:[0,0,0,1],scale:[1,1,1]}}]},
    {objectId:'a',keyframes:[]}
  ]) assert.deepEqual(unpackTrack(JSON.parse(JSON.stringify(packTrack(track)))),track);
});

test('projects saved with one object per key load unchanged',()=>{
  const project=take(2,4),text=serializeProject(project);
  assert.ok(Array.isArray(JSON.parse(text).rigs[0].tracks[0].keyframes));
  assert.deepEqual(parseProject(text),project);
  const meta=new TextEncoder().encode(JSON.stringify(project)),file=new Uint8Array(16+meta.length+scene.length),view=new DataView(file.buffer);
  view.setUint32(0,0x35504353,true);view.setUint32(4,meta.length,true);view.setUint32(8,scene.length,true);
  file.set(meta,16);file.set(scene,16+meta.length);
  let hash=2166136261;for(let i=16;i<file.length;i++)hash=Math.imul(hash^file[i],16777619);
  view.setUint32(12,hash>>>0,true);
  assert.deepEqual(unpackProject(file).project,project);
});

test('packed keys are not an array, so an older build refuses them instead of dropping motion',()=>{
  const keys=metadata(packProject(take(1,3),scene)).rigs[0].tracks[0].keyframes;
  assert.ok(keys&&!Array.isArray(keys)&&typeof keys==='object');
});

test('damaged packed keys are rejected',()=>{
  const good=packTrack(take(1,3).rigs[0].tracks[0]).keyframes;
  for(const bad of [{...good,packed:2},{...good,time:'x'},{...good,quaternion:good.quaternion.slice(1)},
    {...good,position:undefined},{...good,ease:{3:[0,0,1,1]}},{...good,time:Array(10001).fill(0)}])
    assert.throws(()=>unpackTrack({objectId:'a',keyframes:bad}));
});
