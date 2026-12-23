import {bakeGraph} from './clip-graph.mjs';

const comparisons=new Map([
  ['>',(a,b)=>a>b],['>=',(a,b)=>a>=b],['<',(a,b)=>a<b],
  ['<=',(a,b)=>a<=b],['==',(a,b)=>a===b],['!=',(a,b)=>a!==b]
]);
const validId=s=>typeof s==='string' && s.length<=1024 && s.trim().length>0;
function check(ok,message) {
  if (!ok) throw new RangeError(message);
}

// All clips share the graph clock. State entry starts the exit timer at
// fade onset. An interruption crossfades from the still-moving composite.
export function compileMachine(machine,events=[]) {
  const {states,initial,transitions,parameters={},name='Machine',duration,fps=30}=machine;
  check(validId(name) && Number.isFinite(duration) && duration>0 && duration<=3600 &&
    Number.isInteger(fps) && fps>0 && fps<=120 && duration*fps<=18000,'Invalid machine timing or name');
  check(Array.isArray(states) && states.length<=64 && Array.isArray(transitions) && transitions.length<=256 &&
    Array.isArray(events) && events.length<=4096,'Machine resource limit exceeded');
  check(parameters && typeof parameters==='object' && !Array.isArray(parameters) &&
    Object.keys(parameters).length<=64,'Invalid parameters');
  const values=new Map(Object.entries(parameters));
  for (const [key,value] of values) check(validId(key) && Number.isFinite(value),'Invalid parameter');

  const ids=new Map(),rules=new Map(),nodes=[];
  for (const {id,clip,sync=false} of states) {
    check(validId(id) && !ids.has(id) && Number.isSafeInteger(clip) && clip>=0 &&
      (sync==='loop' || typeof sync==='boolean'),'Invalid or duplicate state');
    const key='state'+nodes.length;
    ids.set(id,key);
    rules.set(id,[]);
    nodes.push({id:key,type:'clip',clip,sync});
  }
  check(ids.has(initial),'Missing initial state');
  for (const {from,to,exit=0,duration:span,when} of transitions) {
    check(ids.has(from) && ids.has(to) && from!==to,'Invalid state transition');
    check(Number.isFinite(exit) && exit>=0 && Number.isFinite(span) && span>0,'Invalid transition timing');
    if (when!==undefined)
      check(when && values.has(when.param) && comparisons.has(when.op) &&
        Number.isFinite(when.value),'Invalid transition condition');
    rules.get(from).push({to,exit,span,when});
  }

  let previous=-1;
  const changed=new Set();
  for (const {time,param,value} of events) {
    check(Number.isFinite(time) && time>=0 && time>=previous && time<=duration &&
      values.has(param) && Number.isFinite(value),'Invalid parameter event');
    if (time!==previous) changed.clear();
    check(!changed.has(param),'Duplicate parameter event');
    changed.add(param);
    previous=time;
  }

  let state=initial, output=ids.get(initial), entered=0, time=0, index=0;
  while (time<duration) {
    // Apply a batch atomically before choosing the first eligible rule.
    while (index<events.length && events[index].time===time) {
      const {param,value}=events[index++];
      values.set(param,value);
    }
    const visited=new Set();
    let next=events[index]?.time ?? duration;
    while (true) {
      check(!visited.has(state),'Instantaneous transition cycle');
      // Re-entering an older state resets its exit timer. Only repeated
      // entries at this same instant necessarily repeat the decision.
      if (entered===time) visited.add(state);
      let chosen;
      for (const rule of rules.get(state)) {
        const {when,exit}=rule;
        if (when && !comparisons.get(when.op)(values.get(when.param),when.value)) continue;
        const ready=entered+exit;
        if (ready<=time) {
          chosen=rule;
          break;
        }
        next=Math.min(next,ready);
      }
      if (!chosen) break;
      check(nodes.length<64,'Compiled graph node limit exceeded');
      state=chosen.to;
      entered=time;
      const id='fade'+nodes.length;
      nodes.push({id,type:'transition',a:output,b:ids.get(state),start:time,duration:chosen.span});
      output=id;
    }
    time=next;
  }
  return {name,duration,fps,nodes,output};
}

export function bakeMachine(machine,clips,events=[]) {
  return bakeGraph(compileMachine(machine,events),clips);
}
