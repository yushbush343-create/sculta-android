import * as T from '../vendor/three/build/three.module.js';

function check(ok, message) {
  if (!ok) throw new RangeError(message);
}
const validName = s => typeof s === 'string' && s.length <= 1024 && s.trim().length > 0;
const clamp = n => Math.min(1,Math.max(0,n));

function interval(axis,x) {
  check(Array.isArray(axis) && axis.length >= 2 && axis.length <= 32,'Invalid space axis');
  for (let i=0;i<axis.length;i++)
    check(Number.isFinite(axis[i]) && (!i || (axis[i]>axis[i-1] && Number.isFinite(axis[i]-axis[i-1]))),'Invalid space knots');
  let i=0;
  while (i+2<axis.length && x>axis[i+1]) i++;
  return [i,clamp((x-axis[i])/(axis[i+1]-axis[i]))];
}

function compatible(a,b,mask) {
  if (!mask) check(a.size===b.size,'Clips have different channels. Select a mask.');
  for (const name of mask || a.keys()) {
    const left=a.get(name),right=b.get(name);
    check(left && right && left.type===right.type && left.width===right.width,'Incompatible channel '+name);
  }
}

// Compile each node once. Slots hold just the current pose, plus the first
// sampled pose for additive references. Consumers never write to input slots.
export function bakeGraph(graph,clips) {
  const {nodes,output,duration,fps=30,name='Graph',parameters={},curves={}}=graph;
  check(Array.isArray(nodes) && nodes.length<=64 && Array.isArray(clips),'Invalid graph or node limit exceeded');
  check(validName(name) && Number.isFinite(duration) && duration>0 && duration<=3600 &&
    Number.isInteger(fps) && fps>=1 && fps<=120,'Invalid graph name, duration or FPS');
  const frames=Math.ceil(duration*fps)+1;
  check(frames>=2 && frames<=18001,'Frame limit exceeded');
  check(parameters && typeof parameters==='object' && !Array.isArray(parameters) &&
    Object.keys(parameters).length<=64 && Object.entries(parameters).every(([k,v])=>validName(k)&&Number.isFinite(v)),
    'Invalid graph parameters');
  check(curves && typeof curves==='object' && !Array.isArray(curves) && Object.keys(curves).length<=64,'Invalid curves');
  for (const [key,keys] of Object.entries(curves))
    check(Object.hasOwn(parameters,key) && Array.isArray(keys) && keys.length>0 && keys.length<=64 &&
      keys.every((k,i)=>Number.isFinite(k?.time) && k.time>=0 && Number.isFinite(k.value) && (!i || k.time>keys[i-1].time)),
      'Invalid curve '+key);
  function param(value) {
    check(!Object.hasOwn(curves,value),value+' changes over time and cannot be used here');
    if (typeof value==='string' && Object.hasOwn(parameters,value)) value=parameters[value];
    check(Number.isFinite(value),'Missing or invalid parameter');
    return value;
  }
  // A blend input is fixed, or follows its curve: linear between keys, held outside them.
  function signal(value) {
    if (!Object.hasOwn(curves,value)) {
      const v=param(value);
      return {fixed:v,values:[v],at:()=>v};
    }
    const keys=curves[value];
    return {values:keys.map(k=>k.value),at:t=>{
      const i=keys.findIndex(k=>k.time>t);
      if (i<=0) return keys.at(i).value;
      const a=keys[i-1],b=keys[i];
      return a.value+(b.value-a.value)*(t-a.time)/(b.time-a.time);
    }};
  }

  const definitions=new Map(),compiled=new Map(),active=new Set(),steps=[];
  for (const n of nodes) {
    check(validName(n?.id) && !definitions.has(n.id),'Invalid or duplicate node ID');
    definitions.set(n.id,n);
  }
  let work=0,sourceSize=0;
  function reserve(width) {
    work+=width*frames;
    check(work<=12000000,'Graph sample limit exceeded');
  }

  // Clip timing: original (holds the last pose), stretched to the graph, or repeating.
  const timing=(n,length)=>n.sync==='loop' ? t=>length ? t%length : 0 :
    n.sync ? t=>(t/duration)*length : t=>Math.min(t,length);

  function source(n,time) {
    const clip=clips[n.clip];
    check(Number.isInteger(n.clip) && n.clip>=0 && clip instanceof T.AnimationClip &&
      Number.isFinite(clip.duration) && clip.duration>=0 && clip.tracks.length>0 && clip.tracks.length<=512 &&
      (n.sync===undefined || n.sync==='loop' || typeof n.sync==='boolean'),'Invalid source clip '+n.id);
    const pose=new Map(), at=time ?? timing(n,clip.duration);
    for (const track of clip.tracks) {
      const {name,times,values,ValueTypeName:type}=track;
      const width=track.getValueSize();
      sourceSize+=values.length+times.length;
      check(sourceSize<=8000000,'Source size limit exceeded');
      check(validName(name) && !pose.has(name) && times.length && Number.isInteger(width) && width>0 && width<=256 &&
        ['number','vector','quaternion'].includes(type) && (type!=='quaternion'||width===4) &&
        !track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline,'Unsupported or duplicate track '+name);
      reserve(width);
      for (let i=0;i<times.length;i++) {
        check(Number.isFinite(times[i]) && times[i]>=0 && (!i || times[i]>times[i-1]),'Invalid times '+name);
        if (type==='quaternion')
          check(Math.abs(Math.hypot(...values.subarray(i*4,i*4+4))-1)<0.001,'Invalid rotation '+name);
      }
      check(values.every(Number.isFinite),'Invalid values '+name);
      const slot={type,width}, interpolant=track.createInterpolant();
      steps.push(t=>{
        slot.value=interpolant.evaluate(at(t));
      });
      pose.set(name,slot);
    }
    return pose;
  }

  function mix(a,b,weight,mask,additive=false) {
    compatible(a,b,mask);
    const pose=new Map(a);
    for (const name of mask || a.keys()) {
      const left=a.get(name),right=b.get(name),{type,width}=left;
      reserve(width);
      const value=new Float32Array(width);
      pose.set(name,{type,width,value});
      let reference;
      if (type==='quaternion') {
        const q=new T.Quaternion(),delta=new T.Quaternion(),previous=new T.Quaternion(),last=new T.Quaternion();
        let started=false;
        steps.push(t=>{
          q.fromArray(left.value).normalize();
          delta.fromArray(right.value).normalize();
          if (additive) {
            reference ??= delta.clone().invert();
            delta.premultiply(reference);
          } else delta.premultiply(last.copy(q).invert());
          // Shortest arc on the first frame, then stay on that side so it cannot flip at 180 degrees.
          // shortcut: inputs that wind a full turn apart can still jump; needs per-channel unwinding.
          if (started ? delta.dot(previous)<0 : delta.w<0) delta.set(-delta.x,-delta.y,-delta.z,-delta.w);
          previous.copy(delta);
          const sine=Math.hypot(delta.x,delta.y,delta.z), half=weight(t)*Math.atan2(sine,delta.w);
          const k=sine>1e-9 ? Math.sin(half)/sine : 0;
          q.multiply(delta.set(delta.x*k,delta.y*k,delta.z*k,Math.cos(half))).normalize();
          if (started && q.x*value[0]+q.y*value[1]+q.z*value[2]+q.w*value[3]<0) q.set(-q.x,-q.y,-q.z,-q.w);
          q.toArray(value);
          started=true;
        });
      } else {
        steps.push(t=>{
          if (additive) reference ??= right.value.slice();
          const w=weight(t);
          for (let i=0;i<width;i++)
            value[i]=left.value[i]+w*(right.value[i]-(additive ? reference[i] : left.value[i]));
        });
      }
    }
    return pose;
  }

  function space(n) {
    const flat=n.ys===undefined;
    check(!flat || n.y===undefined,'Missing vertical axis');
    const X=signal(n.x), Y=flat ? null : signal(n.y);
    interval(n.xs,0);
    if (!flat) interval(n.ys,0);
    check(Array.isArray(n.rows) && n.rows.length===(flat?1:n.ys.length),'Invalid space rows');
    let first;
    for (const row of n.rows) {
      check(Array.isArray(row) && row.length===n.xs.length,'Invalid space row width');
      for (const id of row) {
        const pose=visit(id);
        first ??= pose;
        compatible(first,pose);
      }
    }
    const at=n.phase ? phased(n,X,Y) : visit;
    // Fixed inputs mix only their cell. Moving inputs chain every knot: earlier
    // weights reach one and later ones stay zero, which is the same piecewise result.
    function line(axis,input,pose) {
      if (input.fixed!==undefined) {
        const [i,u]=interval(axis,input.fixed);
        return mix(pose(i),pose(i+1),()=>u);
      }
      let result=pose(0);
      for (let i=1;i<axis.length;i++)
        result=mix(result,pose(i),t=>clamp((input.at(t)-axis[i-1])/(axis[i]-axis[i-1])));
      return result;
    }
    const across=y=>line(n.xs,X,x=>at(n.rows[y][x]));
    return flat ? across(0) : line(n.ys,Y,across);
  }

  // Phase sync: the clips loop on one shared cycle whose length is their weighted mean.
  function phased(n,X,Y) {
    const lengths=n.rows.map(row=>row.map(id=>{
      const def=definitions.get(id);
      check(def.type==='clip' && clips[def.clip].duration>0,'Phase sync needs clip inputs with a length');
      return clips[def.clip].duration;
    }));
    const blend=(axis,value,pick)=>{
      const [i,u]=interval(axis,value);
      return (1-u)*pick(i)+u*pick(i+1);
    };
    const across=(row,t)=>blend(n.xs,X.at(t),x=>lengths[row][x]);
    const cycle=t=>Y ? blend(n.ys,Y.at(t),row=>across(row,t)) : across(0,t);
    // A changing cycle is integrated over time, so the phase never jumps.
    let phase=0, then=0;
    steps.push(t=>{
      if (X.fixed!==undefined && (!Y || Y.fixed!==undefined)) phase=t/cycle(t);
      else phase+=(t-then)/cycle((t+then)/2);
      then=t;
    });
    const own=new Map();
    return id=>{
      const def=definitions.get(id);
      if (!own.has(id)) own.set(id,source(def,()=>(phase%1)*clips[def.clip].duration));
      return own.get(id);
    };
  }

  function visit(id) {
    if (compiled.has(id)) return compiled.get(id);
    const n=definitions.get(id);
    check(n,'Missing graph node '+id);
    check(!active.has(id),'Graph cycle at '+id);
    active.add(id);
    let pose;
    try {
      if (n.type==='clip') pose=source(n);
      else if (n.type==='space') pose=space(n);
      else {
        check(['transition','blend','additive'].includes(n.type),'Unknown graph node '+id);
        if (n.mask!==undefined)
          check(Array.isArray(n.mask) && n.mask.length>0 && n.mask.length<=512 &&
            n.mask.every(validName) && new Set(n.mask).size===n.mask.length,'Invalid mask');
        let weight;
        if (n.type==='transition') {
          const start=param(n.start),span=param(n.duration);
          check(start>=0 && start<=duration && span>0,'Invalid transition time');
          weight=t=>clamp((t-start)/span);
        } else {
          const w=signal(n.weight);
          check(w.values.every(v=>v>=0 && v<=1),'Weight must be between zero and one');
          weight=w.at;
        }
        pose=mix(visit(n.a),visit(n.b),weight,n.mask,n.type==='additive');
      }
    } catch (error) {
      if (!error.node) Object.assign(error,{node:id,message:'Node '+id+': '+error.message});
      throw error;
    }
    active.delete(id);
    compiled.set(id,pose);
    return pose;
  }

  const result=visit(output);
  for (const id of definitions.keys()) visit(id);
  const times=new Float32Array(frames);
  const channels=Array.from(result,([name,slot])=>({name,slot,values:new Float32Array(frames*slot.width)}));
  for (let i=0;i<frames;i++) {
    const t=duration*i/(frames-1);
    times[i]=t;
    check(!i || times[i]>times[i-1],'Time precision exceeded');
    for (const evaluate of steps) evaluate(t);
    for (const {slot,values} of channels) values.set(slot.value,i*slot.width);
  }
  const constructors={number:T.NumberKeyframeTrack,vector:T.VectorKeyframeTrack,quaternion:T.QuaternionKeyframeTrack};
  return new T.AnimationClip(name,duration,channels.map(({name,slot,values})=>{
    check(values.every(Number.isFinite),'Non-finite output '+name);
    return new constructors[slot.type](name,times.slice(),values);
  }));
}
