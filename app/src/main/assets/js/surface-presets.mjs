import {node,graph} from './surface-graph.mjs';

export function driftwood(){
  return graph([
    node('noise','grain',0,0,{scale:4,seed:19}),
    node('wave','rings',238,0,{scale:16},{warp:'grain'}),
    node('ramp','tone',238,190,{low:'#543623',high:'#c98d57'},{factor:'rings'}),
    node('surface','out',480,0,{relief:.32},{map:'tone',roughnessMap:'grain',normalMap:'rings'})
  ]);
}
