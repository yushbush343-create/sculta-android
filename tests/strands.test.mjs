// Grown hair: roots, lengths, brushes, replay and how it rides on the skin.
import test from 'node:test';
import assert from 'node:assert/strict';
import {file,readWear} from './human-base.mjs';
import {loadHuman,loadWear,wearNeeds,boneNames,faceRig,humanExpressions} from '../app/src/main/assets/js/human.mjs';
import {createCharacter,rigCharacter,animateCharacter,saveCharacter,openCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {TOOLS,applyStroke,hairCards} from '../app/src/main/assets/js/strands.mjs';
import {recipe} from '../app/src/main/assets/js/character-recipe.mjs';

await loadHuman(file);
const make=async(groom={},more={})=>{
  const spec={name:'Person',base:'human',bodyType:'average',detail:'game',surface:512,rig:'full',heightMeters:1.75,...more,hair:{seed:1,id:'strands',...more.hair},groom};
  await loadWear(wearNeeds(spec),async id=>readWear(id));
  return createCharacter(spec);
};
const part=(c,name)=>c.meshes.find(m=>m.name===name),of=(c,region)=>c.strands.strands.filter(s=>s.region===region);
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),size=a=>Math.hypot(...a),point=(s,k)=>[...s.points.subarray(3*k,3*k+3)];
const length=s=>{let l=0;for(let k=1;k<s.points.length/3;k++) l+=size(sub(point(s,k),point(s,k-1)));return l;};
const all={beard:1,moustache:1,sideburns:1,arms:.6,legs:.6,beardLength:.03};

test('every hair starts on the skin of its region, and more density only adds hairs',async()=>{
  const c=await make({density:1,...all}),{ground}=c.strands;
  for(const s of c.strands.strands){
    const at=[0,1,2].map(c=>s.pins.reduce((sum,v,k)=>sum+ground.points[3*v+c]*s.share[k],0));
    assert.ok(size(sub(at,point(s,0)))<1e-6,s.region+' root is off the skin');
    assert.ok(s.pins.some(v=>ground.regions[s.region][v]>.02),s.region+' root is outside its region');
  }
  const thin=of(await make({density:.4}),'scalp'),full=of(c,'scalp');
  assert.ok(thin.length>.38*full.length&&thin.length<.42*full.length,`${thin.length} of ${full.length}`);
  thin.forEach((s,i)=>assert.deepEqual(s.points,full[i].points));
  assert.notDeepEqual(of(await make({density:1},{hair:{seed:2}}),'scalp')[0].pins,full[0].pins);
  // Follicles keep their distance, so no bald gaps open between them.
  const roots=full.map(s=>point(s,0)),near=roots.map((a,i)=>Math.min(...roots.filter((_,j)=>j!==i).map(b=>size(sub(a,b))))),mean=near.reduce((a,b)=>a+b)/near.length;
  assert.ok(Math.min(...near)>.3*mean,'two roots share a spot');
});

test('hair has the asked length and rests on the head, neck, shoulders and clothes',async()=>{
  for(const [groom,more] of [[{length:.03}],[{length:.12,style:'side'}],[{length:.4,style:'middle',curl:.6,wave:.7}],[{length:.35,style:'back'},{wear:[{id:'jacket'}]}],[{length:.3},{bodyType:'heavy',build:{figure:.8}}],[{length:.05,style:'up'}],[{length:.12,...all},{bodyType:'child'}]]){
    const c=await make(groom,more),name=JSON.stringify([groom,more]);let deep=0,points=0;
    for(const s of c.strands.strands){
      assert.ok(s.points.every(Number.isFinite),name);
      for(let k=1;k<s.points.length/3;k++){points++;if(c.strands.gap(...point(s,k))<-.002) deep++;}
    }
    const lengths=of(c,'scalp').map(length).sort((a,b)=>a-b);
    assert.ok(Math.abs(lengths[Math.floor(lengths.length/2)]/groom.length-1)<.16,`${name}: median ${lengths[Math.floor(lengths.length/2)]}`);
    assert.ok(deep/points<.004,`${name}: ${deep} of ${points} points in the body`);
  }
});

test('cards stay inside the Roblox limits at every detail level and keep one picture',async()=>{
  let last=Infinity;
  for(const detail of ['high','game','light','far']){
    const c=await make({density:1,length:.4,...all},{detail}),hair=part(c,'Hair');
    for(const name of ['Hair','Beard','Body_hair']){
      const m=part(c,name);if(!m){assert.equal(detail,'far');continue;}
      assert.ok(m.indices.length/3<=20000&&m.positions.length/3<65536,name+' is too large');
      assert.equal(m.texture.id,'hair-strands');assert.equal(m.influences.length,m.positions.length/3);
      for(const {weights} of m.influences) assert.ok(Math.abs(weights.reduce((a,b)=>a+b)-1)<1e-6);
      assert.ok(m.uvs.every(v=>v>=0&&v<=1));
    }
    assert.ok(hair.indices.length<last);last=hair.indices.length;
  }
});

// One stroke in head heights from the middle of the skull.
const start=(c,k,way)=>{const {strands,center,headH}=c.strands,far=s=>dot(sub(point(s,0),center),way),s=strands.filter(s=>s.region==='scalp').sort((a,b)=>far(b)-far(a))[0];return sub(point(s,k),center).map(v=>v/headH);};
const front=[.5,.75,.5],top=[.05,1,.1];
const stroke=(tool,path,{size=.25,power=1}={})=>({tool,size,power,path:path.flat()});
const copy=c=>c.strands.strands.map(s=>({...s,points:s.points.slice()}));

test('each brush does what its name says and leaves hair outside the brush alone',async()=>{
  const groom={length:.14,density:.6,style:'middle'},c=await make(groom),at=start(c,4,front),{center,headH}=c.strands;
  const run=(tool,path,more)=>{const next={...c.strands,strands:copy(c)};applyStroke(next,stroke(tool,path,more));return next.strands;};
  const near=(list,p,r=.2)=>list.map((s,i)=>i).filter(i=>c.strands.strands[i].region==='scalp'&&size(sub(point(c.strands.strands[i],4),p.map((v,k)=>center[k]+v*headH)))<r*headH);
  const mean=(list,ids,f)=>ids.reduce((s,i)=>s+f(list[i],i),0)/ids.length,before=c.strands.strands,ids=near(before,at,.15),back=[at,at.map((v,i)=>v-(i===2?.15:0))];
  assert.ok(ids.length>3);
  const z=s=>point(s,4)[2],moved=run('comb',back);
  assert.ok(mean(moved,ids,(s,i)=>z(before[i])-z(s))>.05*headH,'comb');
  assert.ok(moved.filter((s,i)=>s.points.some((v,k)=>v!==before[i].points[k])).length<.7*before.length);
  for(const [i,s] of moved.entries()) if(!ids.includes(i)&&size(sub(point(s,0),center.map((v,k)=>v+at[k]*headH)))>1.6*headH) assert.deepEqual(s.points,before[i].points);
  const along=(s,k=4)=>{const d=sub(point(s,k),point(s,k-1));return -d[2]/size(d);};
  assert.ok(mean(run('brush',back),ids,(s,i)=>along(s)-along(before[i]))>.2,'brush');
  assert.ok(mean(run('cut',[at]),ids,(s,i)=>length(s)/length(before[i]))<.75,'cut');
  assert.ok(mean(run('lengthen',[at,at]),ids,(s,i)=>length(s)/length(before[i]))>1.12,'lengthen');
  assert.ok(mean(run('lengthen',[at,at],{power:-1}),ids,(s,i)=>length(s)/length(before[i]))<.9,'shorten');
  assert.ok(mean(run('curl',[at,at,at,at]),ids,s=>s.curl)>.3,'curl');
  const spread=list=>{const m=[0,1,2].map(k=>mean(list,ids,s=>point(s,6)[k]));return mean(list,ids,s=>size(sub(point(s,6),m)));};
  assert.ok(spread(run('clump',[at,at,at]))<.75*spread(before),'clump');
  const rough=list=>{const m=[0,1,2].map(k=>mean(list,ids,s=>sub(point(s,4),point(s,3))[k]/size(sub(point(s,4),point(s,3)))));return mean(list,ids,s=>{const d=sub(point(s,4),point(s,3)),l=size(d);return size(sub(d.map(v=>v/l),m));});};
  assert.ok(rough(run('smooth',[at,at,at]))<.85*rough(before),'smooth');
  const root=start(c,0,top),here=before.map((s,i)=>i).filter(i=>before[i].region==='scalp'&&size(sub(point(before[i],0),root.map((v,k)=>center[k]+v*headH)))<.12*headH);
  assert.ok(here.every(i=>run('mask',[root])[i].hidden)&&!run('mask',[root]).every(s=>s.hidden),'mask');
  const thin=run('density',[root,root,root],{power:-1});assert.ok(mean(thin,here,s=>s.amount)<.6,'density');
  const line=[[root[0]-.15,root[1],root[2]],[root[0]+.15,root[1],root[2]]],parted=run('part',line,{size:.2}),heads=i=>point(before[i],0)[2]-(center[2]+root[2]*headH);
  const go=(list,i)=>{const d=sub(point(list[i],3),point(list[i],0));return d[2]/size(d);};
  const ahead=here.filter(i=>heads(i)>.02*headH),behind=here.filter(i=>heads(i)<-.02*headH);
  assert.ok(ahead.length&&behind.length&&mean(parted,ahead,(s,i)=>go(parted,i)-go(before,i))>.15&&mean(parted,behind,(s,i)=>go(parted,i)-go(before,i))<-.15,'part');
  const turned=run('direction',[root,[root[0],root[1],root[2]+.2]]);assert.ok(mean(turned,here,(s,i)=>go(turned,i))>mean(before,here,(s,i)=>go(before,i))+.2,'direction');
  const pulled=run('guide',[at,at.map((v,i)=>v+(i===2?.12:0))]),changed=pulled.filter((s,i)=>s.points.some((v,k)=>v!==before[i].points[k]));
  assert.equal(changed.length,1,'guide');
  assert.equal(TOOLS.length,12);
});

test('strokes replay exactly: live, from the recipe, and after saving and reopening',async()=>{
  const groom={length:.16,density:.5,style:'side',beard:.7,beardLength:.05},live=await make(groom),strokes=[];
  let r=7;const random=()=>(r=(r*16807)%2147483647)/2147483647,scalp=of(live,'scalp');
  for(let i=0;i<40;i++){
    const from=sub(point(scalp[Math.floor(random()*scalp.length)],1+Math.floor(random()*8)),live.strands.center).map(v=>v/live.strands.headH),path=[from];
    for(let k=0;k<5;k++) path.push(path.at(-1).map(v=>v+.06*(random()-.5)));
    const s=stroke(TOOLS[i%TOOLS.length],path.map(p=>p.map(v=>Math.round(v*1e4)/1e4)),{size:.12+.2*random(),power:i%5?1:-.6});
    strokes.push(s);applyStroke(live.strands,s);
  }
  const replay=await make({...groom,strokes}),same=(a,b)=>a.strands.strands.forEach((s,i)=>{const o=b.strands.strands[i];assert.deepEqual([s.points,s.curl,s.amount,s.hidden],[o.points,o.curl,o.amount,o.hidden]);});
  same(live,replay);
  assert.deepEqual(hairCards(live.strands).Hair.positions,part(replay,'Hair').positions);
  // Undo is one stroke less.
  const undone=await make({...groom,strokes:strokes.slice(0,-1)}),again=await make({...groom,strokes:strokes.slice(0,-1)});same(undone,again);applyStroke(undone.strands,strokes.at(-1));same(undone,live);
  // The recipe is plain data, and the saved character keeps the very same cards.
  const saved=JSON.parse(JSON.stringify(recipe(replay.spec,'wave')));assert.deepEqual(saved.spec.groom.strokes,strokes);same(await make(saved.spec.groom),replay);
  const character=openCharacter(saveCharacter(animateCharacter(rigCharacter(replay))));
  for(const name of ['Hair','Beard']) assert.deepEqual(part(character,name).positions,part(replay,name).positions);
  // The groom is the same at another detail level, only drawn with fewer cards.
  const light=await make({...groom,strokes},{detail:'light'}),a=of(light,'scalp'),b=of(replay,'scalp');assert.ok(a.length<b.length);a.forEach((s,i)=>assert.deepEqual(s.pins,b[i].pins));
});

test('bad settings and strokes are refused',async()=>{
  const at=[0,.4,.2],good=stroke('comb',[at]);
  for(const bad of [{...good,tool:'melt'},{...good,size:0},{...good,size:3},{...good,power:2},{...good,path:[1,2]},{...good,path:[1,2,NaN]},{...good,path:Array(300).fill(0)}]){
    await assert.rejects(make({strokes:[bad]}));assert.throws(()=>recipe({hair:{seed:1},groom:{strokes:[bad]}},'wave'));
  }
  await assert.rejects(make({strokes:Array(201).fill(good)}));await assert.rejects(make({length:3}));await assert.rejects(make({density:-1}));await assert.rejects(make({style:'mullet!'}));
});

test('beard and body hair ride on the skin they grow from',async()=>{
  const c=await make({...all,length:.1}),names=boneNames('full'),{ground}=c.strands;
  const beard=part(c,'Beard'),jaw=names.indexOf('jaw'),low=beard.influences.filter(i=>i.boneIndices.some((b,k)=>b===jaw&&i.weights[k]>.5));
  assert.ok(low.length>.25*beard.influences.length,'the beard ignores the jaw');
  // Every corner of a card carries the weights of its root, so a card never stretches.
  for(const m of [beard,part(c,'Body_hair')]) for(let i=0;i<m.indices.length;i+=3){
    const [a,b,d]=m.indices.subarray(i,i+3);
    for(const v of [b,d]) assert.deepEqual([m.pins.subarray(3*v,3*v+3),m.influences[v]],[m.pins.subarray(3*a,3*a+3),m.influences[a]]);
  }
  assert.ok(part(c,'Hair').influences.every(i=>i.boneIndices[0]===names.indexOf('head')&&i.weights[0]===1));
  // Opening the jaw takes every card along with the skin under its root and turns it stiffly, on shapes and on face bones.
  const mix=[{JawDrop:.8}],high=await make({},{detail:'high'}),row=new Map([...high.meshes[0].rows].map((id,i)=>[id,i])),[skin]=humanExpressions(high.spec,mix).Body,[moved]=humanExpressions(c.spec,mix,beard).Beard,q=beard.positions;
  assert.equal(moved.length,q.length);let most=0,v=0;
  const gap=(a,b,d)=>Math.hypot(...[0,1,2].map(k=>q[3*a+k]-q[3*b+k]+(d?d[3*a+k]-d[3*b+k]:0)));
  for(let i=0;i<beard.roots.length;i+=6){
    const [rows,a,b,d,wa,wb]=beard.roots.slice(i,i+6),want=[0,1,2].map(k=>wa*skin[3*row.get(a)+k]+wb*skin[3*row.get(b)+k]+(1-wa-wb)*skin[3*row.get(d)+k]);
    assert.ok(size(want.map((x,k)=>x-(moved[3*v+k]+moved[3*v+3+k])/2))<.0012,'a card leaves its root');
    assert.ok(Math.abs(gap(v,v+2*rows-1,moved)/gap(v,v+2*rows-1)-1)<.03,'a card is stretched');
    v+=2*rows;most=Math.max(most,size(want));
  }
  assert.ok(most>.01,'the jaw does not open');
  assert.equal(faceRig(c.spec,mix,beard.roots).rows.Beard.length,beard.influences.length);
});
