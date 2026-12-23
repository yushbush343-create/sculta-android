import test from 'node:test';
import assert from 'node:assert/strict';
import {addCharacterCue,removeCharacterCue,characterMarkerName,CHARACTER_CUE_TYPES} from '../app/src/main/assets/js/vfx-character-audio.mjs';
import {normalizeAsset} from '../app/src/main/assets/js/vfx-contract.mjs';
import {createAudioEventRouter} from '../app/src/main/assets/js/vfx-audio-events.mjs';
import {createModelFollower,createTimelinePlayer} from '../app/src/main/assets/js/vfx-timeline.mjs';
import {createSimulation} from "../app/src/main/assets/js/vfx-sim.mjs";
const base=()=>normalizeAsset({id:'heroFx',duration:5});
test('character cue adds an exact clip marker and bounded named sound binding, preserves unrelated events',()=>{
 let asset=base();
 asset=addCharacterCue(asset,{clip:'Walk',duration:2,time:.35,type:'left-foot',surface:'metal',gain:.5});
 asset=addCharacterCue(asset,{clip:'Walk',duration:2,time:1.1,type:'right-foot',surface:'wood',gain:.5});
 assert.equal(asset.timeline.markers.length,2);
 assert.equal(asset.audioEvents.bindings.length,2);
 assert.equal(asset.timeline.markers[0].time,.35);
 assert.equal(asset.audioEvents.bindings[0].sound,'metal');
 assert.equal(asset.timeline.markers[0].name,asset.audioEvents.bindings[0].name);
 assert.deepEqual(normalizeAsset(JSON.parse(JSON.stringify(asset))),asset);
 const router=createAudioEventRouter(asset.audioEvents);
 assert.equal(router.ingest([{type:'marker',name:'wrong',time:.3}]).length,0);
 const cues=router.ingest([{type:'marker',name:asset.timeline.markers[0].name,time:.35}]);
 assert.equal(cues.length,1);assert.equal(cues[0].sound,'metal');
 asset=removeCharacterCue(asset,asset.timeline.markers[0].id);
 assert.equal(asset.timeline.markers.length,1);assert.equal(asset.audioEvents.bindings.length,1);
 assert.equal(asset.timeline.markers[0].time,1.1);
});
test('rejects out of clip times, duplicates, unsupported surface and type; no input mutation',()=>{
 const a=base(),opts={clip:'Walk',duration:2,time:.35,type:'left-foot',surface:'metal'};
 const b=addCharacterCue(a,opts);
 assert.equal(a.audioEvents,undefined);
 assert.throws(()=>addCharacterCue(a,{...opts,time:3}),/clip/);
 assert.throws(()=>addCharacterCue(a,{...opts,type:'unknown'}));
 assert.throws(()=>addCharacterCue(a,{...opts,surface:'unknown'}));
 assert.throws(()=>addCharacterCue(b,opts),/already/);
 assert.throws(()=>addCharacterCue(b,{...opts,time:.351}),/already/);
 assert.ok(CHARACTER_CUE_TYPES.length>=5);
});
test('actual model clip playback triggers marker once, scrub is silent, different clip does not trigger',()=>{
 const a=addCharacterCue(base(),{clip:'Walk',duration:2,time:.5,type:'left-foot',surface:'water'});
 const router=createAudioEventRouter(a.audioEvents),out=[];
 const player=createTimelinePlayer(a,{createSimulation,onMarker:e=>out.push(...router.ingest([e]))});
 const view={importedClips:[{name:'Walk'},{name:'Idle'}],importedClip:0,animationCurrentTime:0,animationPlaying:false,describeAnimation(){return {duration:2};}};
 const f=createModelFollower(player,view);
 view.animationPlaying=true;f.update();view.animationCurrentTime=.2;f.update();view.animationCurrentTime=.6;f.update();
 assert.equal(out.length,1);assert.equal(out[0].sound,'splash');
 view.animationPlaying=false;view.animationCurrentTime=.1;f.update();assert.equal(out.length,1);
 view.importedClip=1;view.animationPlaying=true;f.update();view.animationCurrentTime=.6;f.update();assert.equal(out.length,1);
});

import {mountCharacterAudioPanel} from '../app/src/main/assets/js/vfx-character-audio.mjs';
class El{
 constructor(doc,tag){Object.assign(this,{ownerDocument:doc,tag,children:[],attrs:{},parent:null,textContent:'',value:''});this.classList={toggle(){}};}
 append(...cs){for(const c of cs){c.parent=this;this.children.push(c);}}
 replaceChildren(...cs){this.children=[];this.append(...cs);}
 setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k]??null;}
 contains(e){for(;e;e=e.parent)if(e===this)return true;return false;}
 querySelectorAll(){return this.children.flatMap(c=>[c,...c.querySelectorAll()]);}
 focus(){this.ownerDocument.activeElement=this;}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);}
 get valueAsNumber(){return this.value===''?NaN:Number(this.value);}
}
test('touch panel writes and removes an actual named clip cue, refreshes new animation clips',()=>{
 const doc={activeElement:null,createElement:tag=>new El(doc,tag)},root=new El(doc,'root');
 let asset=base(),clips=[{name:'Walk',duration:2}],panel=mountCharacterAudioPanel(root,{getAsset:()=>asset,setAsset:a=>{asset=a;},getClips:()=>clips});
 const field=n=>root.querySelectorAll().find(e=>e.attrs['aria-label']===n)??assert.fail(n);
 const set=(n,v)=>{const e=field(n);e.value=String(v);e.onchange();};
 const tap=n=>{const e=root.querySelectorAll().find(e=>e.tag==='button'&&e.textContent===n);assert.ok(e,n);e.onclick();};
 set('Character marker time (s)',.75);set('Character cue type','right-foot');set('Footstep surface','ice');tap('Add character sound marker');
 assert.equal(asset.timeline.markers[0].clip,'Walk');assert.equal(asset.timeline.markers[0].time,.75);assert.equal(asset.audioEvents.bindings[0].sound,'ice');
 tap('Remove char1');assert.equal(asset.audioEvents.bindings.length,0);
 clips=[{name:'Run',duration:1}];panel.refresh();assert.equal(field('Character clip').value,'Run');
 panel.dispose();assert.equal(root.children.length,0);
});
