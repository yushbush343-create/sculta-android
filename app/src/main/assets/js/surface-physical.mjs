// Surface-wide light transport is separate from the six per-texel outputs.
// GLTFExporter handles the matching KHR_materials extensions in Three r180.
import * as T from '../vendor/three/build/three.module.js';
import {node,registry,validateGraph} from './surface-graph.mjs';
import {finish,layered} from './surface-presets.mjs';

const scalar=['transmission','ior','thickness','anisotropy','sheen','sheenRoughness','clearcoat','clearcoatRoughness'];
const rad=Math.PI/180;
const defaults=Object.fromEntries(Object.entries(registry.surface.params).filter(([,s])=>s.optional).map(([k,s])=>[k,s.value]));
export function finishFor(g){
  const params=validateGraph(g).nodes.find(n=>n.type==='surface').params;
  const values={...defaults};
  for(const key of Object.keys(defaults))if(params[key]!==undefined)values[key]=params[key];
  return values;
}

export function readPhysical(m){
  if(!m.isMeshPhysicalMaterial)return {...defaults};
  return {...defaults,...Object.fromEntries(scalar.map(k=>[k,m[k]])),fiberAngle:m.anisotropyRotation/rad,
    sheenColor:'#'+m.sheenColor.getHexString()};
}

export function physical(existing,values){
  let m=existing;
  if(!m.isMeshPhysicalMaterial){
    if(!values.transmission&&!values.anisotropy&&!values.sheen&&!values.clearcoat&&values.ior===1.5)return m;
    m=new T.MeshPhysicalMaterial();
    T.MeshStandardMaterial.prototype.copy.call(m,existing);
    m.defines={STANDARD:'',PHYSICAL:''};
  }
  for(const key of scalar)m[key]=values[key];
  m.sheenColor.set(values.sheenColor);
  m.anisotropyRotation=rad*values.fiberAngle;
  m.needsUpdate=true;
  return m;
}

// Approximate transparency and a broad fiber lobe on metallic-roughness
// importers. Keep all source maps and the authoring material unchanged.
export function portableMaterial(source){
  const m=new T.MeshStandardMaterial().copy(source);
  if(source.transmission>0){
    m.transparent=true;
    m.opacity*=1-.82*source.transmission;
  }
  if(source.sheen>0)m.roughness=T.MathUtils.lerp(m.roughness,1,.2*source.sheen);
  if(source.anisotropy>0)m.roughness*=1-.18*source.anisotropy;
  return m;
}

function treated(recipe,properties){
  const g=finish(recipe);
  Object.assign(g.nodes.find(n=>n.type==='surface').params,properties);
  return g;
}
function hair(across=false){
  const g=layered('combedLocks','#130b09','#834a31',[.53,.27],.31,.86,7);
  if(across){
    for(const n of g.nodes)n.x+=235;
    g.nodes.find(n=>n.id==='field').links.uv='grain';
    g.nodes.unshift(node('transform','grain',0,75,{degrees:90}));
  }
  // KHR_materials_anisotropy stretches along the roughness axis.
  // Vertical fibers run along V, so their specular band spreads along U.
  Object.assign(g.nodes.find(n=>n.type==='surface').params,
    {anisotropy:.88,fiberAngle:across?90:0,ior:1.55,clearcoat:.04,clearcoatRoughness:.37});
  return g;
}
function skin(deep=false){
  const g=layered('epidermis','#000000','#ffffff',[.72,.34],.395,.84,deep?31:23);
  const i=g.nodes.findIndex(n=>n.id==='color');
  g.nodes[i]=node('skinColor','color',460,0,{melanin:deep ? .79 : .18,flush:deep ? .23 : .42},
    {pigment:'pigment',vessels:'vessels'});
  g.nodes.splice(i,0,node('noise','vessels',225,510,{scale:6,octaves:4,seed:71,persistence:.5}));
  Object.assign(g.nodes.find(n=>n.type==='surface').params,
    {ior:1.4,skinWrap:.72,sheen:.09,sheenColor:'#f7d7c9',sheenRoughness:.76,clearcoat:.08,clearcoatRoughness:.4});
  return g;
}
function viper(){
  const g=layered('keeledScales','#201e21','#b5b274',[.74,.30],.74,.65,17);
  Object.assign(g.nodes.find(n=>n.type==='surface').params,
    {ior:1.51,clearcoat:.26,clearcoatRoughness:.34});
  return g;
}
export const physicalStudio={
  skin:()=>skin(),skinDeep:()=>skin(true),viper,
  glass:()=>treated({type:'polymer',low:'#cde7e6',high:'#f4ffff',rough:[.035,.105],relief:.007,cavity:.99,settings:{wear:.16}},
    {transmission:.94,ior:1.52,thickness:.22}),
  hair:()=>hair(),hairAcross:()=>hair(true),
  silk:()=>treated({type:'textile',low:'#130f25',high:'#6b366a',rough:[.69,.44],relief:.15,cavity:.92,settings:{scale:48,wear:.24}},
    {sheen:.83,sheenColor:'#f3acd9',sheenRoughness:.45,anisotropy:.38,fiberAngle:0}),
  satin:()=>treated({type:'brushed',low:'#12333b',high:'#3d767d',rough:[.49,.23],relief:.05,cavity:.88},
    {anisotropy:.72,fiberAngle:20,sheen:.6,sheenRoughness:.53,sheenColor:'#a3e0ff'}),
  rubber:()=>treated({type:'polymer',low:'#141313',high:'#272628',rough:[.89,.66],relief:.29,cavity:.96},
    {ior:1.43,clearcoat:.05,clearcoatRoughness:.66}),
  bone:()=>treated({type:'fissure',low:'#826547',high:'#e7d7af',rough:[.86,.5],relief:.23,cavity:.82,settings:{wear:.34,scale:9}},
    {ior:1.55,clearcoat:.08,clearcoatRoughness:.38})
};
export const physicalNames={skin:'Skin · warm',skinDeep:'Skin · deep',viper:'Keeled hide',glass:'Tinted glass',hair:'Chestnut fibers · V',hairAcross:'Chestnut fibers · U',silk:'Woven silk',satin:'Teal satin',rubber:'Rubber grip',bone:'Aged bone'};

export async function portableGLB(mesh){
  const {GLTFExporter}=await import('../vendor/three/examples/jsm/exporters/GLTFExporter.js');
  const material=portableMaterial(mesh.material);
  const copy=new T.Mesh(mesh.geometry,material);
  mesh.updateWorldMatrix(true,false);
  copy.matrixAutoUpdate=false;
  copy.matrix.copy(mesh.matrixWorld);
  copy.name=mesh.name;
  try{
    return new Uint8Array(await new GLTFExporter().parseAsync(copy,{binary:true,trs:false}));
  }finally{material.dispose();}
}
