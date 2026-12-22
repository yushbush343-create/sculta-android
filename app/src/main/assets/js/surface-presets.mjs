import {node,graph} from './surface-graph.mjs';

export function driftwood(){
  return graph([
    node('wood','grain',0,0,{scale:17,seed:19}),
    node('range','rings',238,0,{low:0,high:.94},{a:'grain'}),
    node('ramp','tone',238,190,{low:'#543623',high:'#c98d57'},{factor:'rings'}),
    node('surface','out',480,0,{relief:.32},{map:'tone',roughnessMap:'grain',normalMap:'rings'})
  ]);
}

// All factory materials expand to ordinary editable graph nodes. Roughness,
// occlusion and bump have their own ranges instead of reusing albedo bytes.
export function finish({type,low,high,rough,relief,metal=0,cavity=.83,pixel=0,settings={}}){
  const x=pixel?440:0;
  const field=pixel?'bands':'field';
  const nodes=[
    node(type,'field',0,0,settings,pixel?{uv:'grid'}:{}),
    node('ramp','color',x+245,0,{low,high},{factor:field}),
    node('range','finish',x+245,160,{low:rough[0],high:rough[1]},{a:field}),
    node('range','cavities',x+245,320,{low:cavity,high:1},{a:field}),
    node('value','metal',x,340,{value:metal}),
    node('surface','out',x+490,42,{relief},{map:'color',roughnessMap:'finish',metalnessMap:'metal',
      aoMap:'cavities',normalMap:field})
  ];
  if(pixel)nodes.push(node('pixel','grid',0,200,{scale:pixel}),
    node('steps','bands',220,0,{levels:5},{a:'field'}));
  return graph(nodes);
}
function corroded(){
  const g=finish({type:'brushed',low:'#87929b',high:'#dce2e4',rough:[.6,.24],relief:.16});
  const out=g.nodes.find(n=>n.type==='surface');
  g.nodes=g.nodes.filter(n=>n.id!=='metal'&&n.id!=='finish');
  out.links.map='patina';out.links.metalnessMap='bare';out.links.roughnessMap='pitting';
  out.links.normalMap='deposit';out.x=980;
  g.nodes.push(
    node('oxide','oxide',0,360,{wear:.69}),
    node('aggregate','scale',0,540),
    node('ramp','rust',260,540,{low:'#321b14',high:'#c2672e'},{factor:'scale'}),
    node('mix','patina',720,0,{}, {a:'color',b:'rust',factor:'oxide'}),
    node('invert','bare',495,0,{}, {a:'oxide'}),
    node('range','pitting',495,160,{low:.34,high:.92},{a:'oxide'}),
    node('multiply','crust',495,350,{}, {a:'oxide',b:'scale'}),
    node('add','deposit',720,350,{}, {a:'crust',b:'field'}));
  return g;
}
function photo(){
  return graph([
    node('image','photo',0,0),
    node('luminance','luma',240,180,{}, {color:'photo'}),
    node('tint','albedo',240,0,{tint:'#ffffff'},{color:'photo'}),
    node('range','finish',485,180,{low:.85,high:.4},{a:'luma'}),
    node('range','cavities',485,340,{low:.74,high:1},{a:'luma'}),
    node('value','metal',485,0,{value:0}),
    node('surface','out',740,60,{relief:.32},{map:'albedo',normalMap:'luma',metalnessMap:'metal',
      aoMap:'cavities',roughnessMap:'finish'})
  ]);
}
// Pigment, height and microfacet response share a coordinate system while
// remaining independently routable. Keep older presets and projects stable.
export function layered(type,low,high,rough,relief,cavity,seed,metal=[0,0]){
  return graph([
    node(type,'field',0,75,{seed}),
    node('red','pigment',230,0,{}, {color:'field'}),
    node('green','height',230,165,{}, {color:'field'}),
    node('blue','polish',230,330,{}, {color:'field'}),
    node('ramp','color',460,0,{low,high},{factor:'pigment'}),
    node('range','cavities',460,180,{low:cavity,high:1},{a:'height'}),
    node('range','finish',460,360,{low:rough[0],high:rough[1]},{a:'polish'}),
    node('range','metal',460,540,{low:metal[0],high:metal[1]},{a:'polish'}),
    node('surface','out',700,80,{relief},{map:'color',normalMap:'height',aoMap:'cavities',
      roughnessMap:'finish',metalnessMap:'metal'})
  ]);
}
export const finishes={
  table:()=>layered('slicedOak','#180703','#582812',[.11,.47],.043,.89,7),
  tread:()=>layered('raisedPlate','#240e09','#524b26',[.765,.273],.44,.83,43,[.107,.96]),
  cast:()=>layered('shuttered','#241f19','#a0957f',[.37,.65],.19,.66,11),
  honey:()=>layered('calcite','#94764c','#cbb998',[.38,.62],.07,.91,23),
  absBlack:()=>layered('moldedABS','#000103','#1c1e20',[.12,.46],.066,1,13),
  saddle:()=>layered('hideGrain','#2e1307','#6a3c17',[.27,.95],.208,.75,31)
};
export const studio={
  walnut:()=>finish({type:'wood',low:'#35160d',high:'#bd7841',rough:[.64,.36],relief:.13}),
  rosewood:()=>finish({type:'wood',low:'#140608',high:'#62280b',rough:[.43,.065],relief:.037,settings:{seed:81,scale:27,wear:.96}}),
  steel:()=>finish({type:'brushed',low:'#555d67',high:'#d0d5df',rough:[.55,.2],relief:.047,metal:1,cavity:.96}),
  concrete:()=>finish({type:'aggregate',low:'#2c2b29',high:'#bfbcb1',rough:[.96,.72],relief:.32}),
  slate:()=>finish({type:'fissure',low:'#151b23',high:'#637d86',rough:[.72,.28],relief:.33}),
  casing:()=>finish({type:'polymer',low:'#202b30',high:'#34444c',rough:[.25,.49],relief:.11,cavity:.98}),
  leather:()=>finish({type:'grainSkin',low:'#28140f',high:'#955033',rough:[.71,.44],relief:.65}),
  linen:()=>finish({type:'textile',low:'#4f4437',high:'#d2c5a4',rough:[.9,.72],relief:.46}),
  brick:()=>finish({type:'masonry',low:'#382921',high:'#b66040',rough:[.92,.7],relief:.67,cavity:.61}),
  creature:()=>finish({type:'scales',low:'#112025',high:'#7f9156',rough:[.78,.3],relief:.74}),
  corrosion:corroded,
  darkTile:()=>finish({type:'textile',low:'#161d31',high:'#4a8291',rough:[.86,.68],relief:.28,settings:{scale:11},pixel:64}),
  pixelWood:()=>finish({type:'plank',low:'#28151e',high:'#f4ae53',rough:[.86,.6],relief:.17,pixel:32,settings:{scale:4}}),
  paper:()=>finish({type:'paper',low:'#301523',high:'#bac08c',rough:[.86,.57],relief:.12,pixel:128,settings:{wear:.87}}),
  voxel:()=>finish({type:'blocks',low:'#191b3e',high:'#7c91ac',rough:[.91,.64],relief:.32,pixel:32,settings:{scale:4}}),
  photo,...finishes
};
export const titles={
  table:'Oiled oak',tread:'Worn tread plate',cast:'Cast concrete',honey:'Honed limestone',
  absBlack:'Black ABS',saddle:'Saddle leather',
  darkTile:'Pixel weave',rosewood:'Polished rosewood',walnut:'Walnut', steel:'Brushed steel', concrete:'Concrete', slate:'Slate', casing:'Plastic casing',
  leather:'Leather', linen:'Linen', brick:'Brick', creature:'Creature scales', corrosion:'Oxidized steel',
  pixelWood:'Pixel timber', paper:'Retro wallpaper', voxel:'Voxel blocks', photo:'Base image to PBR'
};
export function variation(g,seed){
  if(!Number.isInteger(seed)||seed<0||seed>65535)throw Error('Use an integer seed from 0 to 65535.');
  const copy=structuredClone(g);
  let i=0;
  for(const n of copy.nodes)for(const key of Object.keys(n.params)){
    if(key==='seed'||key.endsWith('_seed'))n.params[key]=(seed+7919*i++)%65536;
  }
  return copy;
}
