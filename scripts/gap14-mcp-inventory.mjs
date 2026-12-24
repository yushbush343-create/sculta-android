// Exact static MCP schemas + actual editor control snapshot. Does not trigger controls.
// Usage: PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node scripts/gap14-mcp-inventory.mjs > docs/gap14-mcp-inventory.json
import {SCULTA_TOOLS} from '../app/src/main/assets/js/mcp-tools.mjs';
import {SCULTA_TOOLS as RELAY} from '../mcp-relay/lib/tools.mjs';
import {open} from '../tests/gap8-browser-kit.mjs';
import assert from 'node:assert/strict';
const liveTested=new Set(['scene','select','transform','sequence','build','set_script','inspect','render','project','export','undo','redo','rollback','sculpt','paint','rig','pose','keyframe','landscape_plan','procedural_metrics','procedural_get_graph','ai_scene_query','ai_batch_plan','ai_batch_apply','ai_editor_capability','ai_asset_query','ai_asset_usage','ai_media_summary','ai_object_inspect','ai_animation_summary','ai_metadata_plan','ai_metadata_apply','ai_procedural_load','ai_procedural_bake_plan','ai_procedural_bake_apply','ai_render_summary','ai_animation_seek','ai_render_still','ai_component_query','ai_component_select','ai_model_plan','ai_model_apply','ai_layer_query','ai_layer_apply','ai_asset_favorite','ai_asset_pin','ai_asset_rollback','ai_material_plan','ai_material_apply','ai_keyframe_plan','ai_keyframe_apply']);
const unitTested=new Set(['capabilities','ai_asset_history','ai_asset_dependencies','ai_asset_revision','ai_asset_reverse_dependencies','procedural_list_nodes','procedural_list_presets','procedural_validate']);
// Matches concrete installed control identity; never infer a tool from vague text.
const direct={
 'run-button':['build'],'undo-button':['undo'],'redo-button':['redo'],'undo-edit-button':['undo'],'export-button':['export'],'mcp-rollback':['rollback'],
 'inspect-button':['inspect'],'uv-open':['surface_uv'],'pg-export-roblox':[], 'check-export':[], 'render-still':[], 'viewport-canvas':[],
 'vfx-roblox':['vfx_roblox'],'vfx-save':[], 'pg-read-baked':[], 'pg-read-legacy':[],
 'layer-index':['ai_layer_apply'],'layer-rename':['ai_layer_apply'],'layer-lock':['ai_layer_apply'],'layer-opacity':['ai_layer_apply'],'layer-add':['ai_layer_apply'],'layer-remove':['ai_layer_apply'],'layer-mirror':['ai_layer_apply'],'layer-duplicate':['ai_layer_apply'],'layer-split-mask':['ai_layer_apply'],'layer-earlier':['ai_layer_apply'],'layer-later':['ai_layer_apply'],'layer-merge':['ai_layer_apply'],'layer-toggle':['ai_layer_apply'],'layer-bake':['ai_layer_apply'],'material-color':['ai_material_plan','ai_material_apply'],'material-metalness':['ai_material_plan','ai_material_apply'],'material-roughness':['ai_material_plan','ai_material_apply'],'material-opacity':['ai_material_plan','ai_material_apply'],'material-emissive':['ai_material_plan','ai_material_apply'],'material-emissive-intensity':['ai_material_plan','ai_material_apply'],'animation-keyframe':['keyframe','ai_keyframe_plan','ai_keyframe_apply']
};
// Exact stable control labels for dynamically generated AI and editor buttons.
// A typed equivalent is only recorded if the operation has the same intent.
const aiButtons={
 'Refresh providers':['ai_worker_health'],'Diagnose selected mesh':['ai_mesh_diagnose'],'Insert repaired copy':['ai_mesh_repair_copy'],'Cap one unintended planar hole (copy)':['ai_mesh_fill_hole_copy'],
 'Bake selected colors to UV atlas':['ai_reconstruct_bake_uv'],'Create paired quad copy':['ai_reconstruct_quad_copy'],'Preview recipe':['ai_character_recipe'],'Create rigged character':['ai_create_character'],
 'Propose joints on selected mesh':['ai_propose_rig'],'Bind approved rig copy':['ai_bind_rig_copy'],'Preview local motion':['ai_motion_preview'],'Apply local motion':['ai_motion_apply'],
 'Check combined rig deformation':['ai_motion_diagnose'],'Verify current animated rig':['ai_motion_verify'],'Preview PBR':['ai_texture_plan'],'Apply to selected mesh':['ai_texture_apply'],
 'Inspect mesh and views':['ai_inspect_quality','ai_inspect_views'],'Preview safe cleanup':['ai_inspect_cleanup_plan'],'Apply verified cleanup':['ai_inspect_cleanup_apply']
};
const uvButtons={unwrap:['surface_uv'],existing:['surface_uv'],bake:['surface_bake'],studio:['surface_roblox'],'studio-parts':['surface_roblox'],add:['surface_layer'],raise:['surface_layer'],lower:['surface_layer'],'copy-layer':['surface_layer'],'remove-layer':['surface_layer'],group:['surface_layer'],ungroup:['surface_layer'],'clear-mask':['surface_layer']};
const classify=name=>{
 if(name.startsWith('phys_'))return 'physics';if(name.startsWith('vfx_audio_'))return 'sfx';if(name.startsWith('vfx_'))return 'vfx';
 if(name.startsWith('skeleton_')||name.startsWith('weight_')||name.startsWith('rig_')||name==='rig')return 'rigging';
 if(name.startsWith('ai_generation')||name.startsWith('ai_generate'))return 'generation';if(name.startsWith('ai_reconstruct')||name.startsWith('ai_mesh_'))return 'reconstruction';
 if(name.startsWith('ai_character')||name.startsWith('ai_create_character')||name.startsWith('ai_propose_rig')||name.startsWith('ai_bind_rig'))return 'character';
 if(name.startsWith('ai_keyframe_')||name.startsWith('ai_motion')||name==='pose'||name==='keyframe'||name==='ai_animation_summary')return 'animation';
 if(name.startsWith('ai_material_')||name.startsWith('ai_texture')||name.startsWith('surface_')||name.startsWith('material_')||name==='unwrap')return 'material';
 if(name.startsWith('ai_inspect')||name.startsWith('ai_render')||name.startsWith('cinematic_')||name==='render')return 'rendering';if(name.startsWith('ai_asset_'))return 'asset-library';
 if(name.startsWith('procedural_')||name.startsWith('ai_procedural_')||name==='landscape_plan')return 'procedural';
 if(name.startsWith('ai_worker')||name.startsWith('ai_job_'))return 'worker';if(name.startsWith('ai_media'))return 'media';if(name.startsWith('ai_layer_'))return 'sculpt';if(name.startsWith('ai_model_')||name.startsWith('ai_component_'))return 'modeling';
 if(name.startsWith('ai_')||['scene','select','transform','sequence','undo','redo','rollback','capabilities'].includes(name))return 'automation';
 if(['blocky_character','monster','clothing'].includes(name))return 'character';if(name==='sculpt'||name==='paint')return 'sculpt';return 'project';
};
const names=new Set(SCULTA_TOOLS.map(t=>t.name));
assert.equal(names.size,SCULTA_TOOLS.length,'duplicate tool names');assert.deepEqual(RELAY,SCULTA_TOOLS,'regen relay first');
const tools=SCULTA_TOOLS.map(t=>{const short=t.name.slice(7),tested=liveTested.has(short)||unitTested.has(short);return {name:t.name,category:classify(short),status:tested?'tested':'implemented',evidence:liveTested.has(short)?'Existing live editor test: tests/mcp-touch.py, tests/ai-mcp-browser.py or tests/ai-mcp-render-seek.py, tests/ai-mcp-components.py, tests/ai-mcp-layers.py, tests/ai-mcp-assets.py tests/ai-mcp-material.py or tests/ai-mcp-keyframe.py;  legacy controls are not all rerun in this wave.':unitTested.has(short)?'Node focused tests: tests/mcp-access.test.mjs, tests/gap11-runtime-mcp.test.mjs or tests/ai-mcp-automation.test.mjs.':'Registered typed phone/relay handler; this inventory does not establish a verified specific workflow.',readOnly:!!t.annotations.readOnlyHint,inputSchema:t.inputSchema};});
const {page,errors,close}=await open();try{
 await page.locator('#run-button:enabled').waitFor({timeout:90000});await page.locator('.scene-item').first().waitFor({timeout:90000});
 await page.evaluate(()=>{window.NativeBridge={...window.NativeBridge,completeMcpRequest:(_id,data)=>window.inventoryMcpResult=JSON.parse(data)};});
 await page.evaluate(()=>{window.inventoryMcpResult=null;window.__scultaMcpDispatch('sculta_ai_render_summary',{},'inventory');});
 await page.waitForFunction(()=>window.inventoryMcpResult!==null);const render=await page.evaluate(()=>window.inventoryMcpResult);assert.equal(render.ok,true);assert.equal(render.result.capabilities.compute,false);assert.ok(render.result.settings.width>=16);
 const controls=await page.evaluate(()=>{
  // Include generated controls as well as static markup, recursively scoped by
  // actual panel ancestry. Dynamic rows are identified by current page snapshot.
  const selector='button,input:not([type=hidden]),select,textarea,canvas[tabindex],input[type=file]';
  const label=(e)=>e.getAttribute('aria-label')||e.labels?.[0]?.textContent?.trim()||e.title||e.textContent?.trim()||e.placeholder||e.id||e.getAttribute('name')||e.tagName.toLowerCase();
  const category=e=>{const p=e.closest('[data-gap17-panel],#gap14-panel,#gap7-physics-panel,.mcp-connect,.actionbar,#preflight,#guide,.script-panel,.topbar');const details=e.closest('details,section');return p?.dataset.gap17Panel||p?.id||p?.getAttribute('aria-label')||details?.id||details?.getAttribute('aria-label')||'global';};
  const rows=[];for(const [i,e] of Array.from(document.querySelectorAll(selector)).entries())rows.push({ordinal:i,id:e.id||null,category:category(e),label:String(label(e)).trim().slice(0,200),tag:e.tagName.toLowerCase(),kind:e.type||null,data:Object.fromEntries(Object.entries(e.dataset).filter(([k])=>['action','meshTool','componentMode','uv','region','view'].includes(k))),disabled:!!e.disabled});return rows;
 });
 const rows=controls.map(c=>{const mapped=(direct[c.id]??(c.category==='gap14-panel'&&c.tag==='button'?aiButtons[c.label]:undefined)??uvButtons[c.data.uv]??(c.data.meshTool&&['normals','cleanup','separate','refine','ring','slide','loop','knife','dissolve','merge','bridge','fill','snap','soft'].includes(c.data.meshTool)?['ai_model_plan','ai_model_apply']:undefined)??[]).filter(n=>names.has('sculta_'+n));const tested=mapped.some(n=>liveTested.has(n)||unitTested.has(n));return {...c,typedOperations:mapped.map(n=>'sculta_'+n),status:mapped.length?(tested?'tested':'implemented'):'unsupported',note:mapped.length?'Specific typed equivalent; not necessarily every input option.':'No exact individually reviewed typed MCP equivalent in this snapshot. Category workflow may still have partial operations.'};});
 const categories={};for(const t of tools){const row=categories[t.category]??={tools:0,tested:0};row.tools++;if(t.status==='tested')row.tested++;}
 const blocked=[{category:'physical-android',status:'blocked',reason:'No connected physical Android device; touch and GPU performance require device QA.'},{category:'roblox-studio',status:'blocked',reason:'Actual Studio import/export execution unavailable.'},{category:'model-inference',status:'blocked',reason:'Optional neural providers require licensed checkpoints and supported hardware; no inference assumed.'}];
 const report={version:1,scope:'Exact phone+relay tool schemas and one actual initial 390×844 Chromium editor snapshot, including generated DOM controls; conditional dialogs or new scene-specific rows may appear later and are not enumerated by this snapshot.',totals:{tools:tools.length,readOnly:tools.filter(t=>t.readOnly).length,reviewed:tools.filter(t=>!t.readOnly).length,testedTools:tools.filter(t=>t.status==='tested').length,implementedNotIndividuallyTested:tools.filter(t=>t.status==='implemented').length,controls:rows.length,exactTypedControls:rows.filter(r=>r.typedOperations.length).length,unsupportedOrUnmappedControls:rows.filter(r=>!r.typedOperations.length).length,blocked:blocked.length},categories,tools,controls:rows,blocked,consoleErrors:errors.filter(m=>!/Content Security Policy directive 'frame-ancestors' is ignored/.test(m)),knownMetaCspWarning:errors.some(m=>/frame-ancestors/.test(m)),liveRenderSummary:render.result};
 const controlFields=['ordinal','id','category','label','tag','kind','data','disabled','typedOperations','status'];
 const controlNotes={mapped:'Specific typed equivalent; not necessarily every input option.',unmapped:'No exact individually reviewed typed MCP equivalent in this snapshot. Category workflow may still have partial operations.'};
 console.log(JSON.stringify({...report,tools:undefined,controls:undefined,controlFields,controlNotes},null,2).replace(/\n}$/,',\n  "tools": [\n'+tools.map(t=>'    '+JSON.stringify(t)).join(',\n')+'\n  ],\n  "controls": [\n'+rows.map(r=>'    '+JSON.stringify(controlFields.map(k=>r[k]))).join(',\n')+'\n  ]\n}'));
}finally{await close();}
