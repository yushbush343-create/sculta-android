// Carries an inserted library asset's project-level data into the open project.
// Nothing already in the project is replaced: lists are combined, single slots are filled only when
// empty, and whatever cannot fit is named in `skipped` so the app can say so.
// shortcut: these are not moved by the placement offset; every insert in the UI uses the origin.
import {parseProject} from './project-core.mjs';
import {normalizeTimeline} from './vfx-timeline.mjs';

const copy=v=>structuredClone(v);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// A new id that is not taken: the old one when free, otherwise old_2, old_3...
function fresh(old,taken,max){
  let id=old;for(let n=2;taken.has(id);n++){const end='_'+n;id=old.slice(0,max-end.length)+end;}
  taken.add(id);return id;
}
// Give colliding items new ids and return old -> new for the ones that changed.
function renumber(items,existing,max){
  const taken=new Set(existing.map(x=>x.id)),map=new Map();
  for(const x of items){const id=fresh(x.id,taken,max);if(id!==x.id){map.set(x.id,id);x.id=id;}}
  return map;
}
const swap=(map,v)=>map.get(v)??v;

function nla(base,add,ctx){
  add=copy(add);
  for(const t of add.tracks){
    for(const s of t.strips){
      const i=s.clip.index;s.clip={index:i+ctx.clipStart,name:ctx.clipNames[i]??s.clip.name};
      s.limbs=(s.limbs??[]).map(l=>({...l,nodes:l.nodes.map(ctx.label)}));
    }
    if(t.mask)t.mask=t.mask.map(ctx.label);
  }
  if(!base)return add;
  const out=copy(base);
  const nextId=old=>old[0]+out.next++;
  const groups=new Map(add.groups.map(g=>[g.id,nextId(g.id)]));
  const syncs=new Set(out.tracks.flatMap(t=>t.strips.map(s=>s.sync))),renamed=new Map();
  const baseSolo=out.tracks.some(t=>t.solo),addSolo=add.tracks.some(t=>t.solo);
  for(const t of add.tracks){
    // Solo in one timeline must not silence the other.
    if(addSolo&&!t.solo)t.mute=true;
    t.solo=baseSolo&&!t.mute;
    t.id=nextId(t.id);t.group=swap(groups,t.group);
    for(const s of t.strips){
      s.id=nextId(s.id);
      if(s.sync){if(!renamed.has(s.sync))renamed.set(s.sync,fresh(s.sync,syncs,40));s.sync=renamed.get(s.sync);}
    }
    out.tracks.push(t);
  }
  out.groups.push(...add.groups.map(g=>({...g,id:groups.get(g.id)})));
  out.markers.push(...add.markers);
  return out;
}

function graph(add,ctx){
  add=copy(add);
  for(const n of add.nodes){
    if(n.type==='clip'){const name=ctx.clipNames[n.clip];n.clip+=ctx.clipStart;if(n.source&&name)n.source.name=name;}
    if(n.mask)n.mask=n.mask.map(ctx.label);
  }
  return add;
}

function cinematic(base,add,note){
  if(!base)return add;
  const out=copy(base),cameras=copy(add.cameras),map=renumber(cameras,out.cameras,32);
  out.cameras.push(...cameras);out.duration=Math.max(out.duration,add.duration);
  const shots=add.shots.map(s=>({...s,camera:swap(map,s.camera)}));
  if(!out.shots.length)out.shots=shots;else if(shots.length)note('camera cuts (the cameras were added)');
  if(!out.audio)out.audio=add.audio;else if(add.audio)note('camera sequence audio');
  return out;
}

function motions(base,add){
  if(!base)return add;
  const out=copy(base),names=new Set(out.saved.map(s=>s.name));
  for(const s of add.saved)out.saved.push({...copy(s),name:fresh(s.name,names,40)});
  if(!out.last&&add.last)out.last=add.last;
  return out;
}

const PHYSICS_LISTS=['bodies','colliders','constraints','softBodies','cloths','liquids','volumes','fractures','vehicles','ragdolls','bakeTargets'];
const REFERENCE=/^(id|body|bodyA|bodyB|bodies|target|targets|collider|colliders|chain)$|Ids?$/;
function physics(base,add,ctx,note){
  add=copy(add);
  const all=s=>PHYSICS_LISTS.flatMap(k=>s?.[k]??[]);
  const taken=new Set(all(base).map(x=>x.id)),own=new Map();
  for(const item of all(add))if(item.id!==undefined&&taken.has(item.id))own.set(item.id,(ctx.prefix+item.id).slice(0,128));
  const walk=(value,key)=>{
    if(typeof value==='string')return REFERENCE.test(key)?own.get(value)??ctx.objectIds.get(value)??ctx.names.get(value)??value:value;
    if(Array.isArray(value))return value.map(v=>walk(v,key));
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,walk(v,k)]));
    return value;
  };
  for(const k of PHYSICS_LISTS)add[k]=walk(add[k]??[],k);
  if(!base)return add;
  const out=copy(base);
  for(const k of PHYSICS_LISTS)out[k]=[...(out[k]??[]),...add[k]];
  if(['gravity','fixedDt','maxSubsteps','seed','qualityProfile'].some(k=>!same(base[k],add[k])))note('physics world settings (the objects were added)');
  return out;
}

const hasEffect=v=>!!v&&[v.emitters,v.volumes,v.colliders,v.sfx].some(a=>a?.length)||!!(v?.audio||v?.audioEvents);
function effect(base,add,ctx,note){
  add=copy(add);
  for(const e of add.emitters)if(e.shape?.follow)e.shape.follow=swap(ctx.names,e.shape.follow);
  if(!hasEffect(base))return add;
  const out=copy(base);
  const emitters=renumber(add.emitters,out.emitters,48),materials=renumber(add.materials,out.materials,48);
  for(const e of add.emitters){
    e.interaction.with=e.interaction.with.map(id=>swap(emitters,id));
    for(const l of e.links)l.emitter=swap(emitters,l.emitter);
    if(e.render.material!=null)e.render.material=swap(materials,e.render.material);
  }
  for(const v of add.volumes)for(const l of v.links??[])l.emitter=swap(emitters,l.emitter);
  for(const k of ['volumes','colliders','sfx'])renumber(add[k],out[k],48);
  for(const k of ['emitters','materials','volumes','colliders','sfx'])out[k]=[...out[k],...add[k]];
  // Emitter graphs read parameters by name, so a clashing one keeps the project's value.
  for(const p of add.parameters){
    const mine=out.parameters.find(x=>x.id===p.id);
    if(!mine)out.parameters.push(p);else if(!same(mine,p))note('effect setting "'+p.id+'"');
  }
  const timeline={version:1,tracks:[],triggers:[],markers:[],...out.timeline};
  for(const k of ['tracks','triggers','markers']){
    const items=(add.timeline?.[k]??[]).map(x=>({...x,...(x.emitter===undefined?{}:{emitter:swap(emitters,x.emitter)})}));
    renumber(items,timeline[k]??[],48);timeline[k]=[...(timeline[k]??[]),...items];
  }
  out.timeline=timeline;
  out.duration=Math.max(out.duration,add.duration);
  for(const k of ['audio','audioEvents'])if(add[k]){if(!out[k])out[k]=add[k];else note('effect '+(k==='audio'?'soundtrack':'sound events'));}
  normalizeTimeline(out.timeline,out);
  return out;
}

function production(base,add,ctx,note){
  add=copy(add);
  const mix=add.audioSettings;
  for(const s of Object.values(mix?.tracks??{}))if(s.spatial)s.spatial.object=swap(ctx.names,s.spatial.object);
  if(!base)return add;
  const out=copy(base);
  if(add.render){
    if(!out.render)out.render=add.render;
    else{
      const queue=out.render.queue??=[];let next=Math.max(0,...queue.map(q=>q.id));
      queue.push(...(add.render.queue??[]).map(q=>({...q,id:++next})));
      if(!same({...out.render,queue:0},{...add.render,queue:0}))note('render settings');
    }
  }
  if(!add.sequence)return out;
  if(!out.sequence){out.sequence=add.sequence;if(mix)out.audioSettings=mix;return out;}
  const seq=out.sequence,extra=add.sequence;
  const assets=extra.assets.filter(a=>!seq.assets.some(b=>b.id===a.id&&b.hash===a.hash));
  const assetIds=renumber(assets,seq.assets,128),trackIds=renumber(extra.tracks,seq.tracks,128);
  const clips=extra.tracks.flatMap(t=>t.clips);
  for(const c of clips)c.assetId=swap(assetIds,c.assetId);
  const clipIds=renumber(clips,seq.tracks.flatMap(t=>t.clips),128);
  seq.assets.push(...assets);seq.tracks.push(...extra.tracks);
  if(!same([seq.width,seq.height,seq.fps],[extra.width,extra.height,extra.fps]))note('video size and frame rate');
  if(mix){
    const settings=out.audioSettings??={},buses=copy(mix.audioBuses??[]);
    const busIds=renumber(buses,settings.audioBuses??[],128);
    if(buses.length)settings.audioBuses=[...(settings.audioBuses??[]),...buses];
    for(const [kind,ids] of [['tracks',trackIds],['clips',clipIds]])for(const [id,s] of Object.entries(mix[kind]??{})){
      (settings[kind]??={})[swap(ids,id)]=s.bus?{...s,bus:swap(busIds,s.bus)}:s;
    }
    if(['masterGain','masterAutomation','masterEffects','listener'].some(k=>mix[k]!==undefined&&!same(mix[k],settings[k])))note('master audio settings');
  }
  return out;
}

// ctx: {prefix, clipStart, clipNames, label(maskName), names: Map, objectIds: Map}
export function carryExtras(base,incoming,ctx){
  const project={...base},skipped=[];
  const carry=(label,key,build)=>{
    const notes=[];
    try{
      const value=build(m=>notes.push(m));
      parseProject({...project,[key]:value});
      project[key]=value;skipped.push(...notes);
    }catch(error){skipped.push(label+' ('+error.message+')');}
  };
  const one=(label,key,build)=>{
    if(incoming[key]==null)return;
    if(base[key]==null)carry(label,key,build);else skipped.push(label+' (the project already has one)');
  };
  if(incoming.nlaDraft?.tracks.length)carry('animation timeline','nlaDraft',()=>nla(base.nlaDraft,incoming.nlaDraft,ctx));
  one('animation graph','graphDraft',()=>graph(incoming.graphDraft,ctx));
  one('geometry graph','proceduralGraph',()=>copy(incoming.proceduralGraph));
  if(incoming.cinematic?.cameras.length)carry('camera sequence','cinematic',note=>cinematic(base.cinematic,incoming.cinematic,note));
  if(incoming.procedural)carry('saved motions','procedural',()=>motions(base.procedural,incoming.procedural));
  if(incoming.physicsScene)carry('physics','physicsScene',note=>physics(base.physicsScene,incoming.physicsScene,ctx,note));
  if(incoming.production)carry('video and render setup','production',note=>production(base.production,incoming.production,ctx,note));
  const theirs=incoming.workspace,vfx=theirs?.vfx,sheets=theirs?.vfxSheets??[];
  if(hasEffect(vfx)||sheets.length){
    carry('visual effects','workspace',note=>{
      const mine=project.workspace??{position:theirs.position,target:theirs.target};
      const merged=hasEffect(vfx)?effect(mine.vfx,vfx,ctx,note):mine.vfx;
      return {...mine,...(merged?{vfx:merged}:{}),vfxSheets:[...(mine.vfxSheets??[]),...sheets]};
    });
  }
  return {project,skipped};
}
