// Bottom bar, pull-up tool sheet and Project page. The tools themselves live in their own modules.
const el=id=>document.getElementById(id);
const sheet=el('bench-sheet'),handle=el('sheet-handle'),mode=el('workspace');
const SIZES=['peek','half','full'];
const START=new URLSearchParams(location.search).get('workspace')||'model';
let size='half';

function setSize(next){
  size=next;document.body.dataset.sheet=next;sheet.style.height='';
  handle.setAttribute('aria-expanded',String(next!=='peek'));
  handle.firstElementChild.textContent=next==='peek'?'Pull up for tools':next==='half'?'Pull up for more, down for less':'Pull down to see the model';
}
function setProject(open){
  document.body.classList.toggle('project-open',open);
  el('project-toggle').setAttribute('aria-expanded',String(open));
  if(open&&size!=='full')setSize('full');
  else if(!open&&size==='full')setSize('half');
  if(open)el('sheet-scroll').scrollTop=0;
}
document.addEventListener('sculta-reveal',({target})=>{
  if(target.closest('#project-page')){if(!document.body.classList.contains('project-open'))setProject(true);return;}
  if(document.body.classList.contains('project-open'))setProject(false);
  if(target.closest('#sheet-scroll')&&size==='peek')setSize('half');
});
const barMode=name=>({uv:'paint',rig:'animate'})[name]||name;
function showMode(){
  document.body.dataset.mode=barMode(mode.value);
  // Opened with ?workspace=all, every page and tool stays in one scroll, which the browser tests rely on.
  document.body.classList.toggle('all-tools',START==='all'||mode.value==='all');
  el('preview-heading').textContent=mode.selectedOptions[0].text;
  for(const button of el('mode-bar').children)button.toggleAttribute('aria-current',button.dataset.mode===document.body.dataset.mode);
}
function chooseMode(name){
  setProject(false);
  if(barMode(mode.value)===name){setSize(size==='peek'?'half':'peek');return;}
  mode.value=name;mode.dispatchEvent(new Event('change'));
  if(size==='peek')setSize('half');
  el('sheet-scroll').scrollTop=0;
}
for(const button of el('mode-bar').children)button.onclick=()=>chooseMode(button.dataset.mode);
el('project-toggle').onclick=()=>setProject(!document.body.classList.contains('project-open'));
mode.addEventListener('change',showMode);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&document.body.classList.contains('project-open')&&!event.target.closest('dialog')){setProject(false);el('project-toggle').focus();}
});

let drag=null;
handle.addEventListener('pointerdown',event=>{drag={id:event.pointerId,y:event.clientY,height:sheet.offsetHeight,moved:false};handle.setPointerCapture(event.pointerId);});
handle.addEventListener('pointermove',event=>{
  if(drag?.id!==event.pointerId)return;
  const up=drag.y-event.clientY;
  if(!drag.moved&&Math.abs(up)<8)return;
  drag.moved=true;document.body.classList.add('sheet-dragging');
  sheet.style.height=Math.min(innerHeight*.85,Math.max(handle.offsetHeight,drag.height+up))+'px';
});
let dragged=false;
function endDrag(event){
  if(drag?.id!==event.pointerId)return;
  const {moved,height}=drag;dragged=moved;drag=null;document.body.classList.remove('sheet-dragging');
  if(!moved)return;
  const now=sheet.offsetHeight,share=now/innerHeight,step=now>height?1:-1;
  // A short flick moves one step. A long pull lands on the nearest size.
  const nearest=share<.28?0:share<.62?1:2,at=SIZES.indexOf(size);
  setSize(SIZES[nearest===at&&Math.abs(now-height)>40?Math.min(2,Math.max(0,at+step)):nearest]);
}
handle.addEventListener('pointerup',endDrag);
handle.addEventListener('pointercancel',endDrag);
handle.addEventListener('click',()=>{if(dragged){dragged=false;return;}setSize(size==='peek'?'half':size==='half'?'full':'peek');});

if([...mode.options].some(option=>option.value===START))mode.value=START;
setSize('half');showMode();
