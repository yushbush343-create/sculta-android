// Local-only preferences. Project geometry and animation are never touched by this module.
import {SCULPT_BRUSH_LIBRARY} from "./sculpt-brush-library.mjs";
const MODES=['all','model','sculpt','uv','paint','rig','animate','render'];
const KEY='sculta-workspace-layout-v1';
const allowedId=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,95}$/.test(id);
const uniqueIds=(list,max)=>Array.isArray(list)?[...new Set(list.filter(allowedId))].slice(0,max):[];
const enumValue=(value,allowed,fallback)=>allowed.includes(value)?value:fallback;
const keys=new Set(['ctrl+k','f','q','h','g','j','k','l','v','b','n','u','m']);
export const toolCommands=Object.freeze({
 model:Object.freeze({object:'Object mode',vertex:'Vertex mode',edge:'Edge mode',face:'Face mode','multi-pick':'Multi-select toggle','clear-picks':'Clear selection'}),
 sculpt:Object.freeze({'sculpt-toggle':'Sculpt mode toggle','brush-draw':'Draw brush','brush-smooth':'Smooth brush','brush-flatten':'Flatten brush'}),
 animate:Object.freeze({'animation-play':'Play animation','animation-stop':'Stop animation'}),
});
const toolKeys=new Set([...keys].filter(k=>!k.startsWith('ctrl+')));
const validTool=(mode,command)=>Object.hasOwn(toolCommands,mode)&&Object.hasOwn(toolCommands[mode],command);
const sculptTools=new Set([...SCULPT_BRUSH_LIBRARY.map(({id})=>id),'mask-paint','mask-erase']);
const sculptOne=[['brush','Brush / mask (finger, pen)'],['orbit','Orbit (pen still edits)'],['pan','Pan (pen still edits)']];
const sculptTwo=[['zoom-pan-twist','Zoom + pan + twist (original)'],['zoom-pan','Zoom + pan'],['zoom-orbit','Zoom + orbit'],['zoom-only','Zoom only']];
const sculptSpeeds=[.5,1,1.5];
export function defaultSculptGesture(){return {one:'brush',two:'zoom-pan-twist',speed:1};}
function cleanSculptNav(value){
 const defaults=defaultSculptGesture();
 return {one:enumValue(value?.one,sculptOne.map(([v])=>v),defaults.one),two:enumValue(value?.two,sculptTwo.map(([v])=>v),defaults.two),speed:enumValue(value?.speed,sculptSpeeds,defaults.speed)};
}
export function assignSculptGesture(prefs,tool,profile){
 const p=normalizeWorkspacePrefs(prefs);
 if(tool!=='all'&&!sculptTools.has(tool))throw Error('Unknown sculpt tool');
 if(profile!==null&&(!sculptOne.some(([value])=>value===profile?.one)||!sculptTwo.some(([value])=>value===profile?.two)||!sculptSpeeds.includes(profile?.speed)))throw Error('Unsupported gesture; pen and primary mouse always edit');
 if(tool==='all')p.sculptNavigation=profile===null?defaultSculptGesture():cleanSculptNav(profile);
 else if(profile===null)delete p.sculptToolNavigation[tool];
 else p.sculptToolNavigation[tool]=cleanSculptNav(profile);
 return p;
}
export function sculptGestureProfile(prefs,brush,mode){
 // Called once at contact start on already normalized preferences in the mounted UI.
 const tool=mode==='paint'?'mask-paint':mode==='erase'?'mask-erase':brush;
 return cleanSculptNav((sculptTools.has(tool)&&prefs?.sculptToolNavigation?.[tool])||prefs?.sculptNavigation);
}
const pickTools=Object.freeze({vertex:'Vertex selection',edge:'Edge selection',face:'Face selection',
 'cage-points':'Retopology points','cage-add':'Retopology add density','cage-erase':'Retopology erase density'});
const editTools=Object.freeze({'texture-paint':'Texture paint','texture-erase':'Texture erase','texture-mask-hide':'Texture mask hide','texture-mask-show':'Texture mask reveal',
 'texture-pick':'Texture color picker','texture-select':'UV island selection','texture-seam':'UV seam toggle',
 'weight-add':'Weight add','weight-erase':'Weight reduce','weight-replace':'Weight set target','weight-smooth':'Weight smooth'});
const pickDefaults={one:'orbit',two:'zoom-pan',speed:1,tap:'select'};
const editDefaults={one:'edit',two:'none',speed:1};
const pickChoices={one:[['orbit','Orbit'],['pan','Pan']],two:[['zoom-pan','Zoom + pan'],['zoom-orbit','Zoom + orbit']],tap:[['select','Edit / select'],['none','Navigation only']]};
const editOne=[['edit','Edit with finger or pen'],['pan','Finger pans; pen edits'],['orbit','Finger orbits; pen edits']];
const editTwo=[['none','Cancel edit; no navigation'],...sculptTwo];
function cleanPick(value){return {...cleanNav(value),tap:enumValue(value?.tap,['select','none'],'select')};}
function cleanEdit(value){return {one:enumValue(value?.one,editOne.map(([v])=>v),'edit'),two:enumValue(value?.two,editTwo.map(([v])=>v),'none'),speed:enumValue(value?.speed,sculptSpeeds,1)};}
function assignProfile(prefs,field,tools,tool,profile,defaults,clean){
 const p=normalizeWorkspacePrefs(prefs);
 if(!Object.hasOwn(tools,tool))throw Error('Unknown editor gesture tool');
 if(profile===null)delete p[field][tool];
 else{
  const normalized=clean(profile);
  if(Object.keys(defaults).some(key=>normalized[key]!==profile?.[key]))throw Error('Unsupported editor gesture');
  p[field][tool]=normalized;
 }
 return p;
}
export const assignPickGesture=(prefs,tool,profile)=>assignProfile(prefs,'pickNavigation',pickTools,tool,profile,pickDefaults,cleanPick);
export const assignEditGesture=(prefs,tool,profile)=>assignProfile(prefs,'editNavigation',editTools,tool,profile,editDefaults,cleanEdit);
export const resolvePickGesture=(prefs,tool)=>cleanPick(Object.hasOwn(pickTools,tool)?prefs?.pickNavigation?.[tool]:null);
export const resolveEditGesture=(prefs,tool)=>cleanEdit(Object.hasOwn(editTools,tool)?prefs?.editNavigation?.[tool]:null);
export function defaultWorkspacePrefs(){
 return {version:1,layout:'studio',dock:'auto',density:'standard',split:'balanced',favorites:[],collapsed:{},
        shortcuts:{find:'ctrl+k',full:'f',quick:'q'},navigation:{one:'orbit',two:'zoom-pan',speed:1},workspaceNavigation:{},sculptNavigation:defaultSculptGesture(),sculptToolNavigation:{},pickNavigation:{},editNavigation:{},toolShortcuts:{},toolHolds:{},panelOrder:[],presets:{}};
}
const validPresetName=name=>typeof name==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,31}$/.test(name)&&!['constructor','prototype'].includes(name);
function cleanNav(value){return {one:enumValue(value?.one,['orbit','pan'],'orbit'),two:enumValue(value?.two,['zoom-pan','zoom-orbit'],'zoom-pan'),speed:enumValue(value?.speed,[.5,1,1.5],1)};}
export function normalizeWorkspacePrefs(value,includePresets=true){
 const p=defaultWorkspacePrefs();
 if(!value||value.version!==1)return p;
 p.layout=enumValue(value.layout,['studio','classic'],p.layout);
 p.dock=enumValue(value.dock,['auto','left','right'],p.dock);
 p.density=enumValue(value.density,['standard','comfortable'],p.density);
 p.split=enumValue(value.split,['balanced','viewport','script'],p.split);
 p.favorites=uniqueIds(value.favorites,32);
 p.panelOrder=uniqueIds(value.panelOrder,128);
 for(const mode of MODES)if(Array.isArray(value.collapsed?.[mode]))p.collapsed[mode]=uniqueIds(value.collapsed[mode],128);
 const mapping=Object.fromEntries(Object.entries(p.shortcuts).map(([id,key])=>[id,keys.has(value.shortcuts?.[id])?value.shortcuts[id]:key]));
 if(new Set(Object.values(mapping)).size===Object.keys(mapping).length)p.shortcuts=mapping;
 for(const mode of Object.keys(toolCommands)){
  const used=new Set(Object.values(p.shortcuts)),mapping={};
  for(const command of Object.keys(toolCommands[mode])){
   const key=value.toolShortcuts?.[mode]?.[command];
   if(toolKeys.has(key)&&!used.has(key)){mapping[command]=key;used.add(key);}
  }
  if(Object.keys(mapping).length)p.toolShortcuts[mode]=mapping;
  if(validTool(mode,value.toolHolds?.[mode]))p.toolHolds[mode]=value.toolHolds[mode];
 }
 p.navigation=cleanNav(value.navigation);
 p.sculptNavigation=cleanSculptNav(value.sculptNavigation);
 for(const [field,tools,clean] of [['pickNavigation',pickTools,cleanPick],['editNavigation',editTools,cleanEdit]])
  for(const tool of Object.keys(tools))if(value[field]?.[tool]&&typeof value[field][tool]==='object')p[field][tool]=clean(value[field][tool]);
 for(const tool of sculptTools)if(value.sculptToolNavigation?.[tool]&&typeof value.sculptToolNavigation[tool]==='object')p.sculptToolNavigation[tool]=cleanSculptNav(value.sculptToolNavigation[tool]);
 for(const mode of MODES)if(mode!=='all'&&value.workspaceNavigation?.[mode]&&typeof value.workspaceNavigation[mode]==='object')p.workspaceNavigation[mode]=cleanNav(value.workspaceNavigation[mode]);
 if(includePresets&&value.presets&&typeof value.presets==='object') {
  for(const [name,snapshot] of Object.entries(value.presets).filter(([name])=>validPresetName(name)).slice(0,8)){
   const clean=normalizeWorkspacePrefs(snapshot,false);delete clean.presets;p.presets[name]=clean;
  }
 }
 return p;
}
export function createPrefsStore(storage){
 let current=defaultWorkspacePrefs();
 try{current=normalizeWorkspacePrefs(JSON.parse(storage?.getItem(KEY)??'null'));}catch{}
 return {read:()=>structuredClone(current),write:value=>{
   current=normalizeWorkspacePrefs(value);
   try{if(!storage)return false;storage.setItem(KEY,JSON.stringify(current));return true;}catch{return false;}
 }};
}
export function toggleFavorite(prefs,id){
 const p=normalizeWorkspacePrefs(prefs);
 if(!allowedId(id))return p;
 if(p.favorites.includes(id))p.favorites=p.favorites.filter(item=>item!==id);
 else if(p.favorites.length<32)p.favorites.push(id);
 return p;
}
export function assignShortcut(prefs,action,key){
 const p=normalizeWorkspacePrefs(prefs);
 if(!Object.hasOwn(p.shortcuts,action))throw Error('Unknown action');
 if(!keys.has(key))throw Error('Reserved or unsupported shortcut');
 if(Object.entries(p.shortcuts).some(([id,k])=>id!==action&&k===key)||Object.values(p.toolShortcuts).some(map=>Object.values(map).includes(key)))throw Error('Shortcut conflict: choose a different key');
 p.shortcuts[action]=key;
 return p;
}
export function assignToolShortcut(prefs,mode,command,key){
 const p=normalizeWorkspacePrefs(prefs);
 if(!validTool(mode,command))throw Error('Unknown workspace tool');
 const map={...p.toolShortcuts[mode]};
 if(key===''){delete map[command];p.toolShortcuts[mode]=map;return normalizeWorkspacePrefs(p);}
 if(!toolKeys.has(key))throw Error('Reserved or unsupported shortcut');
 if(Object.values(p.shortcuts).includes(key)||Object.entries(map).some(([c,k])=>c!==command&&k===key))throw Error('Shortcut conflict: choose a different key');
 map[command]=key;p.toolShortcuts[mode]=map;return p;
}
export function resolveToolShortcut(prefs,mode,key){
 const p=normalizeWorkspacePrefs(prefs,false);
 return Object.keys(p.toolShortcuts[mode]||{}).find(c=>p.toolShortcuts[mode][c]===key)||null;
}
export function assignToolHold(prefs,mode,command){
 const p=normalizeWorkspacePrefs(prefs);
 if(!Object.hasOwn(toolCommands,mode)||command!==''&&!validTool(mode,command))throw Error('Unknown workspace tool');
 if(command==='')delete p.toolHolds[mode];else p.toolHolds[mode]=command;
 return p;
}
export function resolveToolHold(prefs,mode){
 const p=normalizeWorkspacePrefs(prefs,false);return p.toolHolds[mode]||null;
}
export function rankCommands(commands,query,favorites=[]){
 const parts=String(query??'').toLowerCase().trim().split(/\s+/).filter(Boolean),term=parts.join(' ');
 return commands.map((c,i)=>{
  const label=c.label.toLowerCase(),category=c.category.toLowerCase(),keywords=String(c.keywords??'').toLowerCase(),search=label+' '+category+' '+keywords;
  if(!parts.every(k=>search.includes(k)))return null;
  const name=label.replace(/^\+ /,''); // '+ Mirror' is still an exact match for 'mirror'
  const score=(term&&name===term?1000:term&&name.startsWith(term)?100:0)+(favorites.includes(c.id)?50:0)+(term&&keywords.includes(term)?25:0)+(term&&label.includes(term)?10:0);
  return {c,i,score};
 }).filter(Boolean).sort((a,b)=>b.score-a.score||a.i-b.i).map(x=>x.c);
}
export function navigationProfile(prefs,sculpt,workspace='all'){
 const p=normalizeWorkspacePrefs(prefs,false);
 return sculpt?defaultWorkspacePrefs().navigation:p.workspaceNavigation[workspace]||p.navigation;
}

export function movePanelOrder(order,known,id,direction){
 const all=[...uniqueIds(order,128).filter(key=>known.includes(key)),...uniqueIds(known,128).filter(key=>!order.includes(key))];
 const i=all.indexOf(id),j=i+direction;
 if(![-1,1].includes(direction)||i<0||j<0||j>=all.length)return all;
 [all[i],all[j]]=[all[j],all[i]];return all;
}
export function saveLayoutPreset(prefs,name){
 if(!validPresetName(name))throw Error('Invalid preset name');
 const p=normalizeWorkspacePrefs(prefs);
 if(!Object.hasOwn(p.presets,name)&&Object.keys(p.presets).length>=8)throw Error('At most eight presets; remove one first');
 const snapshot=normalizeWorkspacePrefs(p,false);delete snapshot.presets;p.presets[name]=snapshot;
 return p;
}
export function applyLayoutPreset(prefs,name){
 const p=normalizeWorkspacePrefs(prefs);
 if(!Object.hasOwn(p.presets,name))throw Error('Preset not found');
 return normalizeWorkspacePrefs({...p.presets[name],presets:p.presets});
}
export function removeLayoutPreset(prefs,name){
 const p=normalizeWorkspacePrefs(prefs);delete p.presets[name];return p;
}
export function keyFromEvent(e){
 if(e.altKey||e.shiftKey||e.isComposing||e.repeat)return '';
 return (e.ctrlKey||e.metaKey?'ctrl+':'')+String(e.key).toLowerCase();
}
export const shortcutChoices=Object.freeze([...keys]);
export function radialLayout(count,size,button){
 if(!Number.isInteger(count)||count<3||count>8)throw Error('Count must be between 3 and 8');
 if(!Number.isFinite(size)||!Number.isFinite(button)||button<44||size<3*button)throw Error('Insufficient radial space');
 return Array.from({length:count},(_,i)=>{
  const angle=-Math.PI/2+i*2*Math.PI/count, radius=(size-button)/2-2;
  return {x:size/2+radius*Math.cos(angle),y:size/2+radius*Math.sin(angle)};
 });
}
export function walkthroughStep(index,delta,count){
 if(!Number.isInteger(index)||![-1,1].includes(delta)||!Number.isInteger(count)||count<1)throw Error('Invalid walkthrough step');
 return Math.max(0,Math.min(count-1,index+delta));
}


function node(tag,text='',attrs={}){
 const element=document.createElement(tag);
 if(text)element.textContent=text;
 for(const [key,value] of Object.entries(attrs))element.setAttribute(key,String(value));
 return element;
}
function selectField(panel,id,label,choices,initial,onChange){
 const field=node('label',label,{for:id});
 const select=node('select','',{id});
 select.replaceChildren(...choices.map(([value,text])=>new Option(text,value)));
 select.value=String(initial);
 select.onchange=()=>onChange(select.value,select);
 field.append(select);panel.append(field);return select;
}
function localStorageOrNull(){try{return window.localStorage;}catch{return null;}}
function labelFor(key){return key.replace('ctrl+','Ctrl + ').replace(/^[a-z]$/,k=>k.toUpperCase());}
export function mountWorkspacePreferences(view,{mode,panels,layout,notify,locate,commandCatalog,commandButton,settingsChanged}){
 const storage=createPrefsStore(localStorageOrNull());
 let prefs=storage.read();
 view.resolveSculptGestureProfile=()=>sculptGestureProfile(prefs,view.sculptSettings.brush,view.sculptSettings.mode);
 view.resolvePickGestureProfile=tool=>resolvePickGesture(prefs,tool);
 view.resolveEditGestureProfile=tool=>resolveEditGesture(prefs,tool);
 const el=id=>document.getElementById(id),shell=document.querySelector('.app-shell'),workspace=document.querySelector('main.workspace');
 const editor=workspace.querySelector('.editor-panel'),preview=workspace.querySelector('.preview-panel'),mcp=el('mcp-heading')?.closest('section');
 const originalMainNext=workspace.nextElementSibling;
 const bar=preview.querySelector('.workbar');
 const panelSet=new Set(panels.map(([panel])=>panel));
 const movable=Array.from(preview.children).filter(panel=>panelSet.has(panel)&&panel.dataset.gap17Panel);
 const knownPanels=movable.map(panel=>panel.dataset.gap17Panel);
 const panelAnchors=new Map(movable.map(panel=>{const anchor=document.createComment('workspace tool '+panel.dataset.gap17Panel);panel.before(anchor);return [panel.dataset.gap17Panel,anchor];}));
 let currentOrder='';
 function applyPanelOrder(){
  const ids=[...prefs.panelOrder.filter(id=>knownPanels.includes(id)),...knownPanels.filter(id=>!prefs.panelOrder.includes(id))];
  const key=ids.join(':');if(key===currentOrder)return;currentOrder=key;
  const lookup=new Map(movable.map(panel=>[panel.dataset.gap17Panel,panel]));
  for(const [i,id] of ids.entries())panelAnchors.get(knownPanels[i]).after(lookup.get(id));
 }
 const css=node('link','',{rel:'stylesheet',href:new URL('../gap17-workspace.css',import.meta.url).href});document.head.append(css);
 const walkthrough=node('button','Learn',{type:'button',id:'gap17-learn','aria-haspopup':'dialog','aria-controls':'gap17-walkthrough'});
 bar.append(walkthrough);
 const settings=node('button','Layout',{type:'button',id:'gap17-layout', 'aria-haspopup':'dialog','aria-controls':'gap17-settings'});
 bar.append(settings);
 const quick=node('button','Quick',{type:'button',id:'gap17-quick','aria-haspopup':'dialog','aria-controls':'gap17-quick-dialog'});
 bar.append(quick);
 const toolHold=node('button','Hold tool',{type:'button',id:'gap17-tool-hold','aria-label':'Activate assigned tool shortcut'});
 toolHold.hidden=true;bar.append(toolHold);
 const script=node('button','Script',{type:'button',id:'gap17-script','aria-label':'Jump to model script'});
 bar.append(script);script.onclick=()=>{if(document.body.classList.contains('focus-view'))el('focus-view').click();editor.scrollIntoView({block:'start'});el('code-editor').focus({preventScroll:true});};
 const jump=node('button','Model',{type:'button',id:'gap17-jump','aria-label':'Jump to model viewport'});
 document.querySelector('.action-group').append(jump);
 jump.onclick=()=>{preview.querySelector('#viewport').scrollIntoView({block:'center'});el('viewport-canvas').focus({preventScroll:true});};
 const favorites=node('nav','',{id:'gap17-favorites','aria-label':'Favorite tool shortcuts'});
 bar.after(favorites);
 const dialog=node('dialog','',{id:'gap17-settings', 'aria-labelledby':'gap17-settings-title'});
 const quickDialog=node('dialog','',{id:'gap17-quick-dialog','aria-labelledby':'gap17-quick-title'});
 const guide=node('dialog','',{id:'gap17-walkthrough','aria-labelledby':'gap17-guide-title'});
 document.body.append(dialog,quickDialog,guide);
 const status=node('p','',{id:'gap17-setting-status',role:'status','aria-live':'polite'});
 const canvas=el('viewport-canvas'),caption=preview.querySelector('.viewport-caption');
 const instructions=node('span','',{id:'gap17-canvas-instructions',role:'status','aria-live':'polite'});
 // One short, visible status is also read by assistive tech instead of a stale generic canvas caption.
 caption.replaceChildren(instructions);
 canvas.setAttribute('aria-describedby','gap17-canvas-instructions');
 function refreshCanvasInstructions(){
  let message='Drag to orbit or pan. Pinch to zoom. Quick opens camera buttons.';
  if(view.sculptMode){
   const {one,two}=view.resolveSculptGestureProfile();
   const single=one==='brush'?'Finger edits':one==='pan'?'Finger pans':'Finger orbits';
   const multi={'zoom-pan-twist':'zoom, pan & twist','zoom-pan':'zoom & pan','zoom-orbit':'zoom & orbit','zoom-only':'zoom only'}[two];
   message=single+' · Pen/mouse edits · Two fingers: '+multi+'.';
  }else if(view.editGestureTool?.()){
   const profile=view.resolveEditGestureProfile(view.editGestureTool());
   message=(profile.one==='edit'?'Finger edits':profile.one==='pan'?'Finger pans':'Finger orbits')+' · Pen/mouse edits · Two fingers cancel'+(profile.two==='none'?'.':' then navigate.');
  }else if(!view.paint&&!view.weights&&Object.hasOwn(pickTools,view.pickGestureTool?.())){
   const p=view.resolvePickGestureProfile(view.pickGestureTool());
   message=(p.tap==='select'?'Tap to edit':'Finger navigation only; mouse/pen edit')+' · Drag: '+p.one+' · Pinch: '+p.two.replace('zoom-','zoom + ')+'.';
  }
  if(instructions.textContent!==message)instructions.textContent=message;
 }
 const keysHelp=Array.from(el('command-box').querySelectorAll(':scope > p')).find(p=>p.textContent.includes('Ctrl K'));
 const media=window.matchMedia('(min-width: 900px), (orientation: landscape) and (min-width: 620px)');
 const observed=new MutationObserver(()=>{if(!view.activePointers?.size)applyNavigation();});
 observed.observe(el('sculpt-mode-toggle'),{attributes:true,childList:true,subtree:true});
 const touchConstants={orbit:view.controls.touches.ONE,pan:undefined,'zoom-pan':view.controls.touches.TWO,'zoom-orbit':undefined};
 // Three TOUCH enum values are shared with OrbitControls; derive the alternate mapping from the bundled module.
 import('../vendor/three/build/three.module.js').then(({TOUCH})=>{touchConstants.pan=TOUCH.PAN;touchConstants['zoom-orbit']=TOUCH.DOLLY_ROTATE;applyNavigation();}).catch(()=>{});
 let appliedNavigation='';
 function applyNavigation(){
  if(view.activePointers?.size||view.editGestureNavigationActive?.())return;
  refreshCanvasInstructions();
  const pickTool=view.sculptMode||view.paint||view.weights?null:view.pickGestureTool?.();
  const nav=Object.hasOwn(pickTools,pickTool)?resolvePickGesture(prefs,pickTool):navigationProfile(prefs,view.sculptMode||view.paint||view.weights,mode.value);
  const one=touchConstants[nav.one]??touchConstants.orbit,two=touchConstants[nav.two]??touchConstants['zoom-pan'];
  const key=[one,two,nav.speed].join(':');
  if(key===appliedNavigation)return;
  appliedNavigation=key;
  view.controls.touches.ONE=one;view.controls.touches.TWO=two;
  view.controls.rotateSpeed=nav.speed;view.controls.panSpeed=nav.speed;view.controls.zoomSpeed=nav.speed;
 }
 document.addEventListener('click',()=>queueMicrotask(applyNavigation));
 document.addEventListener('change',()=>queueMicrotask(applyNavigation));
 mode.addEventListener('change',()=>queueMicrotask(applyNavigation));
 for(const event of ['pointerup','pointercancel','lostpointercapture'])el('viewport-canvas').addEventListener(event,()=>queueMicrotask(()=>{applyNavigation();if(document.body.dataset.gap17Wide!==String(media.matches))applyLayout();}));
 function runTool(command){
  if(!validTool(mode.value,command)||view.activePointers?.size||view.sculptStroke||view.paint?.drawing||view.weights?.drawing||document.querySelector('dialog[open]')){notify('Finish the active edit before switching tools.');return false;}
  if(['object','vertex','edge','face'].includes(command)){
   const target=preview.querySelector('[data-component-mode="'+command+'"]');
   if(!target||target.disabled)return false;
   target.click();return true;
  }
  if(command.startsWith('brush-')){
   const target=el('sculpt-brush'),brush=command.slice(6);
   if(!view.sculptMode||target.disabled||![...target.options].some(o=>o.value===brush))return false;
   target.value=brush;target.dispatchEvent(new Event('change',{bubbles:true}));return true;
  }
  const id=command==='sculpt-toggle'?'sculpt-mode-toggle':command;
  const target=el(id);if(!target||target.disabled)return false;
  target.click();return true;
 }
 function refreshToolHold(){
  const command=resolveToolHold(prefs,mode.value);
  toolHold.hidden=!command;
  if(command){toolHold.textContent='Hold: '+toolCommands[mode.value][command];toolHold.setAttribute('aria-label','Hold or keyboard activate '+toolCommands[mode.value][command]);}
 }
 let holdContact=null;
 function cancelHold(){holdContact=null;toolHold.removeAttribute('data-holding');}
 toolHold.addEventListener('pointerdown',e=>{
  if(e.button!==0||!e.isPrimary||holdContact)return;
  holdContact={id:e.pointerId,start:performance.now(),x:e.clientX,y:e.clientY,mode:mode.value,command:resolveToolHold(prefs,mode.value)};
  toolHold.setAttribute('data-holding','true');
 });
 toolHold.addEventListener('pointermove',e=>{if(holdContact?.id===e.pointerId&&Math.hypot(e.clientX-holdContact.x,e.clientY-holdContact.y)>12)cancelHold();});
 toolHold.addEventListener('pointerleave',cancelHold);
 toolHold.addEventListener('contextmenu',e=>e.preventDefault());
 toolHold.addEventListener('pointercancel',cancelHold);
 toolHold.addEventListener('pointerup',e=>{
  const held=holdContact;
  if(held?.id!==e.pointerId)return;
  cancelHold();
  if(performance.now()-held.start<420){notify('Hold the tool shortcut until release.');return;}
  if(held.mode===mode.value&&held.command===resolveToolHold(prefs,mode.value))runTool(held.command);
 });
 // Keyboard and assistive technology activation remains single-step.
 toolHold.addEventListener('click',e=>{
  if(e.detail!==0||e.pointerType)return;
  runTool(resolveToolHold(prefs,mode.value));
 });
 window.addEventListener('blur',cancelHold);
 window.addEventListener('sculta-native-pause',cancelHold);
 window.addEventListener('sculta-native-pause',()=>queueMicrotask(applyNavigation));
 function applyLayout(){
  const wide=media.matches;if(view.activePointers?.size||view.sculptStroke||view.paint?.drawing||view.weights?.drawing)return;
  const oldLayout=[document.body.dataset.gap17Layout,document.body.dataset.gap17Dock,document.body.dataset.gap17Density,document.body.dataset.gap17Split,document.body.dataset.gap17Wide].join(':');
  const nextLayout=[prefs.layout,prefs.dock,prefs.density,prefs.split,String(wide)].join(':');
  document.body.dataset.gap17Layout=prefs.layout;
  document.body.dataset.gap17Dock=prefs.dock;
  document.body.dataset.gap17Density=prefs.density;
  document.body.dataset.gap17Split=prefs.split;
  document.body.dataset.gap17Wide=String(wide);
  const firstPreview=wide?prefs.dock==='right':prefs.layout==='studio';
  if(firstPreview&&workspace.firstElementChild!==preview)workspace.prepend(preview);
  else if(!firstPreview&&workspace.firstElementChild!==editor)workspace.insertBefore(editor,preview);
  if(prefs.layout==='studio'&&mcp&&workspace.nextElementSibling!==mcp)shell.insertBefore(workspace,mcp);
  else if(prefs.layout==='classic'&&workspace.nextElementSibling!==originalMainNext)shell.insertBefore(workspace,originalMainNext);
  if(keysHelp)keysHelp.textContent=labelFor(prefs.shortcuts.find)+' · Find   '+labelFor(prefs.shortcuts.full)+' · Full view   '+labelFor(prefs.shortcuts.quick)+' · Quick actions   Esc · Exit   Ctrl + Z · Undo   Ctrl + Shift + Z · Redo';
  applyPanelOrder();
  if(oldLayout!==nextLayout)view.resize();
 }
 function applyCollapsed(){
  const list=prefs.collapsed[mode.value]||[];
  for(const [panel] of panels){
   const id=panel.dataset.gap17Panel;
   if(!id)continue;
   if(panel.matches('details')){if(prefs.collapsed[mode.value])panel.open=!list.includes(id);continue;}
   const toggle=panel.querySelector(':scope > .fold-section');
   const collapsed=list.includes(id);
   panel.classList.toggle('collapsed-tool',collapsed);
   toggle?.setAttribute('aria-expanded',String(!collapsed));
  }
 }
 function save(next,{announce=false,rerender=true}={}){
  prefs=normalizeWorkspacePrefs(next);
  const persisted=storage.write(prefs);
  if(announce)status.textContent=persisted?'Saved on this device.':'Applied for this session; device storage unavailable.';
  if(rerender){applyLayout();applyNavigation();renderFavorites();refreshToolHold();settingsChanged?.();}
 }
 function renderFavorites(){
  favorites.replaceChildren();
  const byId=new Map(commandCatalog().map(x=>[x.id,x]));
  for(const id of prefs.favorites){
   const c=byId.get(id); if(!c)continue;
   const b=node('button',c.label,{type:'button','aria-label':'Locate '+c.label+' in '+c.category});
   b.onclick=()=>locate(c); favorites.append(b);
  }
  favorites.hidden=!favorites.childElementCount;
 }
 function dialogHeader(host,id,title){
  const header=node('header','',{class:'gap17-dialog-header'});
  const h=node('h2',title,{id});
  const close=node('button','Close',{type:'button','aria-label':'Close '+title.toLowerCase()});
  close.onclick=()=>host.close(); header.append(h,close);host.append(header);
 }
 let navigationScope='all',sculptNavigationScope='all',pickScope='vertex',editScope='texture-paint';
 function preferencePanel(){
  dialog.replaceChildren();dialogHeader(dialog,'gap17-settings-title','Workspace layout');
  dialog.append(node('p','Personalize the editor. These preferences are local and never change the model.'));
  const fields=node('div','',{class:'gap17-field-grid'});
  const set=(field,value)=>save({...prefs,[field]:value},{announce:true});
  selectField(fields,'gap17-layout-style','Workspace',[['studio','Viewport first'],['classic','Classic order']],prefs.layout,v=>set('layout',v));
  selectField(fields,'gap17-dock','Script dock (wide screens)',[['auto','Automatic'],['left','Left'],['right','Right']],prefs.dock,v=>set('dock',v));
  selectField(fields,'gap17-split','Split size',[['balanced','Balanced'],['viewport','Wider viewport'],['script','Wider script']],prefs.split,v=>set('split',v));
  selectField(fields,'gap17-density','Touch targets',[['standard','Standard · 44 px'],['comfortable','Comfortable · 52 px']],prefs.density,v=>set('density',v));
  dialog.append(fields);
  dialog.append(node('h3','Tool panel order'));
  const orderFields=node('div','',{class:'gap17-field-grid'});
  const catalog=()=>[...prefs.panelOrder.filter(id=>knownPanels.includes(id)),...knownPanels.filter(id=>!prefs.panelOrder.includes(id))].map(id=>[id,movable.find(panel=>panel.dataset.gap17Panel===id)?.querySelector(':scope > summary,:scope > .fold-section')?.textContent||id]);
  const panelPicker=selectField(orderFields,'gap17-panel-order','Panel order (first shown first)',catalog(),catalog()[0]?.[0]||'',()=>{});
  const move=(direction)=>{const id=panelPicker.value;save({...prefs,panelOrder:movePanelOrder(prefs.panelOrder,knownPanels,id,direction)},{announce:true});panelPicker.replaceChildren(...catalog().map(([key,title])=>new Option(title,key)));panelPicker.value=id;};
  const up=node('button','Move earlier',{type:'button',id:'gap17-panel-earlier'}),down=node('button','Move later',{type:'button',id:'gap17-panel-later'});
  up.onclick=()=>move(-1);down.onclick=()=>move(1);orderFields.append(up,down);dialog.append(orderFields);
  dialog.append(node('h3','Viewport gestures'));
  dialog.append(node('p','Object navigation uses these mappings. Specific sculpt, component, retopology, texture and weight gesture controls appear below.'));
  const gesture=node('div','',{class:'gap17-field-grid'});
  selectField(gesture,'gap17-navigation-scope','Gesture profile',[['all','Default across workspaces'],...Array.from(mode.options).filter(o=>o.value!=='all').map(o=>[o.value,o.text])],navigationScope,v=>{navigationScope=v;preferencePanel();el('gap17-navigation-scope').focus();});
  const currentNav=navigationProfile(prefs,false,navigationScope);
  const nav=(name,value)=>{
   if(navigationScope==='all')save({...prefs,navigation:{...prefs.navigation,[name]:value}},{announce:true});
   else save({...prefs,workspaceNavigation:{...prefs.workspaceNavigation,[navigationScope]:{...currentNav,...prefs.workspaceNavigation[navigationScope],[name]:value}}},{announce:true});
  };
  selectField(gesture,'gap17-one','One-finger drag',[['orbit','Orbit'],['pan','Pan']],currentNav.one,v=>nav('one',v));
  selectField(gesture,'gap17-two','Two-finger drag',[['zoom-pan','Zoom + pan'],['zoom-orbit','Zoom + orbit']],currentNav.two,v=>nav('two',v));
  selectField(gesture,'gap17-speed','Navigation sensitivity',[['0.5','Precise · 0.5×'],['1','Normal · 1×'],['1.5','Fast · 1.5×']],currentNav.speed,v=>nav('speed',Number(v)));
  if(navigationScope!=='all'){
   const inherit=node('button','Use default for this workspace',{type:'button',id:'gap17-navigation-inherit'});
   inherit.onclick=()=>{const profiles={...prefs.workspaceNavigation};delete profiles[navigationScope];save({...prefs,workspaceNavigation:profiles},{announce:true});preferencePanel();};
   gesture.append(inherit);
  }
  dialog.append(gesture,node('h3','Sculpt canvas gestures'));
  dialog.append(node('p','One finger can edit or navigate; a primary mouse button and pen always edit. Two fingers cancel any unfinished brush or mask edit before navigating. Lift both fingers before starting another stroke. If you use only your fingers, keep Brush / mask selected.'));
  const sculptFields=node('div','',{class:'gap17-field-grid'});
  selectField(sculptFields,'gap17-sculpt-scope','Sculpt gesture profile',[['all','Default for sculpt'],...SCULPT_BRUSH_LIBRARY.map(({id,label})=>[id,label]),['mask-paint','Mask paint'],['mask-erase','Mask erase']],sculptNavigationScope,value=>{
   sculptNavigationScope=value;preferencePanel();el('gap17-sculpt-scope').focus();
  });
  const currentSculpt=cleanSculptNav(prefs.sculptToolNavigation[sculptNavigationScope]||prefs.sculptNavigation);
  const sculptNav=(name,value)=>save(assignSculptGesture(prefs,sculptNavigationScope,{...cleanSculptNav(prefs.sculptToolNavigation[sculptNavigationScope]||prefs.sculptNavigation),[name]:value}),{announce:true});
  selectField(sculptFields,'gap17-sculpt-one','One-finger drag (sculpt)',sculptOne,currentSculpt.one,v=>sculptNav('one',v));
  selectField(sculptFields,'gap17-sculpt-two','Two-finger drag (sculpt)',sculptTwo,currentSculpt.two,v=>sculptNav('two',v));
  selectField(sculptFields,'gap17-sculpt-speed','Sculpt navigation sensitivity',[['0.5','Precise · 0.5×'],['1','Normal · 1×'],['1.5','Fast · 1.5×']],currentSculpt.speed,v=>sculptNav('speed',Number(v)));
  const resetGesture=node('button',sculptNavigationScope==='all'?'Restore sculpt gesture defaults':'Use sculpt default for this tool',{type:'button',id:'gap17-sculpt-reset'});
  resetGesture.onclick=()=>{save(assignSculptGesture(prefs,sculptNavigationScope,null),{announce:true});preferencePanel();el('gap17-sculpt-reset').focus();};
  sculptFields.append(resetGesture);
  dialog.append(sculptFields,node('h3','Selection and retopology gestures'));
  dialog.append(node('p','One-finger drag and two-finger pinch move the camera. Select whether a short tap edits; camera movement and multi-touch never create a pick. Mouse and pen selection remain available.'));
  const pickFields=node('div','',{class:'gap17-field-grid'});
  selectField(pickFields,'gap17-pick-scope','Pick tool',Object.entries(pickTools),pickScope,v=>{pickScope=v;preferencePanel();el('gap17-pick-scope').focus();});
  const pick=(key,value)=>save(assignPickGesture(prefs,pickScope,{...resolvePickGesture(prefs,pickScope),[key]:value}),{announce:true});
  const p=resolvePickGesture(prefs,pickScope);
  selectField(pickFields,'gap17-pick-one','Drag (pick tools)',pickChoices.one,p.one,v=>pick('one',v));
  selectField(pickFields,'gap17-pick-two','Pinch (pick tools)',pickChoices.two,p.two,v=>pick('two',v));
  selectField(pickFields,'gap17-pick-tap','Finger tap',pickChoices.tap,p.tap,v=>pick('tap',v));
  const speedChoices=[['0.5','Precise · 0.5×'],['1','Normal · 1×'],['1.5','Fast · 1.5×']];
  selectField(pickFields,'gap17-pick-speed','Pick navigation sensitivity',speedChoices,p.speed,v=>pick('speed',Number(v)));
  const pickReset=node('button','Restore this pick tool default',{type:'button',id:'gap17-pick-reset'});
  pickReset.onclick=()=>{save(assignPickGesture(prefs,pickScope,null),{announce:true});preferencePanel();el('gap17-pick-reset').focus();};
  pickFields.append(pickReset);
  dialog.append(pickFields,node('h3','Texture and weight canvas gestures'));
  dialog.append(node('p','These map gestures on the 3D viewport. UV map painting stays editable. A second touch cancels the pending edit; pen and primary mouse always edit.'));
  const editFields=node('div','',{class:'gap17-field-grid'});
  selectField(editFields,'gap17-edit-scope','Paint tool',Object.entries(editTools),editScope,v=>{editScope=v;preferencePanel();el('gap17-edit-scope').focus();});
  const editNav=(key,value)=>save(assignEditGesture(prefs,editScope,{...resolveEditGesture(prefs,editScope),[key]:value}),{announce:true});
  const e=resolveEditGesture(prefs,editScope);
  selectField(editFields,'gap17-edit-one','One finger (paint)',editOne,e.one,v=>editNav('one',v));
  selectField(editFields,'gap17-edit-two','Two fingers (paint)',editTwo,e.two,v=>editNav('two',v));
  selectField(editFields,'gap17-edit-speed','Paint navigation sensitivity',speedChoices,e.speed,v=>editNav('speed',Number(v)));
  const editReset=node('button','Restore this paint tool default',{type:'button',id:'gap17-edit-reset'});
  editReset.onclick=()=>{save(assignEditGesture(prefs,editScope,null),{announce:true});preferencePanel();el('gap17-edit-reset').focus();};
  editFields.append(editReset);
  dialog.append(editFields,node('h3','Keyboard shortcuts'));
  const shortcuts=node('div','',{class:'gap17-field-grid'});
  for(const [action,label] of [['find','Find tools'],['full','Full viewport'],['quick','Quick actions']]){
   selectField(shortcuts,'gap17-key-'+action,label,shortcutChoices.map(k=>[k,labelFor(k)]),prefs.shortcuts[action],(key,s)=>{
    try{save(assignShortcut(prefs,action,key),{announce:true});}
    catch(e){s.value=prefs.shortcuts[action];status.textContent=e.message;}
   });
  }
  dialog.append(shortcuts,node('p','Shortcuts are ignored while typing. Undo/redo remain Ctrl + Z / Ctrl + Shift + Z.'),node('h3','Edit tool shortcuts'));
  dialog.append(node('p','Configure the current workspace’s safe tool selection or playback shortcuts. No transform, brush stroke or export runs automatically. Canvas gestures are configured separately above.'));
  if(Object.hasOwn(toolCommands,mode.value)){
   const toolFields=node('div','',{class:'gap17-field-grid'});
   for(const [command,label] of Object.entries(toolCommands[mode.value])){
    selectField(toolFields,'gap17-tool-key-'+command,label,[['','Unassigned'],...[...toolKeys].map(k=>[k,labelFor(k)])],prefs.toolShortcuts[mode.value]?.[command]||'',(k,s)=>{
     try{save(assignToolShortcut(prefs,mode.value,command,k),{announce:true});}catch(e){s.value=prefs.toolShortcuts[mode.value]?.[command]||'';status.textContent=e.message;}
    });
   }
   selectField(toolFields,'gap17-tool-hold-select','Toolbar hold gesture',[['','No shortcut'],...Object.entries(toolCommands[mode.value])],prefs.toolHolds[mode.value]||'',command=>save(assignToolHold(prefs,mode.value,command),{announce:true}));
   dialog.append(toolFields);
  }else dialog.append(node('p','Use Modeling, Sculpt or Animation workspace to assign tool shortcuts.'));
  dialog.append(node('h3','Saved layouts'));
  const presets=node('div','',{class:'gap17-field-grid'});
  const presetLabel=node('label','Preset name',{for:'gap17-preset-name'});
  const presetName=node('input','',{type:'text',id:'gap17-preset-name',maxlength:'32',placeholder:'e.g. Sculpt studio'});
  presetLabel.append(presetName);presets.append(presetLabel);
  const savePreset=node('button','Save current layout',{type:'button',id:'gap17-preset-save'});
  const presetSelect=selectField(presets,'gap17-preset-select','Saved layout',[['','Choose preset'],...Object.keys(prefs.presets).map(name=>[name,name])],'',()=>{});
  function updatePresetList(name){
   presetSelect.replaceChildren(new Option('Choose preset',''),...Object.keys(prefs.presets).map(n=>new Option(n,n)));presetSelect.value=name;
  }
  savePreset.onclick=()=>{
   const name=presetName.value.trim();
   try{if(Object.hasOwn(prefs.presets,name)&&!window.confirm('Replace layout preset '+name+'?'))return;save(saveLayoutPreset(prefs,name),{announce:true});updatePresetList(name);}
   catch(e){status.textContent=e.message;}
  };
  presets.append(savePreset);
  const loadPreset=node('button','Apply saved layout',{type:'button',id:'gap17-preset-apply'});
  loadPreset.onclick=()=>{try{save(applyLayoutPreset(prefs,presetSelect.value),{announce:true});applyCollapsed();preferencePanel();}catch(e){status.textContent=e.message;}};
  presets.append(loadPreset);
  const deletePreset=node('button','Remove saved layout',{type:'button',id:'gap17-preset-remove'});
  deletePreset.onclick=()=>{if(!presetSelect.value)return;save(removeLayoutPreset(prefs,presetSelect.value),{announce:true});updatePresetList('');};
  presets.append(deletePreset);dialog.append(presets);
  const reset=node('button','Restore layout defaults',{type:'button',id:'gap17-reset-layout'});
  reset.onclick=()=>{save({...defaultWorkspacePrefs(),presets:prefs.presets},{announce:true});for(const [panel] of panels)if(panel.matches('details'))panel.open=false;applyCollapsed();preferencePanel();};
  dialog.append(reset,status);
 }
 settings.onclick=()=>{preferencePanel();dialog.showModal();};
 dialog.addEventListener('close',()=>settings.focus());
 function quickActions(){
  quickDialog.replaceChildren();dialogHeader(quickDialog,'gap17-quick-title','Quick actions');
  quickDialog.append(node('p','Change camera, undo or redo here. Tool names take you to the editor control without running it.'));
  const views=node('div','',{class:'gap17-quick-grid'});
  for(const button of el('viewport').querySelectorAll('[data-view]')){
   const b=node('button',button.textContent.trim(),{type:'button','aria-label':button.textContent.trim()+' camera view'});
   b.onclick=()=>{quickDialog.close();button.click();};views.append(b);
  }
  const radial=node('section','',{class:'gap17-radial','aria-label':'Radial camera and editing shortcuts'});
  const selection=view.selectedObject?.name||'No selected mesh';
  const center=node('span','Camera',{class:'gap17-radial-center','aria-hidden':'true'});
  radial.append(center);
  const choices=[...views.children];
  const extra=node('button','Find',{type:'button','aria-label':'Find tools'});
  extra.onclick=()=>{quickDialog.close();commandButton.click();};
  choices.push(extra);
  for(const [i,p] of radialLayout(choices.length,224,60).entries()){const b=choices[i];b.classList.add('gap17-radial-choice');b.style.left=(p.x/2.24)+'%';b.style.top=(p.y/2.24)+'%';radial.append(b);}
  quickDialog.append(node('p',selection,{class:'gap17-quick-context',role:'status'}),radial);
  const controls=node('div','',{class:'gap17-quick-grid'});
  for(const id of ['undo-button','redo-button','fold-tools']){
   const target=el(id);const b=node('button',target.textContent.trim(),{type:'button'});
   b.disabled=target.disabled;b.onclick=()=>{quickDialog.close();target.click();};controls.append(b);
  }
  quickDialog.append(controls,node('h3','Precise camera movement'));
  const nudgeGrid=node('div','',{class:'gap17-quick-grid'});
  const nudgeLabels=[['orbit-left','Orbit camera left'],['orbit-right','Orbit camera right'],['orbit-up','Orbit camera up'],['orbit-down','Orbit camera down'],
   ['pan-left','Pan camera left'],['pan-right','Pan camera right'],['pan-up','Pan camera up'],['pan-down','Pan camera down'],['zoom-in','Zoom camera in'],['zoom-out','Zoom camera out']];
  const nudgeStatus=node('p','',{role:'status','aria-live':'polite',id:'gap17-camera-status'});
  for(const [action,label] of nudgeLabels){
   const b=node('button',label,{type:'button'});
   b.disabled=!view.modelRoot||Boolean(view.activePointers?.size||view.sculptStroke||view.shapeDrag||view.weights?.drawing||view.paint?.drawing);
   b.onclick=()=>{nudgeStatus.textContent=view.nudgeCamera(action)?label+' applied.':'Finish the active edit before moving the camera.';};
   nudgeGrid.append(b);
  }
  quickDialog.append(nudgeGrid,nudgeStatus);
  const context=node('h3','Tools for '+mode.options[mode.selectedIndex].text);quickDialog.append(context);
  const cmds=commandCatalog().filter(c=>c.kind==='panel'&&(mode.value==='all'||c.modes?.includes(mode.value)));
  const panelList=node('div','',{class:'gap17-quick-grid'});
  for(const c of cmds){const b=node('button',c.label,{type:'button'});b.onclick=()=>{quickDialog.close();locate(c);};panelList.append(b);}
  quickDialog.append(panelList);quickDialog.showModal();
 }
 quick.onclick=quickActions;
 const steps=[
  {title:'Move around the model',body:'Use one finger to orbit, pinch to zoom, or choose a camera view. Open the viewport without changing any geometry.',id:'viewport-canvas'},
  {title:'Choose a modeling tool',body:'Open a workspace to filter the editor, then locate a command using Find. Finding a command never executes it.',id:'commands'},
  {title:'Select an editing mode',body:'Object, Vertex, Edge and Face modes work on different selections. Choose the mode before selecting geometry.',id:'component:object'},
  {title:'Save an editable copy',body:'Select Sculta project in Export format, then choose Export yourself. The tutorial never saves or replaces a scene.',id:'export-format'}
 ];
 let guideIndex=0;
 function renderGuide(){
  guide.replaceChildren();dialogHeader(guide,'gap17-guide-title','First edit walkthrough');
  const step=steps[guideIndex];
  guide.append(node('p','Step '+(guideIndex+1)+' of '+steps.length,{role:'status','aria-live':'polite'}),node('h3',step.title),node('p',step.body));
  const go=node('button','Locate this control',{type:'button',id:'gap17-guide-go'});
  go.onclick=()=>{
   guide.close();
   const command=commandCatalog().find(c=>c.id===step.id||c.id==='global:'+step.id);
   if(command)locate(command);
   else {const target=el(step.id);target?.scrollIntoView({block:'center'});target?.focus({preventScroll:true});}
  };
  guide.append(go);
  const nav=node('div','',{class:'gap17-guide-nav'});
  const back=node('button','Previous',{type:'button',id:'gap17-guide-prev'});
  const next=node('button',guideIndex===steps.length-1?'Finish':'Next',{type:'button',id:'gap17-guide-next'});
  back.disabled=guideIndex===0;
  back.onclick=()=>{guideIndex=walkthroughStep(guideIndex,-1,steps.length);renderGuide();el('gap17-guide-prev').focus();};
  next.onclick=()=>{if(guideIndex===steps.length-1){guideIndex=0;guide.close();return;}guideIndex=walkthroughStep(guideIndex,1,steps.length);renderGuide();el('gap17-guide-next').focus();};
  nav.append(back,next);guide.append(nav);
 }
 walkthrough.onclick=()=>{renderGuide();guide.showModal();};


 media.addEventListener?.('change',applyLayout);
 mode.addEventListener('change',()=>{cancelHold();applyCollapsed();renderFavorites();refreshToolHold();});
 for(const [panel] of panels){
  const record=()=>{const ids=panels.filter(([p])=>(p.matches('details')?!p.open:p.classList.contains('collapsed-tool'))&&p.dataset.gap17Panel).map(([p])=>p.dataset.gap17Panel);save({...prefs,collapsed:{...prefs.collapsed,[mode.value]:ids}},{rerender:false});};
  if(panel.matches('details'))panel.querySelector(':scope > summary')?.addEventListener('click',()=>setTimeout(record)); // a microtask would run before <details> toggles
  else panel.querySelector(':scope > .fold-section')?.addEventListener('click',record);
 }
 applyLayout();applyCollapsed();applyNavigation();renderFavorites();refreshToolHold();
 return {get prefs(){return structuredClone(prefs);},favorite(id){save(toggleFavorite(prefs,id),{rerender:false});renderFavorites();},quickActions,applyCollapsed,applyNavigation,
  keyboardAction(e){const key=keyFromEvent(e);const action=Object.keys(prefs.shortcuts).find(k=>prefs.shortcuts[k]===key);
   if(action==='find')commandButton.click();else if(action==='full')el('focus-view').click();else if(action==='quick')quickActions();else {const command=resolveToolShortcut(prefs,mode.value,key);if(!command)return false;runTool(command);}return true;}};
}
