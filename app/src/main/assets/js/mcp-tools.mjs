import {AI_TOOL_DEFINITIONS} from './ai-tools.mjs';
const MAX_SCRIPT_CHARS = 1_000_000;
const MAX_EXPORT_BYTES = 4 * 1024 * 1024;
const FORMATS = new Set(['glb', 'step', '3mf', 'stl', 'obj', 'svg', 'png', 'sculta', 'txt', 'scultaproject', 'fbx']);

const number=(minimum,maximum)=>({type:'number',minimum,maximum});
const choice=(...values)=>({type:'string',enum:values});
const vector=limit=>({x:number(-limit,limit),y:number(-limit,limit),z:number(-limit,limit)});
const id={type:'string',minLength:1,maxLength:128};
const integer=(minimum,maximum)=>({type:'integer',minimum,maximum});
const mapSlots=['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap'];
const surfaceArgs={
  preset:{...id,description:'Name from surface_inspect, e.g. steel, linen, weather or glass.'},
  graph:{type:'string',minLength:2,maxLength:65536,description:'Optional version 1 graph JSON. Defaults to the stored graph or driftwood.'},
  seed:integer(0,65535),
  changes:{type:'string',minLength:2,maxLength:8192,description:'JSON array of up to 32 edits. Examples [{"add":{"id":"dry","type":"value","params":{"value":0.8}}},{"id":"out","port":"roughnessMap","from":"dry"},{"id":"dry","param":"value","value":0.6}]. Use from null to disconnect or {"remove":"dry"} to delete.'}
};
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
      properties: { format: { type: 'string', enum: [...FORMATS] }, clip: { type: 'string', maxLength: 128, description: 'FBX only: export this one animation clip. Roblox takes one per file.' } },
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
  tool('surface_inspect','Inspect the open UV painting, graph, tile, layers, channel outputs, preset names and typed node controls.'),
  tool('surface_preview','Render a PNG of a candidate graph without changing paint. Use preset or graph JSON and optional changes. Inspect the actual lit image before surface_apply. Committed reads the active composite.',{
    ...surfaceArgs,channel:choice('lit','mesh','committed',...mapSlots),turn:number(-180,180),angle:number(-180,180),size:choice('64','128','256')},[]),
  tool('surface_uv','Open Edit texture on the selected static mesh. Unwrap packs islands. Existing keeps UVs and restores saved stacks at their original size. Close preserves edits.',{
    mode:choice('unwrap','existing','close'),size:choice('256','512','1024')},['mode']),
  tool('surface_apply','Replace the active layers for all connected outputs with a validated graph. Creates missing channels and updates the physical finish as one undo step.',{...surfaceArgs},[]),
  tool('surface_layer','Edit an open paint stack. Zero-based index selects an existing layer. Style sets mask and filter fields. Paint or mask dabs use u,v from top left and a pixel radius.',{
    action:choice('select','add','copy-layer','remove-layer','group','ungroup','raise','lower','clear-mask','style','paint','mask-hide','mask-show'),
    channel:choice(...mapSlots),index:integer(0,5),name:{type:'string',maxLength:32},visible:{type:'boolean'},opacity:number(0,1),
    blend:choice('source-over','multiply','screen','overlay','soft-light','darken','lighten','color-dodge','color-burn','hard-light','difference','exclusion','hue','saturation','color','luminosity'),generator:choice('none','noise','cells','checker','wave'),
    cutoff:integer(0,100),invert:{type:'boolean'},scale:integer(1,128),seed:integer(0,65535),
    brightness:integer(0,200),contrast:integer(0,200),saturation:integer(0,200),
    color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},u:number(0,1),v:number(0,1),radius:number(1,128)},['action']),
  tool('surface_bake','Bake a selected static target from a scene mesh UUID or self. Writes active normal, AO or roughness (curvature) layer or a separate project data map. Reach is percent of source diagonal.',{
    mode:choice('normal','ao','curvature','ray-normal','position','height','thickness'),source:id,
    outside:number(.01,100),inside:number(0,100),padding:integer(0,16),repair:integer(0,2),supersample:{type:'boolean'}},['mode','source']),
  tool('surface_roblox','Get a static SurfaceAppearance ZIP (base64) from the selected painted atlas or up to eight visible painted parts. Set a map size limit to optimize resolution. Use the local ZIP button for larger assets. Studio assignments are manual.',{
    scope:choice('selected','painted'),limit:choice('256','512','1024')},[]),
  tool('rig','Replace a selected static mesh with a weighted rig.',{kind:choice('chain','human','quad')}),
  tool('pose','Rotate one bone in degrees on the selected rig. Use scene for IDs.',{bone:id,...vector(180)}),
  tool('keyframe','Record or replace a key in seconds for the selected object or active bone.',{target:choice('object','bone'),time:number(0,30)}),
  tool('project','Read project name, workspace, playhead and current selection. Use export with scultaproject to download.'),
  tool('landscape_plan','Inspect the scene landscape or default terrain. Optionally test JSON changes to nodes, output, seed, detail, spacing and trees. Return a pasteable graph and repair suggestions without editing.',{changes:{type:'string',minLength:2,maxLength:4096}},[]),
  tool('sequence','Apply 1–12 transforms to the selected object in order. steps is a JSON array of sculta_transform arguments.',{steps:{type:'string',minLength:2,maxLength:2048}}),
  tool('blocky_character','Replace the scene with a rigged blocky R15 character. scale is a percentage. Colors are #rrggbb and default to the style.',{
    style:choice('Classic','Slim','Brute','Toon'),scale:{type:'integer',minimum:85,maximum:125},
    ...Object.fromEntries(['skin','shirt','trousers','hair'].map(key=>[key,{type:'string',pattern:'^#[0-9a-fA-F]{6}$'}]))},['style','scale']),
  tool('monster','Replace the scene with a rigged organic monster or ghost. Demon has six arms, Faceless is a shrouded blank-faced ghost, Spectre is translucent and hooded, Spider has eight legs. Everything but kind, size, bulk and detail is optional and defaults to the kind. pairs adds arms to upright kinds. legs, arms, head and claws are percentages. size and bulk are percentages. The skin has 3,400 triangles at mobile, 7,500 at game and 16,500 at high detail. Comes with ready Idle, Walk, Run and Attack clips (Glide instead of Walk and Run for ghosts, Fly for bat wings); the answer lists their speed in metres per second.',{
    kind:choice('Crawler','Hound','Demon','Faceless','Spectre','Spider'),size:{type:'integer',minimum:50,maximum:200},bulk:{type:'integer',minimum:75,maximum:130},
    detail:choice('mobile','game','high'),skin:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},
    ...Object.fromEntries(Object.entries({legs:[60,150],arms:[60,150],head:[60,160],claws:[25,300],pairs:[0,2],tentacles:[0,6],asymmetry:[0,100],seed:[1,9999]}).map(([key,[minimum,maximum]])=>[key,{type:'integer',minimum,maximum}])),
    horns:choice('none','curved','straight','crown'),tail:choice('none','whip','club'),wings:choice('none','bat'),eyes:{type:'integer',enum:[0,2,4,6]},
    pupils:choice('none','round','slit'),hair:choice('none','long','mane')},['kind','size','bulk','detail']),
  tool('clothing','Add or replace a fitted shirt or trousers on the selected rigged character or monster. damage tears the cloth, seed changes the tear pattern.',{
    type:choice('shirt','trousers'),damage:{type:'integer',minimum:0,maximum:100},color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},seed:{type:'integer',minimum:1,maximum:9999}}),
  tool('unwrap','Unwrap the selected mesh, or all visible parts onto one shared map, and bake their colors into a base color texture. Works on rigged meshes. Replaces existing UVs.',{
    target:choice('selected','all'),size:{type:'integer',enum:[256,512,1024]}}),
  tool('surface_detail','Bake wrinkles, scars or scales onto the selected skin as a normal map and a color tint. The mesh needs UVs and no normal map.',{
    style:choice('wrinkles','scars','scales'),strength:{type:'integer',minimum:0,maximum:100},seed:{type:'integer',minimum:1,maximum:9999},size:{type:'integer',enum:[256,512,1024]}}),
  tool('rollback','Restore the project from before the last approved edit. Replaces newer changes and resets undo history.')
];
const GAP5_READ=new Set(["sculta_skeleton_solve_order","sculta_skeleton_evaluate_constraints","sculta_rig_verify_rigid","sculta_rig_benchmark_weights","sculta_weight_inspect","sculta_rig_validate","sculta_rig_compare_skinning","sculta_rig_roblox_audit"]);
const GAP5_TOOLS=[{"name":"sculta_skeleton_create_bone","description":"Create a new bone under an existing parent bone with pure snapshot-safe state updates.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"name":{"type":"string"},"parentId":{"type":"string"},"position":{"type":"array","items":{"type":"number"}},"quaternion":{"type":"array","items":{"type":"number"}},"scale":{"type":"array","items":{"type":"number"}},"restTransform":{"type":"object"},"worldTransform":{"type":"object"},"meta":{"type":"object"},"attachment":{"type":"object"}},"required":["parentId"]}},{"name":"sculta_skeleton_rename_bone","description":"Rename a bone display name while keeping its stable bone ID and references unchanged.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"name":{"type":"string"}},"required":["boneId","name"]}},{"name":"sculta_skeleton_reparent_bone","description":"Reparent a bone under a new ancestor while optionally preserving world rest pose and remapping animation.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"newParentId":{"type":"string"},"preserveWorld":{"type":"boolean"},"remapAnimation":{"type":"boolean"}},"required":["boneId","newParentId"]}},{"name":"sculta_skeleton_duplicate_bone","description":"Duplicate a bone subtree under a target parent with unique IDs and optional metadata, constraints, and animation copies.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"parentId":{"type":"string"},"idSuffix":{"type":"string"},"transformOffset":{"type":"array","items":{"type":"number"}},"copyMeta":{"type":"boolean"},"copyConstraints":{"type":"boolean"},"copyAnimation":{"type":"boolean"}},"required":["boneId"]}},{"name":"sculta_skeleton_mirror_bone","description":"Mirror a bone subtree across the YZ plane (.L <-> .R) using proper rotations and positive scale.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"parentId":{"type":"string"},"copyConstraints":{"type":"boolean"},"copyAnimation":{"type":"boolean"}},"required":["boneId"]}},{"name":"sculta_skeleton_delete_bone","description":"Delete a non-root bone with explicit child handling (reparent-children, delete-subtree, or fail) and cleanup.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"mode":{"type":"string","enum":["reparent-children","delete-subtree","fail"]},"remapWeights":{"type":"boolean"},"remapAnimation":{"type":"boolean"}},"required":["boneId"]}},{"name":"sculta_skeleton_add_appendage","description":"Attach an arm, leg, tail, wing, jaw, tentacle, spine, horn, or chain appendage with optional mirroring and cycle-free constraints.","inputSchema":{"type":"object","properties":{"kind":{"type":"string","enum":["arm","leg","tail","wing","jaw","tentacle","spine","horn","chain"]},"idPrefix":{"type":"string"},"parentId":{"type":"string"},"side":{"type":"string","enum":["L","R","C"]},"mirror":{"type":"boolean"},"segments":{"type":"integer"},"length":{"type":"number"},"direction":{"type":"array","items":{"type":"number"}},"worldStart":{"type":"array","items":{"type":"number"}},"addConstraints":{"type":"boolean"},"tags":{"type":"array","items":{"type":"string"}}},"required":["kind","parentId"]}},{"name":"sculta_skeleton_resolve_multi_root","description":"Resolve multi-root candidate bones using an explicit strategy: wrap-root, select-primary, or reject.","inputSchema":{"type":"object","properties":{"rawBones":{"type":"array"},"strategy":{"type":"string","enum":["wrap-root","select-primary","reject"]},"rootId":{"type":"string"},"rootName":{"type":"string"},"primaryRootId":{"type":"string"},"apply":{"type":"boolean"}},"required":["rawBones","strategy"]}},{"name":"sculta_skeleton_solve_ik","description":"Solve inverse kinematics for a contiguous bone chain using analytic two-bone, FABRIK, or damped CCD.","inputSchema":{"type":"object","properties":{"chainBoneIds":{"type":"array","items":{"type":"string"}},"target":{"type":"array","items":{"type":"number"}},"solver":{"type":"string","enum":["auto","two-bone","fabrik","ccd"]},"pole":{"type":"array","items":{"type":"number"}},"targetSpace":{"type":"string","enum":["world","parent","local","bone"]},"poleSpace":{"type":"string","enum":["world","parent","local","bone"]},"endOrientation":{"type":"array","items":{"type":"number"}},"tolerance":{"type":"number"},"maxIterations":{"type":"integer"},"pose":{"type":"object"}},"required":["chainBoneIds","target"]}},{"name":"sculta_skeleton_evaluate_constraints","description":"Evaluate all bone constraints in deterministic topological order with cycle detection.","inputSchema":{"type":"object","properties":{"constraints":{"type":"array"},"passes":{"type":"integer"},"pose":{"type":"object"}}}},{"name":"sculta_skeleton_bake_constraints","description":"Bake evaluated bone constraints into portable animation tracks and report max live-vs-baked residual.","inputSchema":{"type":"object","properties":{"constraints":{"type":"array"},"fps":{"type":"number"},"startTime":{"type":"number"},"endTime":{"type":"number"},"passes":{"type":"integer"},"apply":{"type":"boolean"}}}},{"name":"sculta_skeleton_solve_order","description":"Compute deterministic parent-before-child solve order grouped by root, core, limbs, and appendages.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_rig_bind_rigid","description":"Bind segmented blocky character geometry with exact rigid 1.0 weights, pivots, connectors, and collision intent (G5.01).","inputSchema":{"type":"object","properties":{"segments":{"type":"array","description":"Array of { id, boneId, startVertex, endVertex, vertexIndices?, pivot?, connector?, collision? }."},"strict":{"type":"boolean"},"fallbackBoneId":{"type":"string"}}}},{"name":"sculta_rig_set_segment_pivot","description":"Set pivot and optional connector on a rigid blocky segment (G5.01).","inputSchema":{"type":"object","properties":{"segmentId":{"type":"string"},"pivot":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"connector":{"type":"object"}},"required":["segmentId","pivot"]}},{"name":"sculta_rig_set_segment_collision","description":"Set collision intent on a rigid blocky segment (G5.01).","inputSchema":{"type":"object","properties":{"segmentId":{"type":"string"},"collision":{"type":"object"}},"required":["segmentId","collision"]}},{"name":"sculta_rig_verify_rigid","description":"Verify zero gaps, zero shearing, and exact 1.0 weights across posed angles (G5.01).","inputSchema":{"type":"object","properties":{"bones":{"type":"array","items":{"type":"string"}},"anglesDeg":{"type":"array","items":{"type":"number"}}}}},{"name":"sculta_rig_autorig_humanoid","description":"Infer upright humanoid landmarks with confidence scores, optional fingers/toe/clavicles, and optionally bind (G5.02).","inputSchema":{"type":"object","properties":{"pose":{"type":"string","enum":["auto","t","a"]},"asymmetric":{"type":"boolean"},"includeFingers":{"type":"boolean"},"includeToe":{"type":"boolean"},"includeClavicles":{"type":"boolean"},"bind":{"type":"boolean"},"weightMethod":{"type":"string","enum":["idw","geodesic","voxel"]}}}},{"name":"sculta_rig_edit_landmark","description":"Edit an inferred humanoid landmark before binding (pure, mirror/children optional) (G5.02).","inputSchema":{"type":"object","properties":{"name":{"type":"string"},"position":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"mirror":{"type":"boolean"},"children":{"type":"boolean"}},"required":["name","position"]}},{"name":"sculta_rig_autorig_creature","description":"Auto-rig nonhuman creatures (quadruped, spider, humanoidMonster, sixArmedMonster, wingedTailed, tentacle) with branch detection and verification (G5.03).","inputSchema":{"type":"object","properties":{"template":{"type":"string","enum":["auto","quadruped","spider","humanoidMonster","sixArmedMonster","wingedTailed","tentacle"]},"tailSegments":{"type":"integer","minimum":0,"maximum":10},"tentacleSegments":{"type":"integer","minimum":2,"maximum":24},"includeJaw":{"type":"boolean"}}}},{"name":"sculta_rig_override_branch","description":"Manually override an inferred creature branch hint/side/contact point (G5.03).","inputSchema":{"type":"object","properties":{"branchId":{"type":"string"},"typeHint":{"type":"string"},"side":{"type":"string","enum":["L","R","C"]},"contactPoint":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["branchId"]}},{"name":"sculta_rig_auto_weights","description":"Compute automatic skin weights using idw, geodesic, or per-shell voxel diffusion with simultaneous all-slot normalization (G5.06).","inputSchema":{"type":"object","properties":{"method":{"type":"string","enum":["idw","geodesic","voxel"]},"influencesPerVertex":{"type":"integer","minimum":1,"maximum":32},"sideGate":{"type":"boolean"},"voxelRes":{"type":"integer","minimum":8,"maximum":64}}}},{"name":"sculta_rig_benchmark_weights","description":"Benchmark idw, geodesic, and voxel skin weighting methods on the active mesh and rig (G5.06).","inputSchema":{"type":"object","properties":{"influencesPerVertex":{"type":"integer","minimum":1,"maximum":32},"sideGate":{"type":"boolean"}}}},{"name":"sculta_weight_paint","description":"Paint skin weights with add/subtract/replace, falloff curve, bone locks, and backface culling (G5.07).","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"center":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"radius":{"type":"number"},"strength":{"type":"number","minimum":0,"maximum":1},"mode":{"type":"string","enum":["add","subtract","replace"]},"falloff":{"type":"string","enum":["cosine","linear","smoothstep","sharp","constant"]},"frontFacesOnly":{"type":"boolean"},"viewDir":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["boneId","center","radius","strength"]}},{"name":"sculta_weight_smooth","description":"Smooth skin weights across mesh topology while honoring locked bones and protected vertices (G5.07).","inputSchema":{"type":"object","properties":{"iterations":{"type":"integer","minimum":0,"maximum":50},"factor":{"type":"number","minimum":0,"maximum":1}}}},{"name":"sculta_weight_mirror","description":"Mirror skin weights spatially left/right across matching bone pairs (G5.07).","inputSchema":{"type":"object","properties":{"from":{"type":"string","enum":["left","right"]},"tolerance":{"type":"number"},"midlineX":{"type":"number"}}}},{"name":"sculta_weight_normalize","description":"Normalize all skin weight slots simultaneously while preserving locked bones (G5.07).","inputSchema":{"type":"object","properties":{"lockedBones":{"type":"array","items":{"type":"string"}}}}},{"name":"sculta_weight_lock_bone","description":"Lock or unlock a bone against weight painting and smoothing changes (G5.07).","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"locked":{"type":"boolean"}},"required":["boneId","locked"]}},{"name":"sculta_weight_transfer","description":"Transfer skin weights from a source mesh/binding onto the current mesh topology (G5.07).","inputSchema":{"type":"object","properties":{"sourceMesh":{"type":"object"},"sourceBinding":{"type":"object"},"method":{"type":"string","enum":["nearestFace","nearestVertex"]}},"required":["sourceMesh","sourceBinding"]}},{"name":"sculta_weight_inspect","description":"Inspect weights for a specific vertex or bone, plus optional heatmap data (G5.07).","inputSchema":{"type":"object","properties":{"vertexIndex":{"type":"integer","minimum":0},"boneId":{"type":"string"},"includeHeatmap":{"type":"boolean"},"palette":{"type":"string","enum":["thermal","viridis"]}}}},{"name":"sculta_rig_validate","description":"Validate a rig document for hierarchy, transforms, inverse binds, skin weights, tracks, constraints, deformation, and target-format compatibility.","inputSchema":{"type":"object","properties":{"target":{"type":"string","enum":["generic","glb","roblox","r15","fbx","binaryfbx"]}}}},{"name":"sculta_rig_repair","description":"Apply a pure reversible rig repair (or all safe repairs) and update the rig document.","inputSchema":{"type":"object","properties":{"repairId":{"type":"string"},"target":{"type":"string"}}}},{"name":"sculta_rig_retarget","description":"Bake editable animation or choose an imported skeletal clip from a source rig in this scene onto the selected editable target rig; source remains unchanged. Choose source mesh UUID from sculta_scene and explicitly enable replace if the target has tracks.","inputSchema":{"type":"object","properties":{"sourceMeshId":{"type":"string","minLength":1,"maxLength":128},"clipIndex":{"type":"integer","minimum":0,"maximum":1023},"rootPolicy":{"type":"string","enum":["scaled","inPlace","preserveSource","none"]},"sampleRate":{"type":"number","minimum":1,"maximum":120},"scaleRatio":{"type":"number","minimum":0.000001,"maximum":1000000},"basisCorrection":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4},"overrides":{"type":"object"},"replace":{"type":"boolean"},"previewOnly":{"type":"boolean"}},"required":["sourceMeshId"]}},{"name":"sculta_rig_compare_skinning","description":"Compare LBS, DQS, and hybrid skinning across bend/twist angles for volume, strain, thickness, collapse, and inversions.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"axis":{"type":"array","items":{"type":"number"}},"anglesDeg":{"type":"array","items":{"type":"number"}},"dqsBlend":{"type":"number"}},"required":["boneId"]}},{"name":"sculta_rig_add_follower","description":"Add a pure half-angle corrective follower bone under a joint for portable skeletal export baking.","inputSchema":{"type":"object","properties":{"boneId":{"type":"string"},"ratio":{"type":"number"},"bulgeScale":{"type":"number"}},"required":["boneId"]}},{"name":"sculta_rig_roblox_audit","description":"Audit rig, skin weights, triangles, names, and authoring methods against official Roblox Creator Hub limits.","inputSchema":{"type":"object","properties":{"isLayeredAccessory":{"type":"boolean"}}}},{"name":"sculta_rig_roblox_optimize","description":"Preview or run pure Roblox optimization (prune unused bones, clear root weights, combine all slots to top 4, pose error guard).","inputSchema":{"type":"object","properties":{"previewOnly":{"type":"boolean"},"maxAllowedPoseError":{"type":"number"}}}},{"name":"sculta_rig_face_pose","description":"Evaluate blended facial expressions and clamped bone controls (jaw, eyes, lids, brows, lips, FACS aliases).","inputSchema":{"type":"object","properties":{"expressions":{"type":"object"},"controls":{"type":"object"}}}}];
SCULTA_TOOLS.push(...GAP5_TOOLS);
SCULTA_TOOLS.push(
  tool('cinematic_inspect','Read the camera sequence, and the camera at a time in seconds.',{time:number(0,600)},[]),
  tool('cinematic_set','Replace the camera sequence with JSON {"version":1,"duration":5,"fps":24,"path":"smooth","audio":null,"cameras":[{"id":"cam1","keys":[{"time":0,"position":[0,1,4],"target":[0,1,0],"focal":35,"focus":null,"ease":"inout"}]}],"shots":[{"camera":"cam1","start":0}]}. Easing is linear, in, out, inout, strongin, strongout, strong, bounce or hold. Send "null" to remove it.',{sequence:{type:'string',minLength:4,maxLength:65536}}),
  tool('cinematic_bake','Sample the saved camera sequence on every frame: position, target, vertical field of view, focus and camera ID.',{fps:{type:'integer',enum:[24,30,60]}},[]),
  tool('roblox_animation_preflight','Check one animation clip against Roblox import rules. kind avatar also requires R15 joints. Does not test Studio.',{clip:{type:'string',maxLength:128},kind:choice('model','avatar')},[]));
const GAP7_READ=new Set(["sculta_phys_scene_inspect","sculta_phys_cache_inspect","sculta_phys_benchmark"]);
const GAP7_TOOLS=[{"name":"sculta_phys_sim_start","description":"Run jelly, cloth, liquid or tearing fabric on the visible model. soft: the model (or selected part) falls as jelly. cloth: a sheet drapes over it. liquid: liquid pours on it, or into it if it is hollow. tear: stretchy fabric that rips when pulled; then use sculta_phys_sim_rip. cloth and liquid also work on a rigged model in its current pose; tight tear fabric is put on in its rest pose, and the pose comes back after. Shows a preview; the model itself stays unchanged. Then use sculta_phys_sim_step, sculta_render to look, and sculta_phys_sim_end.","inputSchema":{"type":"object","properties":{"kind":{"type":"string","enum":["soft","cloth","liquid","tear"]},"shape":{"type":"string","enum":["wrap","curtain"],"description":"tear only: skin-tight around the model, or hanging in front of it"},"color":{"type":"string","pattern":"^#[0-9a-fA-F]{6}$","description":"tear only"},"what":{"type":"string","enum":["whole","selected"],"description":"soft and tear: which part"},"softness":{"type":"number","minimum":0,"maximum":1,"description":"soft only"},"lift":{"type":"number","minimum":0,"maximum":3,"description":"soft only, in model sizes"},"fabric":{"type":"string","enum":["silk","cotton","denim","leather","canvas","tights","rubber","paper"],"description":"cloth: silk, cotton, denim, leather, canvas. tear: tights, cotton, denim, rubber, paper"},"size":{"type":"number","minimum":0.3,"maximum":3,"description":"cloth or curtain width in model sizes"},"wind":{"type":"number","minimum":0,"maximum":20,"description":"cloth only"},"liquid":{"type":"string","enum":["water","honey","slime","chocolate","lava"]},"amount":{"type":"string","enum":["small","medium","large"],"description":"liquid only"},"aim":{"type":"string","enum":["middle","selected"],"description":"liquid only: pour over the middle or the selected part"}},"required":["kind"]}},{"name":"sculta_phys_sim_step","description":"Move the running jelly, cloth, liquid or fabric preview forward by seconds (up to 5) and stop there.","inputSchema":{"type":"object","properties":{"seconds":{"type":"number","minimum":0,"maximum":5}}}},{"name":"sculta_phys_sim_rip","description":"Pull, cut or punch a hole in the running tear fabric. at is a world point; the nearest fabric is used. pull drags it by move and lets go; far enough and it rips. cut slices from at along move. hole punches one of the given radius. Then use sculta_render to look.","inputSchema":{"type":"object","properties":{"tool":{"type":"string","enum":["pull","cut","hole"]},"at":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"move":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3,"description":"world distance, for pull and cut"},"radius":{"type":"number","minimum":0.005,"maximum":0.3,"description":"in model sizes"},"seconds":{"type":"number","minimum":0,"maximum":5,"description":"how long to run, default 1"},"hold":{"type":"boolean","description":"keep holding after a pull"}},"required":["at"]}},{"name":"sculta_phys_sim_scrub","description":"Show an earlier moment of the running or recovered simulation take. time is in seconds; status.take gives the range from and to. sculta_phys_sim_step goes on from the newest moment.","inputSchema":{"type":"object","properties":{"time":{"type":"number","minimum":0}},"required":["time"]}},{"name":"sculta_phys_sim_recover","description":"Bring back the take of a simulation that was cut off, for example when the app closed. Needs the same model. Then use sculta_phys_sim_scrub to look and sculta_phys_sim_end to keep or drop it.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_phys_sim_end","description":"Finish the preview. keep true makes the shown moment real as undoable edits (bent model, new cloth, fabric or liquid part); On a rigged model, kept cloth and tight fabric follow its bones. animate true with keep turns the last 8 seconds into an animation instead of one still shape, or the part of the take between from and to in seconds (up to the last 60 seconds); not for rigged models. keep false throws it away.","inputSchema":{"type":"object","properties":{"keep":{"type":"boolean"},"animate":{"type":"boolean"},"from":{"type":"number","minimum":0},"to":{"type":"number","minimum":0}},"required":["keep"]}},{"name":"sculta_phys_break_model","description":"Break the visible model (or the selected part) into solid pieces as one undo step. Parts must be closed solids. drop true lets the pieces fall right away as rigid bodies; then use sculta_phys_step and sculta_phys_end_model.","inputSchema":{"type":"object","properties":{"what":{"type":"string","enum":["whole","selected"]},"pieces":{"type":"integer","minimum":2,"maximum":40},"seed":{"type":"integer","minimum":0,"maximum":4294967295},"drop":{"type":"boolean"},"burst":{"type":"number","minimum":0,"maximum":1,"description":"with drop: how hard the pieces fly apart"},"lift":{"type":"number","minimum":0,"maximum":1000}}}},{"name":"sculta_phys_ragdoll","description":"Make a rigged model go limp: it falls on real joints, knees and elbows fold the right way, and it lands on the floor and on other plain parts. The fall is written as bone keys from the current time, replacing later keys, as one undo step. A moving rig carries its speed into the fall. seconds is the longest it may take, up to 60; it ends sooner once everything lies still. Select the rig first if there are several. direction is degrees from the way it faces: 0 forward, 180 back. push 0 to 8, limp 0 stiff to 1 loose, scene false ignores other parts. Then use sculta_ai_animation_seek and sculta_render to look.","inputSchema":{"type":"object","properties":{"push":{"type":"number","minimum":0,"maximum":8},"direction":{"type":"number","minimum":-180,"maximum":180},"limp":{"type":"number","minimum":0,"maximum":1},"seconds":{"type":"number","minimum":0.5,"maximum":60},"scene":{"type":"boolean"}},"additionalProperties":false}},{"name":"sculta_phys_drop_model","description":"Make rigid bodies from the visible model and drop it on a floor. mode whole: one solid piece; selected: the selected part falls onto the others; parts: every part is loose. Lengths are scene units, tilt is degrees. Replaces the physics scene; then use sculta_phys_step or sculta_phys_play, sculta_render to look, and sculta_phys_end_model to finish.","inputSchema":{"type":"object","properties":{"mode":{"type":"string","enum":["whole","selected","parts"]},"lift":{"type":"number","minimum":0,"maximum":1000},"tilt":{"type":"number","minimum":-90,"maximum":90},"bounce":{"type":"number","minimum":0,"maximum":1},"friction":{"type":"number","minimum":0,"maximum":2},"floor":{"type":"number","minimum":-100000,"maximum":100000}}}},{"name":"sculta_phys_end_model","description":"Finish a model drop. keep true leaves parts where they landed as undoable edits; keep false puts the model back.","inputSchema":{"type":"object","properties":{"keep":{"type":"boolean"}},"required":["keep"]}},{"name":"sculta_phys_scene_inspect","description":"Inspect the active physics scene schema, counts, quality profile, and budget status.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_phys_add_body","description":"Add a rigid body (static, kinematic, or dynamic) to the physics scene.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"name":{"type":"string"},"mode":{"type":"string","enum":["static","kinematic","dynamic"]},"mass":{"type":"number"},"position":{"type":"array","items":{"type":"number"}},"rotation":{"type":"array","items":{"type":"number"}},"friction":{"type":"number"},"restitution":{"type":"number"},"collisionGroup":{"type":"number"},"collisionMask":{"type":"number"}}}},{"name":"sculta_phys_update_body","description":"Update properties of an existing rigid body.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"mode":{"type":"string","enum":["static","kinematic","dynamic"]},"mass":{"type":"number"},"position":{"type":"array","items":{"type":"number"}},"friction":{"type":"number"},"restitution":{"type":"number"}},"required":["id"]}},{"name":"sculta_phys_remove_body","description":"Remove a rigid body and any colliders/constraints directly referencing it.","inputSchema":{"type":"object","properties":{"id":{"type":"string"}},"required":["id"]}},{"name":"sculta_phys_add_collider","description":"Add a collider shape to a body. Rejects dynamic concave triangleMesh colliders.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"bodyId":{"type":"string"},"shape":{"type":"string","enum":["box","sphere","capsule","cylinder","convexHull","compound","triangleMesh"]},"size":{"type":"array","items":{"type":"number"}},"radius":{"type":"number"},"points":{"type":"array","items":{"type":"array","items":{"type":"number"}}},"isSensor":{"type":"boolean"},"ccd":{"type":"boolean"}},"required":["bodyId","shape"]}},{"name":"sculta_phys_update_collider","description":"Update an existing collider shape, sensor flag, or CCD setting.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"isSensor":{"type":"boolean"},"ccd":{"type":"boolean"},"radius":{"type":"number"},"size":{"type":"array","items":{"type":"number"}}},"required":["id"]}},{"name":"sculta_phys_remove_collider","description":"Remove a collider by ID.","inputSchema":{"type":"object","properties":{"id":{"type":"string"}},"required":["id"]}},{"name":"sculta_phys_add_constraint","description":"Add a rigid-body constraint (fixed, hinge, slider, ball, coneTwist, distance, spring).","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"kind":{"type":"string","enum":["fixed","hinge","slider","ball","coneTwist","distance","spring"]},"bodyA":{"type":"string"},"bodyB":{"type":"string"},"breakForce":{"type":"number"},"limits":{"type":"array","items":{"type":"number"}}},"required":["kind","bodyA","bodyB"]}},{"name":"sculta_phys_update_constraint","description":"Update constraint break threshold or limits.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"breakForce":{"type":"number"},"limits":{"type":"array","items":{"type":"number"}}},"required":["id"]}},{"name":"sculta_phys_remove_constraint","description":"Remove a constraint by ID.","inputSchema":{"type":"object","properties":{"id":{"type":"string"}},"required":["id"]}},{"name":"sculta_phys_add_emitter","description":"Add a liquid or volumetric smoke/fire emitter to the scene.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"domain":{"type":"string","enum":["liquid","smoke","fire"]},"position":{"type":"array","items":{"type":"number"}},"rate":{"type":"number"},"maxParticles":{"type":"number"},"resolution":{"type":"array","items":{"type":"number"}}},"required":["domain"]}},{"name":"sculta_phys_add_fracture","description":"Add a seeded fracture definition to the scene with explicit fragment budget.","inputSchema":{"type":"object","properties":{"id":{"type":"string"},"targetId":{"type":"string"},"seed":{"type":"number"},"fragmentCount":{"type":"number"},"breakThreshold":{"type":"number"}},"required":["targetId"]}},{"name":"sculta_phys_set_settings","description":"Update gravity, fixedDt, maxSubsteps, seed, or qualityProfile on the physics scene.","inputSchema":{"type":"object","properties":{"gravity":{"type":"array","items":{"type":"number"}},"fixedDt":{"type":"number"},"maxSubsteps":{"type":"number"},"seed":{"type":"number"},"qualityProfile":{"type":"string","enum":["low","balanced","high","offline-bake","custom"]}}}},{"name":"sculta_phys_play","description":"Start live physics simulation playback.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_phys_pause","description":"Pause live physics simulation playback.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_phys_step","description":"Advance the simulation by a bounded number of fixed timesteps.","inputSchema":{"type":"object","properties":{"steps":{"type":"number"}}}},{"name":"sculta_phys_reset","description":"Reset the physics scene back to its initial snapshot.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_phys_undo","description":"Undo the last physics scene edit.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_phys_redo","description":"Redo a previously undone physics scene edit.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_phys_bake","description":"Produce a validated physics-bake contract envelope for a target without silently overwriting authored clips.","inputSchema":{"type":"object","properties":{"targetId":{"type":"string"},"targetKind":{"type":"string","enum":["object","skeleton","vertex-cache","mesh-sequence","flipbook"]},"fps":{"type":"number"},"durationSec":{"type":"number"},"topologyChanging":{"type":"boolean"}},"required":["targetId"]}},{"name":"sculta_phys_cache_inspect","description":"Inspect cache targets and estimated footprint for the active physics scene.","inputSchema":{"type":"object","properties":{}}},{"name":"sculta_phys_benchmark","description":"Evaluate the active physics scene against its target mobile quality profile budgets.","inputSchema":{"type":"object","properties":{"profile":{"type":"string","enum":["low","balanced","high","offline-bake","custom"]}}}},{"name":"sculta_phys_export","description":"Export a validated JSON snapshot of the physics scene with preflight budget notes.","inputSchema":{"type":"object","properties":{"target":{"type":"string","enum":["sculta","glb","roblox"]}}}}];
SCULTA_TOOLS.push(...GAP7_TOOLS);
const VFX_TOOLS=[
  {name:'sculta_vfx_audio_presets',description:'List 120 editable procedural sound presets.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
  {name:'sculta_vfx_audio_get',description:'Read the authored sound document and audio bindings.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
  {name:'sculta_vfx_audio_preset',description:'Replace only the sound document with a procedural preset, preserving the effect.',inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id'],additionalProperties:false}},
  {name:'sculta_vfx_audio_set',description:'Replace only the sound document with validated recipe JSON up to 256 KB.',inputSchema:{type:'object',properties:{audio:{type:'string',maxLength:262144}},required:['audio'],additionalProperties:false}},
  {name:'sculta_vfx_audio_measure',description:'Render authored audio offline and report actual sample rate, duration, peak, RMS and clipping.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
  {name:'sculta_vfx_presets',description:'List the built-in particle and visual effects.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
  {name:'sculta_vfx_get',description:'Read the effect saved in this project.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
  {name:'sculta_vfx_add_preset',description:'Replace the project effect with a built-in one.',inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id'],additionalProperties:false}},
  {name:'sculta_vfx_set',description:'Replace the project effect with sculta.vfx JSON.',inputSchema:{type:'object',properties:{effect:{type:'string',maxLength:262144}},required:['effect'],additionalProperties:false}},
  {name:'sculta_vfx_roblox',description:'Export the project effect as a Roblox Luau script with a fidelity report.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
  {name:'sculta_vfx_search',description:'Search about 90 built-in effects by words or tag, 25 at a time. Returns ids for sculta_vfx_add_preset and sculta_vfx_mix.',inputSchema:{type:'object',properties:{text:{type:'string',maxLength:80},tag:{type:'string',maxLength:32},offset:{type:'integer',minimum:0,maximum:1000}},additionalProperties:false}},
  {name:'sculta_vfx_mix',description:'Add a built-in effect to the project effect, keeping what is there. For example fire plus smoke.',inputSchema:{type:'object',properties:{id:{type:'string',maxLength:64}},required:['id'],additionalProperties:false}},
  {name:'sculta_vfx_tune',description:'Change the look of the whole effect, or one emitter, in one step. Numbers multiply the present value: 2 doubles, 0.5 halves. color recolours it and keeps light and dark.',inputSchema:{type:'object',properties:{...Object.fromEntries(['size','amount','speed','life','brightness'].map(key=>[key,{type:'number',minimum:.1,maximum:10}])),color:{type:'string',maxLength:7,description:'#rrggbb'},emitter:{type:'string',maxLength:64}},additionalProperties:false}},
  {name:'sculta_vfx_vary',description:'Make a variation of the effect by nudging its numbers. The same seed gives the same result. strength 0 to 1, default 0.4.',inputSchema:{type:'object',properties:{seed:{type:'integer',minimum:0,maximum:2147483647},strength:{type:'number',minimum:0,maximum:1}},additionalProperties:false}},
  {name:'sculta_vfx_emitters',description:'List the emitters of the project effect with their settings, without node graphs or triangle lists.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
  {name:'sculta_vfx_emitter_update',description:'Change only the named settings of one emitter. settings is a JSON object shaped like the emitter, for example {"spawn":{"rate":40},"init":{"size":[0.1,0.2]}}. Lists are replaced whole.',inputSchema:{type:'object',properties:{id:{type:'string',maxLength:64},settings:{type:'string',maxLength:65536}},required:['id','settings'],additionalProperties:false}},
  {name:'sculta_vfx_emitter_duplicate',description:'Copy one emitter of the project effect.',inputSchema:{type:'object',properties:{id:{type:'string',maxLength:64}},required:['id'],additionalProperties:false}},
  {name:'sculta_vfx_emitter_remove',description:'Delete one emitter of the project effect, with its links and animation.',inputSchema:{type:'object',properties:{id:{type:'string',maxLength:64}},required:['id'],additionalProperties:false}},
  {name:'sculta_vfx_show',description:'Show the effect at a time in seconds and hold it there, or play it. Changes nothing in the project. Call sculta_render afterwards to see it.',inputSchema:{type:'object',properties:{time:{type:'number',minimum:0,maximum:600},play:{type:'boolean'}},additionalProperties:false}},
  {name:'sculta_add_text',description:'Add 3D text beside the scene. size is the capital letter height in metres, leave it out to fit the scene; depth and bevel are shares of size.',inputSchema:{type:'object',properties:{text:{type:'string',minLength:1,maxLength:80},font:{type:'string',enum:['sans','serif']},size:{type:'number',minimum:0.001,maximum:100000},depth:{type:'number',minimum:0.01,maximum:3},bevel:{type:'number',minimum:0,maximum:0.08},color:{type:'string',maxLength:7}},required:['text'],additionalProperties:false}},
  {name:'sculta_add_tree',description:'Grow a tree beside the scene. size is its height in metres, leave it out to fit the scene; the same seed gives the same tree; leaves 0 is a bare tree.',inputSchema:{type:'object',properties:{kind:{type:'string',enum:['oak','ash','aspen','pine','bush']},season:{type:'string',enum:['summer','autumn','blossom','snow']},seed:{type:'integer',minimum:0,maximum:999999},leaves:{type:'number',minimum:0,maximum:1},size:{type:'number',minimum:0.001,maximum:100000}},additionalProperties:false}},
  {name:'sculta_scatter',description:'Copy one part many times over the surface of another, as one new mesh. source and ground are part uuids. spacing is a share of the copy width; slope is the steepest ground in degrees.',inputSchema:{type:'object',properties:{source:{type:'string',maxLength:64},ground:{type:'string',maxLength:64},count:{type:'integer',minimum:1,maximum:500},scale:{type:'number',minimum:0.01,maximum:20},vary:{type:'number',minimum:0,maximum:0.9},spacing:{type:'number',minimum:0,maximum:10},slope:{type:'number',minimum:1,maximum:180},upright:{type:'boolean'},seed:{type:'integer',minimum:0,maximum:999999}},required:['source','ground'],additionalProperties:false}},
  {name:'sculta_add_shape',description:'Add a ready shape beside the scene. count is teeth, points, turns, loops, sides, steps, hills, links, pickets, brick rows or grass tufts; thickness runs from 0.05 thin to 1 thick, and is height for terrain; seed changes rocks, terrain, bricks and grass; size is the longest side in metres, leave it out to fit the scene.',inputSchema:{type:'object',properties:{kind:{type:'string',enum:['gear','star','heart','ring','spring','knot','rock','gem','stairs','terrain','rope','chain','fence','bricks','grass']},count:{type:'integer',minimum:1,maximum:128},thickness:{type:'number',minimum:0.05,maximum:1},seed:{type:'integer',minimum:0,maximum:999999},size:{type:'number',minimum:0.001,maximum:100000},color:{type:'string',maxLength:7}},required:['kind'],additionalProperties:false}},
  {name:'sculta_draw',description:'Build a mesh from strokes, each a list of points [x, y, z, radius] in metres with y up; z and radius are optional. body melts thick strokes and single-point balls into one smooth skin, good for creatures; pipe makes a tube along each stroke; solid gives a closed outline depth along z. stay keeps your coordinates, otherwise it lands beside the scene. blend is how much strokes melt, detail is grid cells.',inputSchema:{type:'object',properties:{mode:{type:'string',enum:['pipe','body','solid']},strokes:{type:'array',minItems:1,maxItems:40,items:{type:'array',minItems:1,maxItems:400,items:{type:'array',minItems:2,maxItems:4,items:{type:'number'}}}},radius:{type:'number',minimum:0.00001,maximum:100000},depth:{type:'number',minimum:0.00001,maximum:100000},closed:{type:'boolean'},blend:{type:'number',minimum:0,maximum:3},detail:{type:'integer',minimum:16,maximum:96},stay:{type:'boolean'},color:{type:'string',maxLength:7}},required:['mode','strokes'],additionalProperties:false}},
  {name:'sculta_quick_motion',description:'Give one part a looping motion: spin, bounce, float, swing, pulse or shake. It replaces the keys of that part and starts in its present pose. seconds is one loop, times is how many loops are keyed, strength 1 is normal and a negative value turns the other way. Leave uuid out to use the selected part. Not for rigged parts. One undo step.',inputSchema:{type:'object',properties:{motion:{type:'string',enum:['spin','bounce','float','swing','pulse','shake']},seconds:{type:'number',minimum:0.1,maximum:60},strength:{type:'number',minimum:-5,maximum:5},times:{type:'integer',minimum:1,maximum:50},uuid:{type:'string',maxLength:64}},required:['motion'],additionalProperties:false}},
  {name:'sculta_flipbook_get',description:'Read the frame-by-frame drawing: settings and frame list, or every stroke of one frame.',inputSchema:{type:'object',properties:{frame:{type:'integer',minimum:1,maximum:300}},additionalProperties:false}},
  {name:'sculta_flipbook_edit',description:'Animate by drawing frames. The page is 1 tall and centred on 0,0 with y up; ratio is its width; z is optional depth toward you, and a 4th number from 0.05 to 1 thins the line there. Actions: add a frame after frame (or last), set replaces a frame, draw adds strokes to it, copy, remove, between draws count in-betweens to the next frame (strokes pair up in order), settings for fps, page and paper, clear, undo. sound plays an id from sculta_vfx_audio_presets when the frame starts; the sound action sets it, or removes it when left out. fill colours the inside of the outline. hold repeats a frame.',inputSchema:{type:'object',properties:{action:{type:'string',enum:['add','set','draw','sound','copy','remove','between','settings','clear','undo']},frame:{type:'integer',minimum:1,maximum:300},strokes:{type:'array',maxItems:400,items:{type:'object',properties:{points:{type:'array',minItems:1,maxItems:600,items:{type:'array',minItems:2,maxItems:4,items:{type:'number'}}},color:{type:'string',maxLength:7},width:{type:'number',minimum:0.001,maximum:0.5},fill:{type:'boolean'},layer:{type:'string',enum:['back','middle','front']}},required:['points'],additionalProperties:false}},hold:{type:'integer',minimum:1,maximum:60},sound:{type:'string',maxLength:80},count:{type:'integer',minimum:1,maximum:24},fps:{type:'integer',minimum:1,maximum:30},page:{type:'string',enum:['wide','square','tall']},paper:{type:'string',maxLength:7}},required:['action'],additionalProperties:false}},
  {name:'sculta_flipbook_render',description:'See one frame as a picture, or leave frame out for a sheet of up to 16 frames. turn and tilt look at it from the side, in degrees.',inputSchema:{type:'object',properties:{frame:{type:'integer',minimum:1,maximum:300},turn:{type:'number',minimum:-180,maximum:180},tilt:{type:'number',minimum:-89,maximum:89}},additionalProperties:false}},
  {name:'sculta_flipbook_to_scene',description:'Put the flipbook in the 3D scene as coloured meshes that show one frame at a time in the animation. size is the page height in metres, leave it out to fit the scene.',inputSchema:{type:'object',properties:{size:{type:'number',minimum:0.001,maximum:100000}},additionalProperties:false}},
  {name:'sculta_starter_models',description:'List the ready-made low-poly models (CC0) in the app, by words or category.',inputSchema:{type:'object',properties:{text:{type:'string',maxLength:80},category:{type:'string',maxLength:40}},additionalProperties:false}},
  {name:'sculta_add_starter_model',description:'Add a ready-made model beside the scene. Use an id from sculta_starter_models.',inputSchema:{type:'object',properties:{id:{type:'string',maxLength:64}},required:['id'],additionalProperties:false}},
  {name:'sculta_remesh',description:'Voxel remesh the selected closed mesh into even triangles, or fuse all visible solids into one. More cells keep finer shapes; flat areas are thinned to stay in budget. Textures and UVs are lost.',inputSchema:{type:'object',properties:{cells:{type:'integer',enum:[16,24,40,64,96,128]},budget:{type:'integer',minimum:1000,maximum:80000},detail:{type:'boolean'},preserve_volume:{type:'boolean'},fuse:{type:'boolean'}},additionalProperties:false}}
];
SCULTA_TOOLS.push(...VFX_TOOLS);
const PG_TOOLS=[{"name":"sculta_procedural_list_nodes","description":"List available procedural node types and their input/output socket types. Read-only.","inputSchema":{"type":"object","properties":{"offset":{"type":"integer","minimum":0,"maximum":10000},"limit":{"type":"integer","minimum":1,"maximum":100}},"required":[],"additionalProperties":false}},{"name":"sculta_procedural_list_presets","description":"List editable procedural benchmark preset names and categories. Read-only.","inputSchema":{"type":"object","properties":{"offset":{"type":"integer","minimum":0,"maximum":10000},"limit":{"type":"integer","minimum":1,"maximum":100}},"required":[],"additionalProperties":false}},{"name":"sculta_procedural_get_graph","description":"Read the current normalized procedural graph document, not baked mesh data. Read-only.","inputSchema":{"type":"object","properties":{},"required":[],"additionalProperties":false}},{"name":"sculta_procedural_validate","description":"Validate graph JSON, a named preset, or the current graph. Read-only.","inputSchema":{"type":"object","properties":{"graph":{"type":"string","minLength":2,"maxLength":1048576,"description":"Optional version 1 procedural graph JSON."},"preset":{"type":"string","minLength":1,"maxLength":120,"description":"Optional exact name from the procedural preset catalogue."}},"required":[],"additionalProperties":false}},{"name":"sculta_procedural_metrics","description":"Evaluate a graph, named preset, or current graph and summarize counts/bounds without returning geometry arrays. Does not create a preview or change the scene.","inputSchema":{"type":"object","properties":{"graph":{"type":"string","minLength":2,"maxLength":1048576,"description":"Optional version 1 procedural graph JSON."},"preset":{"type":"string","minLength":1,"maxLength":120,"description":"Optional exact name from the procedural preset catalogue."},"quality":{"type":"string","enum":["draft","preview","high","final","balanced"],"description":"Generation budget, not automatic decimation. Default balanced."}},"required":[],"additionalProperties":false}}];
SCULTA_TOOLS.push(...PG_TOOLS);
SCULTA_TOOLS.push(...AI_TOOL_DEFINITIONS.map(({read,...entry})=>structuredClone(entry)));
const AI_READ=new Set(AI_TOOL_DEFINITIONS.filter(t=>t.read).map(t=>t.name));
const read=new Set(['status','get_script','inspect','render','export','material_get','capabilities','scene','project','landscape_plan']);
for(const name of ['surface_inspect','surface_preview','surface_roblox'])read.add(name);
for(const name of ['cinematic_inspect','cinematic_bake','roblox_animation_preflight'])read.add(name);
for(const entry of SCULTA_TOOLS){
  const readOnlyHint=read.has(entry.name.slice(7))||AI_READ.has(entry.name)||GAP5_READ.has(entry.name)||GAP7_READ.has(entry.name)||['sculta_vfx_search','sculta_vfx_emitters','sculta_vfx_show','sculta_starter_models','sculta_flipbook_get','sculta_flipbook_render','sculta_vfx_presets','sculta_vfx_get','sculta_vfx_roblox','sculta_vfx_audio_presets','sculta_vfx_audio_get','sculta_vfx_audio_measure'].includes(entry.name)||PG_TOOLS.some(t=>t.name===entry.name);
  entry.annotations={readOnlyHint,destructiveHint:!readOnlyHint};
  if(!readOnlyHint){
    entry.inputSchema.properties.previewOnly={type:'boolean',description:'Return an edit summary without changing the scene.'};
    entry.inputSchema.properties.sceneToken={type:'string',minLength:16,maxLength:16,description:'sceneToken from a preview. The edit is refused if the project changed since.'};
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
      if (args.clip && format !== 'fbx') throw new Error('Choosing a clip works with FBX export only.');
      const bytes = asBytes(await context.export(format, args.clip));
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
    case 'sculta_blocky_character':
      return context.blockyCharacter(args);
    case 'sculta_clothing':
      return context.clothing(args);
    case 'sculta_unwrap':
      return context.unwrap(args);
    case 'sculta_surface_detail':
      return context.surfaceDetail(args);
    case 'sculta_monster':
      return context.monster(args);
    default:
      if(SCULTA_TOOLS.some(t=>t.name===name)&&context.command) return context.command(name,args);
      throw new Error(`Unknown Sculta tool: ${String(name)}`);
  }
}
