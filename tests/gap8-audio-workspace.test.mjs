import test from 'node:test';
import assert from 'node:assert/strict';
import {graphAdd,graphRemove,selectionSamples,audioTrackLane,audioPresetTags,readAudioFavorites,writeAudioFavorites,findAudioPresets} from '../app/src/main/assets/js/vfx-audio-workspace.mjs';
import {normalizeAudioGraph,renderAudioGraph} from '../app/src/main/assets/js/vfx-audio-graph.mjs';
import {AUDIO_PRESETS} from '../app/src/main/assets/js/vfx-audio-library.mjs';

test('graph authoring creates valid typed chains and source replacement',()=>{
 let g=graphAdd(null,'oscillator');
 assert.equal(g.nodes[0].params.frequency,440);
 g=graphAdd(g,'gain');g=graphAdd(g,'fm');
 assert.deepEqual(g.edges.map(e=>e.input),['signal','modulation']);
 assert.equal(normalizeAudioGraph(g).output,g.nodes.at(-1).id);
 assert.ok(renderAudioGraph(g,{duration:.1,sampleRate:8000}).some(x=>x!==0));
 g=graphRemove(g,g.output);assert.equal(g.output,g.nodes.at(-1).id);
 g=graphRemove(g,g.output);g=graphRemove(g,g.output);assert.equal(g,null);
});
test('selection conversion sorts, clamps and yields nonempty sample intervals',()=>{
 assert.deepEqual(selectionSamples(.8,.2,100,100),{start:20,end:80});
 assert.deepEqual(selectionSamples(-1,2,100,100),{start:0,end:100});
 assert.deepEqual(selectionSamples(1,1,100,100),{start:99,end:100});
 assert.equal(AUDIO_PRESETS.length,120);
});

import {mountAudioWorkspace} from '../app/src/main/assets/js/vfx-audio-workspace.mjs';
import {createAudioDocument,normalizeAudioDocument,renderAudioDocument,importAudioSample,encodeAudioWav} from '../app/src/main/assets/js/vfx-audio-document.mjs';

class El {
 constructor(doc,tag){Object.assign(this,{ownerDocument:doc,tag,children:[],attrs:{},listeners:{},parent:null,style:{},textContent:'',value:'',checked:false,hidden:false,disabled:false});this.classList={toggle(){}};}
 append(...cs){for(const c of cs){c.parent=this;this.children.push(c);}}
 replaceChildren(...cs){this.children=[];this.append(...cs);}
 setAttribute(k,v){this.attrs[k]=String(v);}getAttribute(k){return this.attrs[k]??null;}
 contains(e){for(;e;e=e.parent)if(e===this)return true;return false;}
 querySelectorAll(){return this.children.flatMap(c=>[c,...c.querySelectorAll()]);}
 addEventListener(n,f){(this.listeners[n]??=[]).push(f);}
 getContext(){return null;} remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);}
 focus(){this.ownerDocument.activeElement=this;}
 get valueAsNumber(){return Number(this.value);}
}
test('workspace persistence, parameter controls and history call the real document contract',async()=>{
 const doc={activeElement:null,defaultView:new EventTarget(),createElement:tag=>new El(doc,tag)};
 const root=new El(doc,'main');let asset={id:'fx'},ed;const previews=[],saves=[],oggs=[];
 ed=mountAudioWorkspace(root,{getAsset:()=>asset,setAsset:(a)=>{asset={...a,audio:a.audio?normalizeAudioDocument(a.audio):null};ed?.refresh();},onPreview:(a,options)=>previews.push({a,options}),onSave:a=>saves.push(a),onSaveOgg:a=>oggs.push(a)});
 const find=(tag,filter)=>root.querySelectorAll().find(e=>e.tag===tag&&filter(e));
 const tap=async text=>{const b=find('button',e=>e.textContent===text);assert.ok(b,text);await b.onclick();};
 const field=label=>find('input',e=>e.attrs['aria-label']===label);
 const number=async(label,value)=>{const e=field(label);assert.ok(e,label);e.value=String(value);await e.onchange();};
 await tap('New audio document');assert.equal(asset.audio.mode,'preset');
 await tap('Library');await tap('Hollow whisper');assert.equal(asset.audio.preset.id,'horror-whisper');
 await number('Layer 1 gain',.2);assert.equal(asset.audio.preset.layers[0].gain,.2);
 await tap('Undo audio edit');assert.notEqual(asset.audio.preset.layers[0].gain,.2);await tap('Redo audio edit');assert.equal(asset.audio.preset.layers[0].gain,.2);
 await tap('Graph');await tap('Add audio node');assert.equal(asset.audio.mode,'graph');assert.equal(asset.audio.graph.nodes.length,3);
 const selectField=async(label,value)=>{const e=find('select',e=>e.attrs['aria-label']===label);assert.ok(e,label);e.value=value;await e.onchange();};
 await selectField('Node type','gain');await tap('Add audio node');const gainId=asset.audio.graph.nodes.at(-1).id;
 await selectField('Node type','lfo');await tap('Add audio node');const lfoId=asset.audio.graph.nodes.at(-1).id;
 await number('Frequency',3);assert.equal(asset.audio.graph.nodes.at(-1).params.frequency,3);
 await selectField('Selected node',gainId);await selectField('Input port','modulation');await selectField('Wire from',lfoId);await tap('Connect nodes');
 assert.ok(asset.audio.graph.edges.some(e=>e.to===gainId&&e.input==='signal'));
 assert.ok(asset.audio.graph.edges.some(e=>e.to===gainId&&e.input==='modulation'&&e.from===lfoId));
 await tap('Effects');await tap('Add effect');await number('Gain 1 db',-3);assert.equal(asset.audio.effects[0].db,-3);
 await tap('Add gain automation point');assert.equal(asset.audio.effects[0].automation.length,1);
 await selectField('Preview quality','low');await number('Preview tail (s)',.25);const original=structuredClone(asset.audio);
 await tap('Play from cursor');await tap('Save WAV');await tap('Save Ogg (or WAV fallback)');assert.equal(oggs.length,1);assert.equal(previews.length,1);assert.deepEqual(previews[0].options,{time:0,quality:'low',tail:.25});assert.deepEqual(asset.audio,original);assert.equal(saves.length,1);
 assert.ok(renderAudioDocument(asset.audio).samples.length);
 const sample=Float32Array.from({length:8000},(_,i)=>.4*Math.sin(2*Math.PI*220*i/8000));
 asset={...asset,audio:importAudioSample(encodeAudioWav(sample,8000),'tone.wav')};ed.refresh();await tap('Waveform');
 await number('Pitch shift (semitones)',5);await tap('Apply pitch shift');assert.deepEqual(asset.audio.clip.operations.at(-1),{type:'pitch',semitones:5});assert.equal(asset.audio.clip.length,8000);
 await number('Time stretch ratio',1.5);await tap('Apply time stretch');assert.deepEqual(asset.audio.clip.operations.at(-1),{type:'stretch',ratio:1.5});assert.equal(asset.audio.clip.length,12000);assert.equal(renderAudioDocument(asset.audio).samples.length,12000);
 await tap('Undo audio edit');assert.equal(asset.audio.clip.length,8000);await tap('Redo audio edit');assert.equal(asset.audio.clip.length,12000);
 const beforeSplit=renderAudioDocument(asset.audio).samples, oldClip=structuredClone(asset.audio.clip);
 await number('Playhead (s)',.6);await tap('Split to two mix tracks');
 assert.equal(asset.audio.mode,'mix');assert.equal(asset.audio.mixer.tracks.length,2);assert.deepEqual(asset.audio.clip,oldClip);
 assert.deepEqual(renderAudioDocument(asset.audio).samples,beforeSplit);
 await tap('Undo audio edit');assert.equal(asset.audio.mode,'sample');ed.dispose();
});

test('favorite settings stay bounded, ignore malformed storage and support multi-word tags/search',()=>{
 let raw=null;const storage={getItem:()=>raw,setItem:(k,v)=>{raw=v;}};
 const set=new Set(['horror-whisper','invalid-id']);writeAudioFavorites(storage,set);
 assert.deepEqual([...readAudioFavorites(storage)],['horror-whisper']);
 assert.equal(findAudioPresets({favorites:readAudioFavorites(storage),onlyFavorites:true}).length,1);
 const found=findAudioPresets({category:'horror',query:'whisper noise',tag:'noise'});
 assert.equal(found.length,1);assert.equal(found[0].id,'horror-whisper');assert.ok(audioPresetTags(found[0]).includes('long'));
 raw='not json';assert.equal(readAudioFavorites(storage).size,0);raw='x'.repeat(17000);assert.equal(readAudioFavorites(storage).size,0);
 raw='[]';writeAudioFavorites(storage,new Set(AUDIO_PRESETS.map(p=>p.id)));assert.equal(readAudioFavorites(storage).size,120);
});
test('mixer workspace adds tracks, routes bus and renders actual mixed source',async()=>{
 const doc={activeElement:null,defaultView:new EventTarget(),createElement:tag=>new El(doc,tag)};
 const root=new El(doc,'main');let asset={id:'fx',audio:createAudioDocument()},ed;
 ed=mountAudioWorkspace(root,{getAsset:()=>asset,setAsset:a=>{asset={...a,audio:normalizeAudioDocument(a.audio)};ed?.refresh();}});
 const find=(tag,filter)=>root.querySelectorAll().find(e=>e.tag===tag&&filter(e));
 const tap=async text=>{const b=find('button',e=>e.textContent===text);assert.ok(b,text);await b.onclick();};
 await tap('Mixer');await tap('Add mix track');await tap('Add mix track');await tap('Add audio bus');assert.equal(asset.audio.mode,'mix');assert.equal(asset.audio.mixer.tracks.length,2);
 const route=find('select',e=>e.attrs['aria-label']==='track1 bus');route.value='bus1';await route.onchange();assert.equal(asset.audio.mixer.tracks[0].bus,'bus1');
 const gain=find('input',e=>e.attrs['aria-label']==='track1 gain');gain.value='-18';await gain.onchange();assert.equal(asset.audio.mixer.tracks[0].gainDb,-18);
 const enter=async(label,value)=>{const f=find('input',e=>e.attrs['aria-label']===label);assert.ok(f,label);f.value=String(value);await f.onchange();};
 const choose=async(label,value)=>{const f=find('select',e=>e.attrs['aria-label']===label);assert.ok(f,label);f.value=value;await f.onchange();};
 await enter('track1 trim start',.1);await enter('track1 trim end',.8);await enter('track1 duration',1.5);await enter('track1 fade in',.05);await enter('track1 fade out',.1);
 const loop=find('input',e=>e.attrs['aria-label']==='track1 loop');assert.ok(loop);loop.checked=true;await loop.onchange({target:loop});
 const clip=asset.audio.mixer.tracks[0];assert.deepEqual([clip.trimStart,clip.trimEnd,clip.duration,clip.loop,clip.fadeIn,clip.fadeOut],[.1,.8,1.5,true,.05,.1]);
 await tap('Add track1 automation point');await tap('Add track1 automation point');await enter('track1 automation 2 dB',-14);
 assert.deepEqual(asset.audio.mixer.tracks[0].automation,[{time:0,value:0},{time:.1,value:-14}]);
 await choose('track1 insert type','filter');await tap('Add track1 insert');await enter('track1 insert 1 frequency',550);assert.equal(asset.audio.mixer.tracks[0].effects[0].frequency,550);
 await tap('Add bus1 send');await enter('bus1 send 1 gain',-12);assert.deepEqual(asset.audio.mixer.buses[0].sends,[{bus:'master',gainDb:-12,automation:[]}]);
 await tap('Add bus1 send 1 automation point');await enter('bus1 send 1 automation 1 dB',-4);assert.deepEqual(asset.audio.mixer.buses[0].sends[0].automation,[{time:0,value:-4}]);
 await choose('bus1 insert type','eq');await tap('Add bus1 insert');await enter('bus1 insert 1 frequency',1200);assert.equal(asset.audio.mixer.buses[0].effects[0].frequency,1200);
 await choose('master insert type','limiter');await tap('Add master insert');assert.equal(asset.audio.mixer.master.effects[0].type,'limiter');
 await tap('Undo audio edit');assert.equal(asset.audio.mixer.master.effects.length,0);await tap('Redo audio edit');assert.equal(asset.audio.mixer.master.effects[0].type,'limiter');
 assert.ok(renderAudioDocument(asset.audio).samples.some(x=>x!==0));await tap('Delete track2');assert.equal(asset.audio.mixer.tracks.length,1);
 await tap('Undo audio edit');assert.equal(asset.audio.mixer.tracks.length,2);ed.dispose();
});

test('timeline enables sync, authors model markers and seeks without changing audio source',async()=>{
 const doc={activeElement:null,defaultView:new EventTarget(),createElement:tag=>new El(doc,tag)};
 const root=new El(doc,'main');let asset={id:'fx',audio:createAudioDocument(),audioEvents:{bindings:[],reactive:[]},timeline:{markers:[]}},ed;
 let time=1.25,seek=[];
 ed=mountAudioWorkspace(root,{getAsset:()=>asset,setAsset:a=>{asset=a;ed?.refresh();},getModelInfo:()=>({duration:4,time,clip:'Walk'}),onSeekModel:t=>{seek.push(t);time=t;}});
 const find=(tag,filter)=>root.querySelectorAll().find(e=>e.tag===tag&&filter(e));
 const tap=async label=>{const b=find('button',e=>e.textContent===label);assert.ok(b,label);await b.onclick();};
 const original=structuredClone(asset.audio);
 await tap('Timeline');
 const enabled=find('input',e=>e.attrs['aria-label']==='Sync mix to model animation');assert.ok(enabled);enabled.checked=true;await enabled.onchange();
 assert.equal(asset.audioEvents.syncAudio,true);
 await tap('Add marker at model time');assert.deepEqual(asset.timeline.markers,[{id:'audio-marker1',name:'marker1',time:1.25,clip:'Walk'}]);
 const markerTime=find('input',e=>e.attrs['aria-label']==='audio-marker1 time');assert.ok(markerTime);markerTime.value='2.5';await markerTime.onchange();
 await tap('Seek to marker1');assert.deepEqual(seek,[2.5]);assert.deepEqual(asset.audio,original);
 await tap('Delete marker1');assert.deepEqual(asset.timeline.markers,[]);
 await tap('Undo audio edit');assert.equal(asset.timeline.markers[0].time,2.5);ed.dispose();
});

test('timeline lane uses exact sample-aligned trim and loop metadata and never synthesizes PCM',()=>{
 const d=createAudioDocument();d.sampleRate=8000;d.duration=2;
 assert.deepEqual(audioTrackLane({id:'a',source:'graph',offset:.1,trimStart:.2,trimEnd:.9,duration:.4,loop:false},d),{id:'a',source:'graph',offset:.1,duration:.4,end:.5,sourceStart:.2,sourceEnd:.9,loop:false});
 const repeated=audioTrackLane({id:'a',source:'graph',offset:.1,trimStart:.2,trimEnd:.9,duration:1.3,loop:true},d);
 assert.equal(repeated.end,1.4);assert.equal(repeated.duration,1.3);
 assert.equal(audioTrackLane({id:'a',source:'graph',offset:0,trimStart:2,trimEnd:3},d),null);
});
