import {graphDraft} from './graph-draft.mjs';
import {compileMachine} from './graph-machine.mjs';

// Lower state controllers to ordinary graph nodes. The last fade keeps the
// controller's ID so downstream links and the selected output remain stable.
// channels maps saved mask keys to this scene's track names.
export function compileDraft(input,channels) {
  const {graphDraft:draft}=graphDraft(input);
  const nodes=[];
  function clipState(id,name){
    const src=draft.nodes.find(v=>v.id===id);
    if(src?.type!=='clip')throw Error('State machine inputs must be clip nodes.');
    return {id:name,clip:src.clip,sync:src.sync};
  }
  function lower(n,inputs,machine,events){
    // Events past the graph length never happen; shortening a graph must not break it.
    const compiled=compileMachine(machine,events.filter(e=>e.time<=draft.duration));
    const refs=new Map(inputs.map((id,i)=>['state'+i,id]));
    for(const fade of compiled.nodes.slice(inputs.length)){
      const id=fade.id===compiled.output?n.id:n.id+'-'+fade.id;
      nodes.push({...fade,a:refs.get(fade.a),b:refs.get(fade.b),id});
      refs.set(fade.id,id);
    }
    // Nothing fired: the controller still has to exist for downstream nodes.
    if(refs.get(compiled.output)!==n.id){
      const only=refs.get(compiled.output);
      nodes.push({id:n.id,type:'blend',a:only,b:only,weight:0});
    }
  }
  for(const n of draft.nodes){
    if(n.lost)throw Error('Clip "'+n.source?.name+'" used by node '+n.id+' is missing.');
    if(n.type==='machine'){
      if(n.stop<=n.start||n.exit>=n.stop)throw Error('Return time must follow both trigger and exit.');
      lower(n,[n.a,n.b],{
        duration:draft.duration,states:[clipState(n.a,'A'),clipState(n.b,'B')],initial:'A',parameters:{active:0},
        transitions:[
          {from:'A',to:'B',exit:n.exit,duration:n.duration,when:{param:'active',op:'>',value:0}},
          {from:'B',to:'A',duration:n.duration,when:{param:'active',op:'==',value:0}}
        ]
      },[{time:n.start,param:'active',value:1},{time:n.stop,param:'active',value:0}]);
    }else if(n.type==='states'){
      const moving=[...n.transitions.map(t=>t.when?.param),...n.events.map(e=>e.param)].find(p=>Object.hasOwn(draft.curves??{},p));
      if(moving)throw Error('Node '+n.id+': '+moving+' changes over time; states use parameter changes instead.');
      lower(n,n.inputs,{duration:draft.duration,states:n.inputs.map(id=>clipState(id,id)),initial:n.initial,
        parameters:draft.parameters,transitions:n.transitions},[...n.events].sort((a,b)=>a.time-b.time));
    }else if(n.type==='space'){
      // x and y are the node's board position, so saved axis values are px and py.
      const {px,py,...space}=n;
      nodes.push({...space,x:px,y:n.ys?py:undefined});
    }else if(n.mask&&channels){
      nodes.push({...n,mask:n.mask.map(key=>{
        const track=channels.get(key);
        if(!track)throw Error('Node '+n.id+': mask channel '+key+' is not in this scene.');
        return track;
      })});
    }else nodes.push(n);
  }
  return {...draft,nodes};
}
