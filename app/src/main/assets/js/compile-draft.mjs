import {graphDraft} from './graph-draft.mjs';
import {compileMachine} from './graph-machine.mjs';

// Lower timed A→B→A controllers to ordinary graph nodes. Keep the last
// node's ID so downstream links and the selected output remain stable.
export function compileDraft(input) {
  const {graphDraft:draft}=graphDraft(input);
  const nodes=[];
  for(const n of draft.nodes){
    if(n.type!=='machine'){nodes.push(n);continue;}
    const states=[n.a,n.b].map((id,i)=>{
      const src=draft.nodes.find(v=>v.id===id);
      if(src?.type!=='clip')throw Error('Connect two clip nodes to the state machine.');
      return {id:i?'B':'A',clip:src.clip,sync:src.sync};
    });
    if(n.stop<=n.start||n.exit>=n.stop)throw Error('Return time must follow both trigger and exit.');
    const machine=compileMachine({
      duration:draft.duration,states,initial:'A',parameters:{active:0},
      transitions:[
        {from:'A',to:'B',exit:n.exit,duration:n.duration,when:{param:'active',op:'>',value:0}},
        {from:'B',to:'A',duration:n.duration,when:{param:'active',op:'==',value:0}}
      ]
    },[{time:n.start,param:'active',value:1},{time:n.stop,param:'active',value:0}]);
    const refs=new Map([['state0',n.a],['state1',n.b]]);
    for(const fade of machine.nodes.slice(2)){
      const id=fade.id===machine.output?n.id:n.id+'-'+fade.id;
      nodes.push({...fade,a:refs.get(fade.a),b:refs.get(fade.b),id});
      refs.set(fade.id,id);
    }
  }
  return {...draft,nodes};
}
