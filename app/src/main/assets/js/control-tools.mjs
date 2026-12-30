// Lets a paired AI find and use the app's own controls, for features without a dedicated tool.
// Every use passes the normal MCP gate: access mode, phone review, scene token and rollback.
import {reveal} from './reveal.mjs';
import {SCULTA_GUIDE} from './mcp-tools.mjs';

export const CONTROL_TOOL_NAMES=['sculta_controls','sculta_control_use','sculta_canvas_view'];
const CONTROLS='button,input,select,textarea,canvas',PAGE=40;
// The AI must never widen its own access, read or type secrets, install code, connect or share
// with other people, or give consent that belongs to the person holding the phone.
const OFF='.mcp-connect,#mcp-review,#gap19-panel,.gap19-panel,[id^="gap16-sync"],[id^="gap16-presence"],[type=file],[type=password],[type=url],[type=hidden],#viewport-canvas,#code-editor';
const OFF_LABEL=/^(allow|connect|disconnect)\b|\b(token|password|secret|credentials?|worker url|server url|invit\w*|recipient|rights confirmation|share)\b/i;
// Rollback restores the project only, so saved libraries, presets and versions stay the person's to delete.
const PERMANENT=/^(delete|remove|forget|clear|discard)\b.*\b(saved|preset|library|version|cached?|unreferenced|asset|landscape)\b/i;
const PERMANENT_ID=/^(asset-delete|land-remove|quick-motion-forget|gap16-external-remove)$/;

const clean=text=>(text||'').replace(/\s+/g,' ').trim().slice(0,80);
const hidden=e=>!!e.closest('[hidden],dialog:not([open]),template');
function label(e){
  const own=e.getAttribute('aria-label')||(e.tagName==='BUTTON'&&e.textContent);
  if(clean(own)) return clean(own);
  const tag=e.labels?.[0];
  if(tag){const copy=tag.cloneNode(true);copy.querySelectorAll('select,input,textarea,button').forEach(x=>x.remove());if(clean(copy.textContent))return clean(copy.textContent);}
  return clean(e.title||e.placeholder||e.value&&e.type==='button'&&e.value||e.name||e.id)||e.tagName.toLowerCase();
}
function panel(e){
  const names=[];
  for(let p=e.parentElement;p&&names.length<2;p=p.parentElement){
    if(!p.matches('details,dialog,section,fieldset,[role=group],[aria-label]')) continue;
    const head=p.querySelector(':scope > summary,:scope > legend,:scope > h1,:scope > h2,:scope > h3,:scope > header h2,:scope > .panel-heading h1,:scope > .panel-heading h2');
    const name=clean(p.getAttribute('aria-label')||head?.textContent||(p.getAttribute('aria-labelledby')&&document.getElementById(p.getAttribute('aria-labelledby'))?.textContent));
    if(name&&name!==names[0]) names.unshift(name);
  }
  return names.join(' > ')||'General';
}
// The online library uploads, publishes and moderates in front of other people.
function online(e){for(let d=e.closest('details');d;d=d.parentElement?.closest('details'))if(/^Online library/.test(clean(d.querySelector(':scope > summary')?.textContent)))return true;return false;}
const allowed=(e,name)=>!online(e)&&!e.matches(OFF)&&!e.closest('.mcp-connect,#mcp-review,.gap19-panel,#gap19-panel')&&!OFF_LABEL.test(name)&&!PERMANENT.test(name)&&!PERMANENT_ID.test(e.id);
const topDialog=()=>[...document.querySelectorAll('dialog[open]')].filter(d=>d.id!=='mcp-review'&&d.matches(':modal')).at(-1);

function collect(){
  const seen=new Map(),list=[];
  for(const e of (topDialog()??document).querySelectorAll(CONTROLS)){
    if(hidden(e)) continue;
    const name=label(e);
    if(!allowed(e,name)) continue;
    const where=panel(e),base=e.id?'#'+e.id:where+' | '+name,n=(seen.get(base)??0)+1;
    seen.set(base,n);
    list.push({e,name,where,ref:n>1?base+' | '+n:base});
  }
  return list;
}
function describe({e,name,where,ref}){
  const out={control:ref,label:name,panel:where,kind:e.tagName==='INPUT'?e.type:e.tagName.toLowerCase()};
  if(e.matches('[type=checkbox],[type=radio]')) out.value=e.checked;
  else if(!e.matches('button,canvas')) out.value=e.value.slice(0,500);
  if(e.matches('[type=number],[type=range]')) for(const k of ['min','max','step']) if(e[k]) out[k]=e[k];
  if(e.tagName==='SELECT') out.options=[...e.options].slice(0,60).map(o=>({value:o.value,label:clean(o.textContent),...(o.disabled?{disabled:true}:{})}));
  if(e.ariaPressed) out.pressed=e.ariaPressed;
  if(e.disabled||e.closest('fieldset:disabled')) out.disabled=true;
  return out;
}
function find(ref){
  const hit=collect().find(c=>c.ref===ref);
  if(!hit) throw Error('Control not found or not open to AI. Search again with sculta_controls.');
  return hit;
}
/** Names the exact control in the phone review; the gate also refuses if it changed meanwhile. */
export function controlPreview(args){
  const {e,name,where}=find(args.control);
  return {control:name,panel:where,action:e.tagName==='BUTTON'?'press':'set',...(e.tagName==='BUTTON'?{}:{to:args.value})};
}
function setValue(e,value){
  if(value===undefined) throw Error('Give a value for this control.');
  if(e.matches('[type=checkbox],[type=radio]')){
    if(!['true','false'].includes(value)) throw Error('Use true or false.');
    if(String(e.checked)!==value) e.click();
    if(String(e.checked)!==value) throw Error('The control did not take that value.');
    return;
  }
  if(e.tagName==='SELECT'){
    const option=[...e.options].find(o=>o.value===value)??[...e.options].find(o=>clean(o.textContent)===value);
    if(!option||option.disabled) throw Error('That option is not available.');
    e.value=option.value;
  }else{
    if(e.readOnly) throw Error('This control is read-only.');
    if(e.matches('[type=number],[type=range]')){
      const n=Number(value);
      if(!value.trim()||!Number.isFinite(n)||(e.min!==''&&n<Number(e.min))||(e.max!==''&&n>Number(e.max))) throw Error('Use a number from '+(e.min||'any')+' to '+(e.max||'any')+'.');
    }
    if(e.maxLength>=0&&value.length>e.maxLength) throw Error('Use at most '+e.maxLength+' characters.');
    e.value=value;
  }
  e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));
}
// Collect what the app says, until it is quiet for half a second. Long jobs go on; the AI reads their panel later.
function settle(act){
  return new Promise((resolve,reject)=>{
    const said=new Map();let quiet;
    const watch=new MutationObserver(all=>{for(const m of all){const node=m.target.nodeType===1?m.target:m.target.parentElement,live=node?.closest('[role=status],[role=alert],[aria-live]:not([aria-live=off]),output');
      if(live&&!live.closest('.mcp-connect,#mcp-review')&&clean(live.textContent)) said.set(live,live.textContent.replace(/\s+/g,' ').trim().slice(0,400));}
      clearTimeout(quiet);quiet=setTimeout(done,500);});
    const limit=setTimeout(done,8000);
    function done(){watch.disconnect();clearTimeout(quiet);clearTimeout(limit);resolve([...new Set(said.values())].slice(-6));}
    watch.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['disabled','hidden','open']});
    quiet=setTimeout(done,500);
    try{act();}catch(error){watch.disconnect();clearTimeout(quiet);clearTimeout(limit);reject(error);}
  });
}

export async function runControlTool(name,args,granted){
  if(name==='sculta_controls'){
    const all=collect(),dialog=topDialog(),open=dialog?{dialog:clean(dialog.getAttribute('aria-label')||dialog.querySelector('h1,h2,h3')?.textContent)||dialog.id}:{};
    if(!args.search&&!args.panel){
      const panels={};for(const c of all) panels[c.where]=(panels[c.where]??0)+1;
      return {guide:SCULTA_GUIDE,...open,total:all.length,panels};
    }
    const words=(args.search??'').toLowerCase().split(/\s+/).filter(Boolean),from=args.offset??0;
    const hits=all.filter(c=>(!args.panel||c.where.toLowerCase().includes(args.panel.toLowerCase()))&&words.every(w=>(c.name+' '+c.where+' '+c.e.id).toLowerCase().includes(w)));
    return {...open,total:hits.length,from,controls:hits.slice(from,from+PAGE).map(describe)};
  }
  const hit=find(args.control),{e}=hit;
  if(name==='sculta_canvas_view'){
    if(e.tagName!=='CANVAS'||!e.width||!e.height) throw Error('Choose a control of kind canvas that is showing a picture.');
    const scale=Math.min(1,1024/Math.max(e.width,e.height)),copy=document.createElement('canvas');
    copy.width=Math.max(1,Math.round(e.width*scale));copy.height=Math.max(1,Math.round(e.height*scale));
    copy.getContext('2d').drawImage(e,0,0,copy.width,copy.height);
    return {mimeType:'image/png',encoding:'base64',width:copy.width,height:copy.height,data:copy.toDataURL('image/png').split(',')[1]};
  }
  if(e.tagName==='CANVAS') throw Error('A canvas can be viewed, not used. Use its panel controls.');
  if(e.disabled||e.closest('fieldset:disabled')) throw Error('This control is disabled now. Its panel shows what it needs.');
  granted();
  reveal(e);
  const messages=await settle(()=>e.tagName==='BUTTON'||e.matches('[type=button],[type=submit]')?e.click():setValue(e,args.value));
  const now=collect().find(c=>c.e===e),dialog=topDialog();
  return {used:hit.name,panel:hit.where,...(now?{now:describe(now)}:{}),messages,...(dialog?{dialog:clean(dialog.getAttribute('aria-label')||dialog.querySelector('h1,h2,h3')?.textContent)||dialog.id}:{})};
}
