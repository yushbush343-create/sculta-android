import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAudioEventPanel} from '../app/src/main/assets/js/vfx-audio-event-panel.mjs';
import {normalizeAudioScene,createAudioEventRouter} from '../app/src/main/assets/js/vfx-audio-events.mjs';
class El {
 constructor(doc,tag){Object.assign(this,{ownerDocument:doc,tag,children:[],attrs:{},parent:null,style:{},textContent:'',value:'',checked:false,disabled:false});this.classList={toggle(k,v){this[k]=v;}};}
 append(...cs){for(const c of cs){c.parent=this;this.children.push(c);}}
 replaceChildren(...cs){for(const c of this.children)c.parent=null;this.children=[];this.append(...cs);}
 setAttribute(k,v){this.attrs[k]=String(v);}getAttribute(k){return this.attrs[k]??null;}
 contains(e){for(;e;e=e.parent)if(e===this)return true;return false;}
 querySelectorAll(){return this.children.flatMap(c=>[c,...c.querySelectorAll()]);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);}
 focus(){this.ownerDocument.activeElement=this;}
 get valueAsNumber(){return this.value===''?NaN:Number(this.value);}
}
function fixture(){
 const doc={activeElement:null,createElement:tag=>new El(doc,tag)},root=new El(doc,'main');
 let asset={id:'a',emitters:[{id:'smoke',name:'Smoke <b>'},{id:'fire',name:'Fire'}],timeline:{tracks:[{id:'scale',emitter:'fire',property:'size'}]}},panel,fail=false;
 const edit=mountAudioEventPanel(root,{getAsset:()=>asset,setAsset(next){if(fail)throw Error('cannot save');asset={...next,audioEvents:normalizeAudioScene(next.audioEvents)};panel?.refresh();}});panel=edit;
 const find=(tag,filter)=>root.querySelectorAll().find(e=>e.tag===tag&&filter(e));
 const field=label=>root.querySelectorAll().find(e=>e.attrs['aria-label']===label)??assert.fail(label);
 const control=(label,value)=>{const e=field(label);e.value=String(value);e.onchange();};
 const check=(label,value)=>{const e=field(label);e.checked=value;e.onchange();};
 const tap=text=>{const e=find('button',e=>e.textContent===text);assert.ok(e,text);e.onclick();};
 return {root,panel,field,control,check,tap,asset:()=>asset,replace(a){asset=a;panel.refresh();},reject(v){fail=v;}};
}
test('touch-facing event fields persist normalized bindings and drive router',()=>{
 const h=fixture();h.tap('Add audio event');h.control('Event trigger','collision');h.control('Event sound','arc');h.control('Event emitter','fire');
 h.control('Event gain',.6);h.control('Event pitch',1.4);h.control('Event cooldown (s)',.3);h.control('Event minimum count',2);
 const scene=h.asset().audioEvents,b=scene.bindings[0];
 assert.equal(b.sound,'arc');assert.equal(b.emitter,'fire');assert.equal(b.pitch,1.4);
 const router=createAudioEventRouter(scene);
 assert.equal(router.ingest([{type:'collide',time:.2,emitter:'smoke',count:5}]).length,0);
 const events=router.ingest([{type:'collide',time:.3,emitter:'fire',count:2}]);
 assert.equal(events.length,1);assert.equal(events[0].sound,'arc');
 h.check('Event enabled',false);assert.equal(h.asset().audioEvents.bindings[0].enabled,false);
 h.tap('Delete selected audio event');assert.equal(h.asset().audioEvents.bindings.length,0);
});
test('impact fields, track choices and spatial controls are validated, and external updates refresh',()=>{
 const h=fixture();h.tap('Add audio event');h.control('Event trigger','impact');h.control('Event sound','surface');h.control('Event minimum impulse',3.5);
 assert.equal(h.asset().audioEvents.bindings[0].minImpulse,3.5);
 h.control('Event trigger','keyframe');assert.equal(h.asset().audioEvents.bindings[0].sound,'impact');assert.equal(h.asset().audioEvents.bindings[0].minImpulse,0);
 h.control('Event track','scale');assert.equal(h.asset().audioEvents.bindings[0].track,'scale');
 h.control('Event trigger','start');assert.equal(h.asset().audioEvents.bindings[0].track,null);
 h.check('Spatial event audio',true);h.control('Attenuation model','linear');h.control('Reference distance',100);
 assert.equal(h.asset().audioEvents.spatial.ref,1); // max must exceed ref
 h.control('Maximum distance',200);h.control('Reference distance',100);h.control('Distance rolloff',2);
 assert.equal(h.asset().audioEvents.spatial.ref,100);assert.equal(h.asset().audioEvents.spatial.model,'linear');
 h.reject(true);h.control('Event gain',.77);assert.notEqual(h.asset().audioEvents.bindings[0].gain,.77);
 h.reject(false);h.replace({...h.asset(),audioEvents:{bindings:[]}});assert.equal(h.asset().audioEvents.bindings.length,0);
 h.panel.dispose();assert.equal(h.root.children.length,0);
});
