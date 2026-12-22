const MAX_SCRIPT_CHARS = 1_000_000;
const MAX_EXPORT_BYTES = 4 * 1024 * 1024;
const FORMATS = new Set(['glb', 'step', '3mf', 'stl', 'obj', 'svg', 'png', 'sculta', 'txt', 'scultaproject', 'fbx']);

const number=(minimum,maximum)=>({type:'number',minimum,maximum});
const choice=(...values)=>({type:'string',enum:values});
const vector=limit=>({x:number(-limit,limit),y:number(-limit,limit),z:number(-limit,limit)});
const id={type:'string',minLength:1,maxLength:128};
function tool(name,description,properties={},required=Object.keys(properties)){
  return {name:'sculta_'+name,description,inputSchema:{type:'object',properties,required,additionalProperties:false}};
}
export const SCULTA_TOOLS = [
  {
    name: 'sculta_status',
    description: 'Check whether the local Sculta engine is ready and get the current build revision.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_get_script',
    description: 'Read the script currently open in the Sculta editor.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_set_script',
    description: 'Replace the script in the Sculta editor without building it.',
    inputSchema: {
      type: 'object',
      properties: { script: { type: 'string', minLength: 1, maxLength: MAX_SCRIPT_CHARS } },
      required: ['script'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_build',
    description: 'Replace the scene from a strict script or standalone saved GLB load. Resets viewport history.',
    inputSchema: {
      type: 'object',
      properties: { script: { type: 'string', minLength: 1, maxLength: MAX_SCRIPT_CHARS } },
      required: ['script'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_inspect',
    description: 'Inspect the current scene and return its geometry observation and craftsmanship lint report.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_render',
    description: 'Render the current scene as a PNG image and return its base64 bytes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_export',
    description: 'Export the current scene, project or script as base64. FBX is binary. Maximum 4 MiB.',
    inputSchema: {
      type: 'object',
      properties: { format: { type: 'string', enum: [...FORMATS] } },
      required: ['format'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_material_get',
    description: 'Read physically based material settings from the currently selected mesh in Object mode.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_material_set',
    description: 'Set base color, metallic, roughness, opacity, transparency, or emission on the currently selected mesh.',
    inputSchema: {
      type: 'object',
      properties: {
        color: { type: 'string' },
        metalness: { type: 'number', minimum: 0, maximum: 1 },
        roughness: { type: 'number', minimum: 0, maximum: 1 },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        transparent: { type: 'boolean' },
        emissive: { type: 'string' },
        emissiveIntensity: { type: 'number', minimum: 0, maximum: 8 }
      },
      minProperties: 1,
      additionalProperties: false
    }
  },
  {
    name: 'sculta_material_preset',
    description: 'Apply a Plastic, Metal, Glass, Rubber, or Ceramic material preset to the currently selected mesh.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', enum: ['plastic', 'metal', 'glass', 'rubber', 'ceramic'] } },
      required: ['name'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_undo',
    description: 'Undo the latest supported editor action, or the previous script transaction on an unedited scene.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_redo',
    description: 'Redo the next available viewport edit in the current session.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  tool('capabilities','Discover tool schemas, current phone access and rollback availability.'),
  tool('scene','List up to 50 meshes and selected rig details. Use the UUID for select.',{offset:{type:'integer',minimum:0,maximum:100000}},[]),
  tool('select','Select a mesh by its current scene UUID.',{id}),
  tool('transform','Move in parent units, rotate in degrees or multiply scale on the selected object.',{operation:choice('move','rotate','scale'),...vector(10000)}),
  tool('sculpt','One dab on the selected static mesh. x,y are normalized viewport coordinates from top left. Uses current symmetry and falloff.',{
    brush:choice('draw','clay','smooth','inflate','flatten','crease','pinch','mask','erase'),
    x:number(0,1),y:number(0,1),radius:number(.05,2.5),strength:number(.01,1)}),
  tool('paint','Paint a base color dab on the open visible UV layer. UV canvas origin is top left. Radius in pixels.',{
    u:number(0,1),v:number(0,1),radius:number(1,128),color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'}}),
  tool('rig','Replace a selected static mesh with a weighted rig.',{kind:choice('chain','human','quad')}),
  tool('pose','Rotate one bone in degrees on the selected rig. Use scene for IDs.',{bone:id,...vector(180)}),
  tool('keyframe','Record or replace a key in seconds for the selected object or active bone.',{target:choice('object','bone'),time:number(0,30)}),
  tool('project','Read project name, workspace, playhead and current selection. Use export with scultaproject to download.'),
  tool('landscape_plan','Inspect the scene landscape or default terrain. Optionally test JSON changes to nodes, output, seed, detail, spacing and trees. Return a pasteable graph and repair suggestions without editing.',{changes:{type:'string',minLength:2,maxLength:4096}},[]),
  tool('sequence','Apply 1–12 transforms to the selected object in order. steps is a JSON array of sculta_transform arguments.',{steps:{type:'string',minLength:2,maxLength:2048}}),
  tool('rollback','Restore the project from before the last approved edit. Replaces newer changes and resets undo history.')
];
const GAP5_READ=new Set(["sculta_skeleton_solve_order","sculta_skeleton_evaluate_constraints","sculta_rig_verify_rigid","sculta_rig_benchmark_weights","sculta_weight_inspect","sculta_rig_validate","sculta_rig_compare_skinning","sculta_rig_roblox_audit"]);
const GAP5_TOOLS=[{"name":"sculta_skeleton_create_bone","description":"Create a new bone under an existing parent bone with pure snapshot-safe state updates.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"name":{"type":"string"},"parentId":{"type":"string"},"position":{"type":"array","items":{"type":"number"}},"quaternion":{"type":"array","items":{"type":"number"}},"scale":{"type":"array","items":{"type":"number"}},"restTransform":{"type":"object"},"worldTransform":{"type":"object"},"meta":{"type":"object"},"attachment":{"type":"object"}},"required":["parentId"]}},{"name":"sculta_skeleton_rename_bone","description":"Rename a bone display name while keeping its stable bone ID and references unchanged.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"name":{"type":"string"}},"required":["boneId","name"]}},{"name":"sculta_skeleton_reparent_bone","description":"Reparent a bone under a new ancestor while optionally preserving world rest pose and remapping animation.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"newParentId":{"type":"string"},"preserveWorld":{"type":"boolean"},"remapAnimation":{"type":"boolean"}},"required":["boneId","newParentId"]}},{"name":"sculta_skeleton_duplicate_bone","description":"Duplicate a bone subtree under a target parent with unique IDs and optional metadata, constraints, and animation copies.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"parentId":{"type":"string"},"idSuffix":{"type":"string"},"transformOffset":{"type":"array","items":{"type":"number"}},"copyMeta":{"type":"boolean"},"copyConstraints":{"type":"boolean"},"copyAnimation":{"type":"boolean"}},"required":["boneId"]}},{"name":"sculta_skeleton_mirror_bone","description":"Mirror a bone subtree across the YZ plane (.L <-> .R) using proper rotations and positive scale.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"parentId":{"type":"string"},"copyConstraints":{"type":"boolean"},"copyAnimation":{"type":"boolean"}},"required":["boneId"]}},{"name":"sculta_skeleton_delete_bone","description":"Delete a non-root bone with explicit child handling (reparent-children, delete-subtree, or fail) and cleanup.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"mode":{"type":"string","enum":["reparent-children","delete-subtree","fail"]},"remapWeights":{"type":"boolean"},"remapAnimation":{"type":"boolean"}},"required":["boneId"]}},{"name":"sculta_skeleton_add_appendage","description":"Attach an arm, leg, tail, wing, jaw, tentacle, spine, horn, or chain appendage with optional mirroring and cycle-free constraints.","inputSchema":{"type":"object","properties":{"kind":{"type":"string","enum":["arm","leg","tail","wing","jaw","tentacle","spine","horn","chain"]},"idPrefix":{"type":"string"},"parentId":{"type":"string"},"side":{"type":"string","enum":["L","R","C"]},"mirror":{"type":"boolean"},"segments":{"type":"integer"},"length":{"type":"number"},"direction":{"type":"array","items":{"type":"number"}},"worldStart":{"type":"array","items":{"type":"number"}},"addConstraints":{"type":"boolean"},"tags":{"type":"array","items":{"type":"string"}}},"required":["kind","parentId"]}},{"name":"sculta_skeleton_resolve_multi_root","description":"Resolve multi-root candidate bones using an explicit strategy: wrap-root, select-primary, or reject.","inputSchema":{"type":"object","properties":{"rawBones":{"type":"array"},"strategy":{"type":"string","enum":["wrap-root","select-primary","reject"]},"rootId":{"type":"string"},"rootName":{"type":"string"},"primaryRootId":{"type":"string"},"apply":{"type":"boolean"}},"required":["rawBones","strategy"]}},{"name":"sculta_skeleton_solve_ik","description":"Solve inverse kinematics for a contiguous bone chain using analytic two-bone, FABRIK, or damped CCD.","inputSchema":{"type":"object","properties":{"chainBoneIds":{"type":"array","items":{"type":"string"}},"target":{"type":"array","items":{"type":"number"}},"solver":{"type":"string","enum":["auto","two-bone","fabrik","ccd"]},"pole":{"type":"array","items":{"type":"number"}},"targetSpace":{"type":"string","enum":["world","parent","local","bone"]},"poleSpace":{"type":"string","enum":["world","parent","local","bone"]},"endOrientation":{"type":"array","items":{"type":"number"}},"tolerance":{"type":"number"},"maxIterations":{"type":"integer"},"pose":{"type":"object"}},"required":["chainBoneIds","target"]}},{"name":"sculta_skeleton_evaluate_constraints","description":"Evaluate all bone constraints in deterministic topological order with cycle detection.","inputSchema":{"type":"object","properties":{"constraints":{"type":"array"},"passes":{"type":"integer"},"pose":{"type":"object"}}}},{"name":"sculta_skeleton_bake_constraints","description":"Bake evaluated bone constraints into portable animation tracks and report max live-vs-baked residual.","inputSchema":{"type":"object","properties":{"constraints":{"type":"array"},"fps":{"type":"number"},"startTime":{"type":"number"},"endTime":{"type":"number"},"passes":{"type":"integer"},"apply":{"type":"boolean"}}}},{"name":"sculta_skeleton_solve_order","description":"Compute deterministic parent-before-child solve order grouped by root, core, limbs, and appendages.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_rig_bind_rigid","description":"Bind segmented blocky character geometry with exact rigid 1.0 weights, pivots, connectors, and collision intent (G5.01).","inputSchema":{"type":"object","properties":{"segments":{"type":"array","description":"Array of { id, boneId, startVertex, endVertex, vertexIndices?, pivot?, connector?, collision? }."},"strict":{"type":"boolean"},"fallbackBoneId":{"type":"string"}}}},{"name":"sculta_rig_set_segment_pivot","description":"Set pivot and optional connector on a rigid blocky segment (G5.01).","inputSchema":{"type":"object","properties":{"segmentId":{"type":"string"},"pivot":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"connector":{"type":"object"}},"required":["segmentId","pivot"]}},{"name":"sculta_rig_set_segment_collision","description":"Set collision intent on a rigid blocky segment (G5.01).","inputSchema":{"type":"object","properties":{"segmentId":{"type":"string"},"collision":{"type":"object"}},"required":["segmentId","collision"]}},{"name":"sculta_rig_verify_rigid","description":"Verify zero gaps, zero shearing, and exact 1.0 weights across posed angles (G5.01).","inputSchema":{"type":"object","properties":{"bones":{"type":"array","items":{"type":"string"}},"anglesDeg":{"type":"array","items":{"type":"number"}}}}},{"name":"sculta_rig_autorig_humanoid","description":"Infer upright humanoid landmarks with confidence scores, optional fingers/toe/clavicles, and optionally bind (G5.02).","inputSchema":{"type":"object","properties":{"pose":{"type":"string","enum":["auto","t","a"]},"asymmetric":{"type":"boolean"},"includeFingers":{"type":"boolean"},"includeToe":{"type":"boolean"},"includeClavicles":{"type":"boolean"},"bind":{"type":"boolean"},"weightMethod":{"type":"string","enum":["idw","geodesic","voxel"]}}}},{"name":"sculta_rig_edit_landmark","description":"Edit an inferred humanoid landmark before binding (pure, mirror/children optional) (G5.02).","inputSchema":{"type":"object","properties":{"name":{"type":"string"},"position":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"mirror":{"type":"boolean"},"children":{"type":"boolean"}},"required":["name","position"]}},{"name":"sculta_rig_autorig_creature","description":"Auto-rig nonhuman creatures (quadruped, spider, humanoidMonster, sixArmedMonster, wingedTailed, tentacle) with branch detection and verification (G5.03).","inputSchema":{"type":"object","properties":{"template":{"type":"string","enum":["auto","quadruped","spider","humanoidMonster","sixArmedMonster","wingedTailed","tentacle"]},"tailSegments":{"type":"integer","minimum":0,"maximum":10},"tentacleSegments":{"type":"integer","minimum":2,"maximum":24},"includeJaw":{"type":"boolean"}}}},{"name":"sculta_rig_override_branch","description":"Manually override an inferred creature branch hint/side/contact point (G5.03).","inputSchema":{"type":"object","properties":{"branchId":{"type":"string"},"typeHint":{"type":"string"},"side":{"type":"string","enum":["L","R","C"]},"contactPoint":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["branchId"]}},{"name":"sculta_rig_auto_weights","description":"Compute automatic skin weights using idw, geodesic, or per-shell voxel diffusion with simultaneous all-slot normalization (G5.06).","inputSchema":{"type":"object","properties":{"method":{"type":"string","enum":["idw","geodesic","voxel"]},"influencesPerVertex":{"type":"integer","minimum":1,"maximum":32},"sideGate":{"type":"boolean"},"voxelRes":{"type":"integer","minimum":8,"maximum":64}}}},{"name":"sculta_rig_benchmark_weights","description":"Benchmark idw, geodesic, and voxel skin weighting methods on the active mesh and rig (G5.06).","inputSchema":{"type":"object","properties":{"influencesPerVertex":{"type":"integer","minimum":1,"maximum":32},"sideGate":{"type":"boolean"}}}},{"name":"sculta_weight_paint","description":"Paint skin weights with add/subtract/replace, falloff curve, bone locks, and backface culling (G5.07).","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"center":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"radius":{"type":"number"},"strength":{"type":"number","minimum":0,"maximum":1},"mode":{"type":"string","enum":["add","subtract","replace"]},"falloff":{"type":"string","enum":["cosine","linear","smoothstep","sharp","constant"]},"frontFacesOnly":{"type":"boolean"},"viewDir":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["boneId","center","radius","strength"]}},{"name":"sculta_weight_smooth","description":"Smooth skin weights across mesh topology while honoring locked bones and protected vertices (G5.07).","inputSchema":{"type":"object","properties":{"iterations":{"type":"integer","minimum":0,"maximum":50},"factor":{"type":"number","minimum":0,"maximum":1}}}},{"name":"sculta_weight_mirror","description":"Mirror skin weights spatially left/right across matching bone pairs (G5.07).","inputSchema":{"type":"object","properties":{"from":{"type":"string","enum":["left","right"]},"tolerance":{"type":"number"},"midlineX":{"type":"number"}}}},{"name":"sculta_weight_normalize","description":"Normalize all skin weight slots simultaneously while preserving locked bones (G5.07).","inputSchema":{"type":"object","properties":{"lockedBones":{"type":"array","items":{"type":"string"}}}}},{"name":"sculta_weight_lock_bone","description":"Lock or unlock a bone against weight painting and smoothing changes (G5.07).","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"locked":{"type":"boolean"}},"required":["boneId","locked"]}},{"name":"sculta_weight_transfer","description":"Transfer skin weights from a source mesh/binding onto the current mesh topology (G5.07).","inputSchema":{"type":"object","properties":{"sourceMesh":{"type":"object"},"sourceBinding":{"type":"object"},"method":{"type":"string","enum":["nearestFace","nearestVertex"]}},"required":["sourceMesh","sourceBinding"]}},{"name":"sculta_weight_inspect","description":"Inspect weights for a specific vertex or bone, plus optional heatmap data (G5.07).","inputSchema":{"type":"object","properties":{"vertexIndex":{"type":"integer","minimum":0},"boneId":{"type":"string"},"includeHeatmap":{"type":"boolean"},"palette":{"type":"string","enum":["thermal","viridis"]}}}},{"name":"sculta_rig_validate","description":"Validate a rig document for hierarchy, transforms, inverse binds, skin weights, tracks, constraints, deformation, and target-format compatibility.","inputSchema":{"type":"object","properties":{"target":{"type":"string","enum":["generic","glb","roblox","r15","fbx","binaryfbx"]}}}},{"name":"sculta_rig_repair","description":"Apply a pure reversible rig repair (or all safe repairs) and update the rig document.","inputSchema":{"type":"object","properties":{"repairId":{"type":"string"},"target":{"type":"string"}}}},{"name":"sculta_rig_retarget","description":"Build a retarget map and preview/bake an animation clip onto the target rig without mutating the source clip.","inputSchema":{"type":"object","properties":{"rootPolicy":{"type":"string","enum":["scaled","inPlace","preserveSource","none"]},"sampleRate":{"type":"number"},"previewOnly":{"type":"boolean"}}}},{"name":"sculta_rig_compare_skinning","description":"Compare LBS, DQS, and hybrid skinning across bend/twist angles for volume, strain, thickness, collapse, and inversions.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"axis":{"type":"array","items":{"type":"number"}},"anglesDeg":{"type":"array","items":{"type":"number"}},"dqsBlend":{"type":"number"}},"required":["boneId"]}},{"name":"sculta_rig_add_follower","description":"Add a pure half-angle corrective follower bone under a joint for portable skeletal export baking.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"ratio":{"type":"number"},"bulgeScale":{"type":"number"}},"required":["boneId"]}},{"name":"sculta_rig_roblox_audit","description":"Audit rig, skin weights, triangles, names, and authoring methods against official Roblox Creator Hub limits.","inputSchema":{"type":"object","properties":{"isLayeredAccessory":{"type":"boolean"}}}},{"name":"sculta_rig_roblox_optimize","description":"Preview or run pure Roblox optimization (prune unused bones, clear root weights, combine all slots to top 4, pose error guard).","inputSchema":{"type":"object","properties":{"previewOnly":{"type":"boolean"},"maxAllowedPoseError":{"type":"number"}}}},{"name":"sculta_rig_face_pose","description":"Evaluate blended facial expressions and clamped bone controls (jaw, eyes, lids, brows, lips, FACS aliases).","inputSchema":{"type":"object","properties":{"expressions":{"type":"object"},"controls":{"type":"object"}}}}];
SCULTA_TOOLS.push(...GAP5_TOOLS);
const read=new Set(['status','get_script','inspect','render','export','material_get','capabilities','scene','project','landscape_plan']);
for(const entry of SCULTA_TOOLS){
  const readOnlyHint=read.has(entry.name.slice(7))||GAP5_READ.has(entry.name);
  entry.annotations={readOnlyHint,destructiveHint:!readOnlyHint};
  if(!readOnlyHint){
    entry.inputSchema.properties.previewOnly={type:'boolean',description:'Return an edit summary without changing the scene.'};
    entry.description+=' Requires review on the phone.';
  }
}

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error('Sculta returned an unsupported binary value.');
}

function encodeBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    for (let index = 0; index < chunk.length; index += 1) binary += String.fromCharCode(chunk[index]);
  }
  return btoa(binary);
}

function assertScript(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('A non-empty Sculta script is required.');
  if (value.length > MAX_SCRIPT_CHARS) throw new Error('Sculta scripts are limited to 1 MB.');
  return value;
}

export async function executeScultaTool(name, args = {}, context) {
  if (!context || typeof context !== 'object') throw new Error('Sculta tool context is unavailable.');

  switch (name) {
    case 'sculta_status':
      return context.getStatus();
    case 'sculta_get_script':
      return { script: context.getScript() };
    case 'sculta_set_script': {
      const script = assertScript(args.script);
      return context.setScript(script);
    }
    case 'sculta_build': {
      const script = assertScript(args.script);
      return context.build(script);
    }
    case 'sculta_inspect':
      return context.inspect();
    case 'sculta_render': {
      const bytes = asBytes(await context.render());
      if (bytes.byteLength > MAX_EXPORT_BYTES) throw new Error('PNG preview exceeds the 4 MB MCP response limit.');
      return { mimeType: 'image/png', encoding: 'base64', data: encodeBase64(bytes) };
    }
    case 'sculta_export': {
      const format = String(args.format ?? '').toLowerCase().replace(/^\./, '');
      if (!FORMATS.has(format)) throw new Error(`Unsupported Sculta export format: ${format || '(empty)'}`);
      const bytes = asBytes(await context.export(format));
      if (bytes.byteLength > MAX_EXPORT_BYTES) throw new Error('Export exceeds the 4 MB MCP response limit. Export locally from the app instead.');
      return {
        filename: `sculta-model.${format === 'stp' ? 'step' : format}`,
        mimeType: format === 'png' ? 'image/png' : format === 'svg' ? 'image/svg+xml' : format === 'obj' || format === 'sculta' || format === 'txt' ? 'text/plain' : 'application/octet-stream',
        encoding: 'base64',
        data: encodeBase64(bytes)
      };
    }
    case 'sculta_material_get':
      return context.getMaterial();
    case 'sculta_material_set':
      if (!args || typeof args !== 'object' || !Object.keys(args).length) throw new Error('Provide at least one material property to update.');
      return context.setMaterial(args);
    case 'sculta_material_preset':
      return context.applyMaterialPreset(args.name);
    case 'sculta_redo':
      return context.redo();
    case 'sculta_undo':
      return context.undo();
    default:
      if(SCULTA_TOOLS.some(t=>t.name===name)&&context.command) return context.command(name,args);
      throw new Error(`Unknown Sculta tool: ${String(name)}`);
  }
}
