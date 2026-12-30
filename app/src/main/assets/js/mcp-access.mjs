import {SCULTA_GUIDE,SCULTA_TOOLS} from './mcp-tools.mjs';
import {sceneChanges,sceneToken} from './scene-changes.mjs';

// Tools that leave the saved project as it was, so Rollback must keep the backup of the last real edit.
const NO_EDIT=new Set(['sculta_select','sculta_export','sculta_ai_component_select','sculta_ai_animation_seek','sculta_phys_play',
  'sculta_phys_pause','sculta_phys_export','sculta_ai_asset_favorite','sculta_ai_asset_pin','sculta_ai_asset_package_export',
  'sculta_ai_job_cancel','sculta_ai_job_resume','sculta_ai_reconstruct_submit','sculta_ai_stereo_submit','sculta_ai_generate_local',
  'sculta_rig_face_pose','sculta_weight_lock_bone','sculta_rig_edit_landmark']);

// Never infer access from the caller or trust client-side schema validation.
function validate(tool,args){
  if(!args||typeof args!=='object'||Array.isArray(args)) throw Error('Expected tool arguments.');
  const {properties,required=[],minProperties=0}=tool.inputSchema;
  for(const key of required) if(!Object.hasOwn(args,key)) throw Error('Missing '+key);
  for(const [key,value] of Object.entries(args)){
    const spec=Object.hasOwn(properties,key)&&properties[key];
    if(!spec||(spec.type==='integer'?!Number.isInteger(value):spec.type==='array'?!Array.isArray(value):typeof value!==spec.type)||
      (spec.enum&&!spec.enum.includes(value))||
      (typeof value==='number'&&(!Number.isFinite(value)||value<spec.minimum||value>spec.maximum))||
      (typeof value==='string'&&(value.length<spec.minLength||value.length>(spec.maxLength??128)||
        (spec.pattern&&!new RegExp(spec.pattern).test(value))))) throw Error('Invalid argument '+key);
  }
  if(Object.keys(args).filter(k=>k!=='previewOnly'&&k!=='sceneToken').length<minProperties) throw Error('Missing edit parameters.');
  if(args.operation==='scale'&&[args.x,args.y,args.z].some(x=>x<=0)) throw Error('Use positive scale factors.');
}

export function createAccess(api){
  let busy=false,backup=null,generation=0;
  const available=()=>backup!==null;
  const canEdit=local=>local||['review','always'].includes(api.mode());
  async function call(name,input={},local=false){
    const tool=SCULTA_TOOLS.find(t=>t.name===name);
    if(!tool) throw Error('Unknown Sculta tool.');
    validate(tool,input);
    if(name==='sculta_capabilities') return {guide:SCULTA_GUIDE,tools:SCULTA_TOOLS,access:api.mode(),rollback:available(),busy};
    if(!local&&api.mode()==='off') throw Error('MCP access disabled.');
    if(busy) throw Error('MCP busy. Wait for the pending request.');
    busy=true;
    let edited=false;
    try{
      const {previewOnly,sceneToken:expected,...args}=input;
      if(tool.annotations.readOnlyHint){
        const start=generation;
        const check=()=>{
          if(start!==generation||(!local&&api.mode()==='off'))throw Error('Access changed. Request cancelled.');
        };
        const result=await api.run(name,args,check);
        check();
        return result;
      }
      let steps;
      if(name==='sculta_sequence'){
        steps=JSON.parse(args.steps);
        if(!Array.isArray(steps)||!steps.length||steps.length>12) throw Error('Use 1–12 transforms.');
        for(const step of steps){
          validate(SCULTA_TOOLS.find(t=>t.name==='sculta_transform'),step);
          if(Object.hasOwn(step,'previewOnly')||Object.hasOwn(step,'sceneToken')) throw Error('Preview the entire sequence.');
        }
        args.steps=steps;
      }
      const target=api.target(),epoch=generation;
      const summary={name,description:tool.description,target,args};
      if(api.preview) summary.impact=api.preview(name,args);
      const reviewed=JSON.stringify(summary.impact),before=api.state?.(),token=before&&sceneToken(before);
      if(token) summary.sceneToken=token;
      if(expected!==undefined&&expected!==token) throw Error('The project changed since this preview. Preview again.');
      if(previewOnly) return {...summary,previewOnly:true};
      if(!canEdit(local)) throw Error('MCP is read-only. Enable review or always allow on the phone.');
      const rollback=name==='sculta_rollback';
      if(rollback&&!available()) throw Error('No rollback available.');
      if((local||api.mode()!=='always')&&!await api.review(summary)) throw Error('Request declined or expired.');
      function granted(){
        if(epoch!==generation||!canEdit(local))throw Error('Access changed. Request cancelled.');
      }
      function verify(){
        granted();
        if(target!==api.target() || (api.preview && reviewed!==JSON.stringify(api.preview(name,args))) || (token && token!==sceneToken(api.state())))
          throw Error('Access or selection changed. Request cancelled.');
      }
      verify();
      edited=true;
      if(rollback){
        await api.restore(backup);
        backup=null;
        return {restored:true};
      }
      const keep=NO_EDIT.has(name),saved=keep?null:await api.snapshot();
      verify();
      let result;
      if(steps){
        let applied=0;
        try{
          for(const step of steps){
            await api.run('sculta_transform',step);
            applied++;
            if(epoch!==generation||!canEdit(local)) throw Error('Access changed. Sequence cancelled.');
          }
          result={applied:steps.length};
        }catch(error){
          if(applied) await api.restore(saved);
          throw error;
        }
      }else result=await api.run(name,args,granted);
      if(!keep) backup=saved;
      return before&&result&&typeof result==='object'&&!Array.isArray(result)?{...result,sceneChanges:sceneChanges(before,api.state())}:result;
    }finally{
      busy=false;
      api.changed(available(),edited);
    }
  }
  return {call,revoke(){generation++;}};
}

// Only predict operations whose arithmetic is defined by the viewport.
// Keep unknown effects explicit instead of treating absent estimates as zero.
export function changePreview(mesh, name, args) {
  const g = mesh?.geometry;
  const impact = {
    selection: mesh ? { id: mesh.uuid, name: mesh.name } : null,
    requestedFields: Object.keys(args),
    selectedGeometry: g?.attributes?.position ? {
      vertices: g.attributes.position.count,
      corners: (g.index || g.attributes.position).count,
      positionBytes: g.attributes.position.array.byteLength,
      version: g.attributes.position.version,
    } : null,
    affectedFrames: 'Unverified',
    geometryChange: 'Unverified',
    changes: [],
  };
  if (name === 'sculta_select') {
    impact.changes.push({field:'selection', after:args.id});
    impact.geometryChange = 'None';
    impact.affectedFrames = 'None';
  }
  if (name === 'sculta_keyframe') impact.requestedTime = args.time;
  if (!mesh || !['sculta_transform','sculta_sequence'].includes(name)) return impact;
  const state = {move:mesh.position.toArray(),scale:mesh.scale.toArray(),
    rotate:mesh.rotation.toArray().slice(0,3).map(x => x * 180 / Math.PI)};
  for (const step of name === 'sculta_sequence' ? args.steps : [args]) {
    const field = step.operation, before = state[field];
    const after = [step.x,step.y,step.z].map((n,i) => field === 'scale' ? before[i] * n : before[i] + n);
    impact.changes.push({object:mesh.uuid,field,before,after});
    state[field] = after;
  }
  impact.affectedFrames = 'Object pose, no direct keyframe edits';
  impact.geometryChange = 'Transform only, no vertex buffer edits';
  return impact;
}
