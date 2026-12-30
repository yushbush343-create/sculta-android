import {sceneState} from './scene-changes.mjs';
import {PG_MCP_TOOL_NAMES,runPgMcpTool} from './pg-mcp.mjs';
import {plan} from './landscape-core.mjs';
import {createAccess,changePreview} from './mcp-access.mjs';
import {executeScultaTool,SCULTA_GUIDE} from './mcp-tools.mjs';
import {GAP5_MCP_TOOL_NAMES,runGap5McpTool} from './gap5-rig-host.mjs';
import {GAP7_MCP_TOOL_NAMES,runGap7McpTool} from './gap7-physics-host.mjs';
const GAP5_TOOL_SET=new Set(GAP5_MCP_TOOL_NAMES);
import {CINEMATIC_TOOL_NAMES,runCinematicTool} from './cinematic-tools.mjs';
const GAP7_TOOL_SET=new Set(GAP7_MCP_TOOL_NAMES);
import {runVfxMcpTool} from './vfx-host.mjs';
import {runStarterModelTool} from './starter-models.mjs';
import {runMakeTool} from './make-tools.mjs';
import {runFlipbookTool} from './flipbook.mjs';
import {runQuickMotion} from './quick-motion.mjs';
import {runRemeshTool} from './remesh-panel.mjs';
import {CONTROL_TOOL_NAMES,controlPreview,runControlTool} from './control-tools.mjs';
import {AI_TOOL_NAMES} from './ai-tools.mjs';
import {runAiTool} from './ai-host.mjs';

const el=key=>document.getElementById('mcp-'+key);

function sculpt(v,a){
  const previous=v.sculptSettings,wasActive=v.sculptMode;
  const rect=v.canvas.getBoundingClientRect();
  const event={clientX:rect.left+a.x*rect.width,clientY:rect.top+a.y*rect.height,pointerType:'touch',pressure:1,pointerId:-1};
  const mask=['mask','erase'].includes(a.brush);
  try{
    v.setSculptMode(true);
    v.updateSculptSettings({brush:mask?'draw':a.brush,mode:mask?(a.brush==='mask'?'paint':'erase'):'sculpt',
      radius:a.radius,strength:a.strength});
    v.camera.updateMatrixWorld();
    v.beginSculptPointer(event);
    if(!v.finishSculptPointer()) throw Error('No editable vertices hit. Check the view, brush radius and mask.');
  }finally{
    v.cancelActiveSculptStroke();
    v.sculptSettings=previous;
    if(!wasActive&&v.sculptMode) v.setSculptMode(false);
  }
}

function command(v,name,a,granted,prepareSurface){
  if(!v?.modelRoot) throw Error('Build or import a scene first.');
  const mesh=v.selectedObject;
  if(name==='sculta_landscape_plan') return plan(v.modelRoot.getObjectByName('Landscape')?.userData.scultaLandscape,a.changes);
  if(name==='sculta_scene'){
    const items=v.sceneItems.filter(item=>item.type==='Mesh'),start=a.offset??0;
    return {total:items.length,items:items.slice(start,start+50).map(({id,name})=>({id,name})),
      selected:mesh?.uuid??null,rig:v.describeRig(),paintReady:!!v.paint?.canDab(),sculpt:v.sculptMode};
  }
  if(name==='sculta_select'){
    if(!v.sceneItems.some(item=>item.type==='Mesh'&&item.id===a.id)||!v.selectObject(a.id))
      throw Error('Mesh missing or locked. Refresh sculta_scene.');
    return {selected:a.id};
  }
  if(!mesh?.isMesh||v.componentMode!=='object') throw Error('Select a mesh in Object mode.');
  const xyz=[a.x,a.y,a.z];
  switch(name){
    case 'sculta_surface_uv':return prepareSurface(a,granted);
    case 'sculta_surface_inspect':
    case 'sculta_surface_preview':
    case 'sculta_surface_roblox':
    case 'sculta_surface_apply':
    case 'sculta_surface_layer':
    case 'sculta_surface_bake':return material(v,name.slice('sculta_surface_'.length),a,granted);
    case 'sculta_transform': v.applyTransform({operation:a.operation,values:xyz});break;
    case 'sculta_sculpt': sculpt(v,a);break;
    case 'sculta_paint':
      if(!v.paint?.canDab()) throw Error('Open Edit texture and activate a visible base color layer with UVs.');
      v.paint.dab(a);break;
    case 'sculta_rig': v.createAutoRig(3,a.kind);return v.describeRig();
    case 'sculta_pose': v.setActiveRigBone(a.bone);v.setActiveRigBoneRotation(xyz);break;
    case 'sculta_keyframe':
      if(a.target==='bone') v.setRigBoneKeyframe(a.time);
      else v.setAnimationKeyframe(a.time);
      break;
    default:throw Error('Unsupported editor command.');
  }
  return {success:true,selected:mesh.uuid};
}

async function material(v,action,args,granted){
  const owner=v.paint;
  if(action==='inspect'){
    const state=await owner?.materialCommand(action,args)??{ready:false};
    const {describeSurface}=await import('./mcp-surface.mjs');
    return {...describeSurface(),...state};
  }
  if(!owner||owner.mesh!==v.selectedObject)throw Error('Use sculta_surface_uv first.');
  return owner.materialCommand(action,args,granted);
}

export function bindMcpEditor({view,context,prepareSurface,snapshot,restore,refresh,busy,project,proceduralGraph,parts=()=>({})}){
  const modal=el('review'),mode=el('access'),undo=el('rollback');
  let deny;
  const access=createAccess({
    mode:()=>mode.value,
    state:()=>sceneState(view(),parts()),
    preview:(name,args)=>name==='sculta_control_use'?controlPreview(args):changePreview(view()?.selectedObject,name,args),
    target:()=>{
      const v=view(),m=v?.selectedObject;
      if(busy()||v?.renderingFilm||v?.sculptStroke||v?.paint?.drawing||v?.weights||v?.retopo||v?.animationPlaying)
        throw Error('Finish editing and pause playback before reviewing MCP changes.');
      return JSON.stringify({scene:v?.modelRoot?.uuid,mesh:m?.name,id:m?.uuid,bone:v?.describeRig().activeBoneId,
        project:project().name,revision:context.getStatus().revision});
    },
    review(summary){
      const {name,args}=summary,target=JSON.parse(summary.target);
      const selected=['sculta_ai_batch_apply','sculta_ai_metadata_apply'].includes(name)?'Atomic batch: exact target UUIDs shown below; selection unchanged':(target.mesh||'No mesh selected');
      el('review-title').textContent=name;
      let description=summary.description.replace(' Requires review on the phone.','');
      if(name==='sculta_transform'&&view()?.selectedObject){
        const mesh=view().selectedObject;
        const from=args.operation==='move'?mesh.position.toArray():args.operation==='scale'?mesh.scale.toArray():
          mesh.rotation.toArray().slice(0,3).map(r=>r*180/Math.PI);
        const to=[args.x,args.y,args.z].map((n,i)=>args.operation==='scale'?from[i]*n:from[i]+n);
        const list=values=>values.map(n=>Number(n.toFixed(4))).join(', ');
        description=args.operation+' · '+list(from)+' → '+list(to)+(args.operation==='rotate'?' degrees':'');
      }
      el('review-description').textContent=target.project+' · '+selected+'\n'+description;
      el('review-data').textContent=JSON.stringify({impact:summary.impact,args},null,2);
      el('approve').disabled=el('reject').disabled=false;
      modal.showModal();
      return new Promise(resolve=>{
        const deadline=Date.now()+30000;
        const timer=setTimeout(()=>finish(false),30000);
        function finish(ok){
          clearTimeout(timer);
          deny=null;
          el('approve').disabled=el('reject').disabled=true;
          resolve(ok&&Date.now()<deadline);
        }
        deny=()=>finish(false);
        modal.oncancel=e=>{e.preventDefault();deny?.();};
        el('reject').onclick=deny;
        el('approve').onclick=()=>finish(true);
      });
    },
    snapshot,restore,
    async run(name,args,granted){
      if(name==='sculta_project') return project();
      if(PG_MCP_TOOL_NAMES.includes(name)){granted();const result=await runPgMcpTool(name,args,{getGraph:proceduralGraph});granted();return result;}
      if(GAP5_TOOL_SET.has(name)) return runGap5McpTool(name,args);
      if(CINEMATIC_TOOL_NAMES.includes(name)) return runCinematicTool(view(),name,args,granted,context.checkpoint);
      if(GAP7_TOOL_SET.has(name)) return runGap7McpTool(name,args);
      if(AI_TOOL_NAMES.includes(name)) return runAiTool(name,args,granted);
      if(CONTROL_TOOL_NAMES.includes(name)) return runControlTool(name,args,granted);
      if(name==='sculta_remesh') return runRemeshTool(view(),args,granted);
      if(['sculta_add_text','sculta_add_tree','sculta_scatter','sculta_add_shape','sculta_draw'].includes(name)) return runMakeTool(name,args);
      if(name==='sculta_quick_motion') return runQuickMotion(args);
      if(name.startsWith('sculta_flipbook_')) return runFlipbookTool(name,args);
      if(name==='sculta_starter_models'||name==='sculta_add_starter_model') return runStarterModelTool(name,args);
      if(name.startsWith('sculta_vfx_')) return runVfxMcpTool(name,args);
      return executeScultaTool(name,args,{...context,command:(n,a)=>command(view(),n,a,granted,prepareSurface)});
    },
    changed(available,edited){
      undo.disabled=!available;
      if(modal.open){
        modal.close();
        el('review-data').textContent='';
      }else if(!edited)return;
      refresh();
    }
  });
  el('guide').textContent=SCULTA_GUIDE;
  mode.value='read';
  mode.onchange=()=>{access.revoke();deny?.();};
  window.addEventListener('sculta-disconnected',event=>{
    // Always allow survives a dropped connection; stopping, a new code or an error ends it.
    if(mode.value==='review'||(mode.value==='always'&&event.detail!=='reconnecting')) mode.value='read';
    mode.onchange();
  });
  undo.onclick=async()=>{
    try{await access.call('sculta_rollback',{},true);el('access-info').textContent='Project restored.';}
    catch(error){el('access-info').textContent=error.message;}
  };
  return (name,args)=>access.call(name,args);
}
