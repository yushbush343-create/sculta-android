import {node,graph} from './surface-graph.mjs';

// The mask nodes remain ordinary editable graph sources. The mesh fields are
// supplied by the target, so library copies never carry a stale target's bake.
export function weathered(){
  const list=[
    node('brushed','brush',0,0,{seed:37}),
    node('ramp','paint',220,0,{low:'#152529',high:'#467778'},{factor:'brush'}),
    node('exposure','exposure',0,490),
    node('aggregate','pits',0,670,{seed:62}),
    node('ramp','patina',235,670,{low:'#391910',high:'#bf6133'},{factor:'pits'})
  ];
  let prior='paint';
  const layers=[
    ['dirt','#241e1a',.88],['rust',null,.68],['wear','#bfc6c7',.86],
    ['scratch','#d1d8d9',.43],['dust','#bcab86',.58]
  ];
  layers.forEach(([type,color,amount],i)=>{
    const x=460+i*240;
    list.push(node(type,type,x,310,{amount,seed:83+17*i}));
    const links={a:prior,factor:type};
    if(!color)links.b='patina';
    prior=type+'Color';
    list.push(node('mix',prior,x,0,color?{b:color}:{},links));
  });
  list.push(
    node('max','chipped',1230,480,{}, {a:'wear',b:'scratch'}),
    node('invert','clear',1230,700,{}, {a:'dust'}),
    node('multiply','metal',1460,500,{}, {a:'chipped',b:'clear'}),
    node('max','debris',940,480,{}, {a:'rust',b:'dirt'}),
    node('range','finish',1460,750,{low:.44,high:.96},{a:'debris'}),
    node('multiply','blisters',720,700,{}, {a:'rust',b:'pits'}),
    node('subtract','height',1000,700,{}, {a:'blisters',b:'scratch'}),
    node('surface','out',1710,70,{relief:.17},{map:prior,roughnessMap:'finish',
      metalnessMap:'metal',normalMap:'height',aoMap:'exposure'}));
  return graph(list);
}
