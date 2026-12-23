// Behaviour graph: the steps of a behaviour may name where to go next and what events pull them away. Compiled, from the seed,
// into the plain list of steps the motion planner reads.
//   step.name, step.next: "walk:3, rest:1" (weights; "end" stops, "back" resumes what an event interrupted; none: the step below)
//   step.on: "hit=flinch, noise=look"      spec.events: "hit@2.5, noise@6"      spec.length: seconds
const list=(text,what)=>{if(text==null||text==='') return [];if(typeof text!=='string'||text.length>400) throw Error(what+' is a short text.');return text.split(',').map(s=>s.trim()).filter(Boolean);};

export function compileBehaviour(spec){
  const steps=spec.segments;
  if(!Array.isArray(steps)||!steps.some(s=>s?.next||s?.on)&&!spec.events&&spec.length===undefined) return steps;
  if(!steps.length||steps.length>32) throw Error('Give 1 to 32 segments.');
  const length=spec.length??10;if(!(length>=.1&&length<=60)) throw Error('Clip length is 0.1 to 60 seconds.');
  const names=new Map(steps.map((s,i)=>[s.name||String(i+1),i]));
  if(names.size<steps.length) throw Error('Give every step its own name.');
  if(names.has('end')||names.has('back')) throw Error('A step cannot be named end or back.');
  const find=name=>{if(!names.has(name)&&name!=='end'&&name!=='back') throw Error(`No step is named “${name}”.`);return name;};
  const graph=steps.map(s=>{
    if(!(s.duration>=.1)) throw Error('Segment duration must be from 0.1 to 60.');
    return {
      next:list(s.next,'“Then”').map(part=>{const [name,weight='1']=part.split(':').map(x=>x.trim());if(!(+weight>0)) throw Error('A weight is a number above 0: '+part);return [find(name),+weight];}),
      on:new Map(list(s.on,'“On”').map(part=>{const [event,name,...more]=part.split('=').map(x=>x.trim());if(!event||!name||more.length) throw Error('Write reactions as event=step: '+part);return [event,find(name)];}))
    };
  });
  const events=list(spec.events,'Events').map(part=>{const [event,at,...more]=part.split('@').map(x=>x.trim());if(!event||!at||more.length||!(+at>=0)) throw Error('Write events as name@seconds: '+part);return {event,at:+at};}).sort((a,b)=>a.at-b.at);
  let seed=(spec.seed??1)*2654435761>>>0;
  const random=()=>{seed=seed+0x6D2B79F5>>>0;let t=Math.imul(seed^seed>>>15,seed|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};
  const out=[],interrupted=[];let i=0,left=steps[0].duration,t=0,e=0;
  while(length-t>1e-9){
    if(out.length>=128) throw Error('The behaviour changes step more than 128 times. Lengthen its steps or shorten the clip.');
    while(e<events.length&&events[e].at<t-1e-9) e++;
    // The first event during this step that it listens for.
    let hit=e;while(hit<events.length&&events[hit].at<t+left-1e-9&&!graph[i].on.has(events[hit].event)) hit++;
    const to=hit<events.length&&events[hit].at<t+left-1e-9?graph[i].on.get(events[hit].event):null;
    const run=Math.min(to===null?left:events[hit].at-t,length-t),{name,next,on,duration,...pose}=steps[i];
    if(run>1e-9){out.push({...pose,name:name||String(i+1),duration:run});t+=run;}
    if(to!==null){e=hit+1;if(interrupted.length<8) interrupted.push([i,left-run]);}
    let go=to;
    if(go===null){
      const choices=graph[i].next;
      if(!choices.length) go=steps[i+1]?steps[i+1].name||String(i+2):'end';
      else{let pick=random()*choices.reduce((n,c)=>n+c[1],0);go=choices.find(c=>(pick-=c[1])<0)?.[0]??choices.at(-1)[0];}
    }
    if(go==='end') break;
    if(go==='back'){const resume=interrupted.pop();if(!resume) break;[i,left]=resume;}
    else{i=names.get(go);left=steps[i].duration;}
  }
  // A sliver cut off by an event is too short to bake; its time goes to its neighbour.
  for(let k=out.length-1;k>=0;k--) if(out[k].duration<.1&&out.length>1) out[k?k-1:1].duration+=out.splice(k,1)[0].duration;
  return out;
}
