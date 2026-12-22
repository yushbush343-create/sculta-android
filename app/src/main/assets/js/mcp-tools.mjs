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
  tool('surface_inspect','Inspect the open UV painting, graph, tile, layers, channel outputs, preset names and typed node controls.'),
  tool('surface_preview','Render a PNG of a candidate graph without changing paint. Use preset or graph JSON and optional changes. Inspect the actual lit image before surface_apply. Committed reads the active composite.',{
    ...surfaceArgs,channel:choice('lit','mesh','committed',...mapSlots),turn:number(-180,180),angle:number(-180,180),size:choice('64','128','256')},[]),
  tool('surface_uv','Open Edit texture on the selected static mesh. Unwrap packs islands. Existing keeps UVs and restores saved stacks at their original size. Close preserves edits.',{
    mode:choice('unwrap','existing','close'),size:choice('256','512','1024')},['mode']),
  tool('surface_apply','Replace the active layers for all connected outputs with a validated graph. Creates missing channels and updates the physical finish as one undo step.',{...surfaceArgs},[]),
  tool('surface_layer','Edit an open paint stack. Zero-based index selects an existing layer. Style sets mask and filter fields. Paint or mask dabs use u,v from top left and a pixel radius.',{
    action:choice('select','add','copy-layer','remove-layer','group','ungroup','raise','lower','clear-mask','style','paint','mask-hide','mask-show'),
    channel:choice(...mapSlots),index:integer(0,5),name:{type:'string',maxLength:32},visible:{type:'boolean'},opacity:number(0,1),
    blend:choice('source-over','multiply','screen','overlay','soft-light'),generator:choice('none','noise','cells','checker','wave'),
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
  tool('rollback','Restore the project from before the last approved edit. Replaces newer changes and resets undo history.')
];
const read=new Set(['status','get_script','inspect','render','export','material_get','capabilities','scene','project','landscape_plan']);
for(const name of ['surface_inspect','surface_preview','surface_roblox'])read.add(name);
for(const entry of SCULTA_TOOLS){
  const readOnlyHint=read.has(entry.name.slice(7));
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
