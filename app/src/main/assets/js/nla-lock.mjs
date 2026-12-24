// G6.10: foot locking on the baked timeline. While the leader of a sync group has a foot planted, that leg is solved
// onto the leader's footprint, carried along at one ground speed that all the feet share.
import {nlaDuration,resolveClip,sourceAt,stripLength,validateNla} from './nla-core.mjs';

const RATE=60,FADE=.1;
// The hips drop to keep a planted leg BENT of its full length, so the knee does not snap straight; IK stops at STRETCH.
const BENT=.97,STRETCH=.999;
const nameOf=o=>o.userData.scultaBoneId||o.name;
const frac=v=>((v%1)+1)%1;

// Returns the clip with the legs (and, where a leg cannot reach, the hips) re-keyed. Other channels are untouched.
export function lockPlants(THREE,root,input,clips,clip){
  const doc=validateNla(input),strips=doc.tracks.flatMap(t=>t.strips);
  const solo=doc.tracks.some(t=>t.solo);
  const heard=new Set(doc.tracks.filter(t=>!t.mute&&t.weight&&(!solo||t.solo)).flatMap(t=>t.strips.filter(s=>!s.mute&&s.weight)));
  const bones=new Map();
  root.traverse(o=>{if(!bones.has(nameOf(o))) bones.set(nameOf(o),o);});
  const groups=[...new Set(strips.map(s=>s.sync).filter(Boolean))].map(sync=>{
    const [lead,...rest]=strips.filter(s=>s.sync===sync);
    return {lead,followers:rest.filter(s=>s.limbs.length&&heard.has(s))};
  // A silent leader only lends its timing, so there are no footprints of its to stand on.
  }).filter(g=>g.followers.length&&g.lead.limbs.length&&heard.has(g.lead));
  const legs=groups.flatMap(g=>g.lead.limbs.filter(l=>g.followers.some(s=>s.limbs.some(m=>m.nodes[0]===l.nodes[0])))
    .map(limb=>({...g,limb,end:bones.get(limb.nodes[0])}))).filter(l=>l.end?.parent?.parent);
  if(!legs.length) return clip;

  const bind=track=>{
    const {nodeName,propertyName}=THREE.PropertyBinding.parseTrackName(track.name);
    const node=THREE.PropertyBinding.findNode(root,nodeName),value=node?.[propertyName];
    return value?.fromArray?{node,property:propertyName,value,track,at:track.createInterpolant()}:null;
  };
  const base=clip.tracks.map(bind).filter(Boolean);
  const was=new Map();
  root.traverse(o=>was.set(o,[o.position.clone(),o.quaternion.clone(),o.scale.clone()]));
  const pose=(list,time)=>{for(const b of list) b.value.fromArray(b.at.evaluate(time));};
  const leadTracks=new Map(groups.map(g=>[g.lead,resolveClip(g.lead.clip,clips).tracks.map(bind).filter(Boolean)]));

  const duration=nlaDuration(doc),count=Math.ceil(duration*Math.max(RATE,doc.fps)),times=[...Array(count+1)].map((_,i)=>duration*i/count);
  const dt=duration/count,spot=()=>new THREE.Vector3(),turn=()=>new THREE.Quaternion();
  try{
    // Where the blend puts each foot, where the leader puts it, and whether the leader has it down.
    for(const leg of legs) Object.assign(leg,{at:[],ref:[],facing:[],toes:[],down:[],
      below:[...leg.limb.nodes].map(n=>bones.get(n)).filter(o=>{for(let p=o?.parent;p;p=p.parent) if(p===leg.end) return true;return false;})});
    for(const time of times){
      pose(base,time);root.updateMatrixWorld(true);
      for(const leg of legs) leg.at.push(leg.end.getWorldPosition(spot()));
      for(const g of groups){
        const sample=sourceAt(doc,g.lead,time);
        pose(base,time);
        if(sample) pose(leadTracks.get(g.lead),sample.time);
        root.updateMatrixWorld(true);
        for(const leg of legs.filter(l=>l.lead===g.lead)){
          leg.ref.push(leg.end.getWorldPosition(spot()));
          leg.facing.push(leg.end.getWorldQuaternion(turn()));
          leg.toes.push(leg.below.map(o=>o.quaternion.clone()));
          const {land,lift}=leg.limb,span=g.lead.out-g.lead.in;
          const followed=g.followers.some(s=>time>=s.start&&time<=s.start+stripLength(doc,s));
          leg.down.push(!!sample&&followed&&frac((sample.time-land)/span)<=frac((lift-land)/span));
        }
      }
    }

    // The ground speed the blend adds to the leader's, averaged over every planted foot of a group and one leader
    // cycle, so it is constant for a steady blend and changes smoothly through a crossfade.
    for(const g of groups){
      const own=legs.filter(l=>l.lead===g.lead),sum=times.map(()=>[0,0,0]);
      for(const leg of own) for(let i=1;i<=count;i++) if(leg.down[i]&&leg.down[i-1]){
        sum[i][0]+=(leg.at[i].x-leg.ref[i].x-leg.at[i-1].x+leg.ref[i-1].x)/dt;
        sum[i][1]+=(leg.at[i].z-leg.ref[i].z-leg.at[i-1].z+leg.ref[i-1].z)/dt;
        sum[i][2]++;
      }
      const cycle=(g.lead.out-g.lead.in)/g.lead.speed,width=Math.min(count,Math.max(1,Math.round(cycle/dt)));
      const travel=[[0,0]];
      for(let i=1;i<=count;i++){
        const from=Math.min(count-width,Math.max(0,i-(width>>1)));
        let x=0,z=0,n=0;
        for(let k=from+1;k<=from+width;k++){x+=sum[k][0];z+=sum[k][1];n+=sum[k][2];}
        travel.push([travel[i-1][0]+(n?x/n*dt:0),travel[i-1][1]+(n?z/n*dt:0)]);
      }
      for(const leg of own) Object.assign(leg,{travel,fade:Math.max(1,Math.round(FADE*cycle/dt))});
    }

    // Each stance keeps its average place. Either side of it, the correction fades out.
    for(const leg of legs){
      const {travel,fade}=leg,spans=[];
      leg.down.forEach((d,i)=>{if(d) leg.down[i-1]?spans.at(-1)[1]=i:spans.push([i,i]);});
      const off=leg.at.map(()=>spot()),weight=times.map(()=>0),total=times.map(()=>0),facing=leg.facing,toes=leg.toes,from=[];
      for(const [a,b] of spans){
        let x=0,z=0;
        for(let i=a;i<=b;i++){x+=leg.at[i].x-leg.ref[i].x-travel[i][0];z+=leg.at[i].z-leg.ref[i].z-travel[i][1];}
        x/=b-a+1;z/=b-a+1;
        const correction=i=>spot().set(leg.ref[i].x+x+travel[i][0]-leg.at[i].x,leg.ref[i].y-leg.at[i].y,leg.ref[i].z+z+travel[i][1]-leg.at[i].z);
        for(let i=Math.max(0,a-fade);i<=Math.min(count,b+fade);i++){
          const near=Math.min(b,Math.max(a,i)),u=1-Math.abs(i-near)/(fade+1),w=u*u*(3-2*u);
          if(weight[i]===1) continue;
          const share=w===1?1:w/(1-w);
          if(w>weight[i]){weight[i]=w;from[i]=near;}
          if(w===1){off[i].copy(correction(near));continue;}
          total[i]+=share;off[i].lerp(correction(near),share/total[i]);
        }
      }
      leg.weight=weight;
      leg.target=leg.at.map((p,i)=>p.clone().addScaledVector(off[i],weight[i]));
      leg.face=weight.map((w,i)=>w?facing[from[i]]:null);
      leg.curl=weight.map((w,i)=>w?toes[from[i]]:null);
    }

    // Lower the hips where a planted foot is out of reach, widened and smoothed so they never pop.
    const moved=new Set(base.filter(b=>b.property==='position').map(b=>b.node));
    for(const leg of legs) for(let o=leg.end.parent;o;o=o.parent) if(moved.has(o)) leg.hips=o;
    const drops=new Map();
    for(const hips of new Set(legs.map(l=>l.hips).filter(Boolean))){
      const own=legs.filter(l=>l.hips===hips),{fade}=own[0];
      const need=times.map((time,i)=>{
        pose(base,time);root.updateMatrixWorld(true);
        return Math.max(0,...own.filter(l=>l.weight[i]).map(l=>{
          const [a,b,c]=[l.end.parent.parent,l.end.parent,l.end].map(o=>o.getWorldPosition(spot()));
          const reach=(a.distanceTo(b)+b.distanceTo(c))*BENT,t=l.target[i];
          if(a.distanceTo(t)<=reach) return 0;
          return l.weight[i]*(a.y-t.y-Math.sqrt(Math.max(0,reach**2-(a.x-t.x)**2-(a.z-t.z)**2)));
        }));
      });
      const around=(list,i)=>list.slice(Math.max(0,i-fade),i+fade+1);
      const wide=need.map((_,i)=>Math.max(...around(need,i)));
      const drop=wide.map((_,i)=>around(wide,i).reduce((sum,v)=>sum+v,0)/around(wide,i).length);
      if(drop.some(v=>v>0)) drops.set(hips,drop);
    }

    const solved=new Set(legs.flatMap(l=>[l.end.parent.parent,l.end.parent,l.end,...l.below]));
    const keys=new Map([...solved].map(o=>[o,{property:'quaternion',values:[]}]));
    for(const hips of drops.keys()) keys.set(hips,{property:'position',values:[]});
    // World rotation `by` applied to a bone, written back as its local rotation.
    const rotate=(bone,by)=>{
      const parent=bone.parent.getWorldQuaternion(turn());
      bone.quaternion.premultiply(parent.clone().invert().multiply(by).multiply(parent));
      bone.updateMatrixWorld(true);
    };
    const aim=(bone,child,to)=>{
      const at=bone.getWorldPosition(spot());
      rotate(bone,turn().setFromUnitVectors(child.getWorldPosition(spot()).sub(at).normalize(),to.clone().sub(at).normalize()));
    };
    times.forEach((time,i)=>{
      pose(base,time);root.updateMatrixWorld(true);
      for(const [hips,drop] of drops) if(drop[i]){
        const at=hips.getWorldPosition(spot());at.y-=drop[i];
        hips.position.copy(hips.parent.worldToLocal(at));hips.updateMatrixWorld(true);
      }
      for(const leg of legs){
        const w=leg.weight[i];
        if(!w&&!drops.get(leg.hips)?.[i]) continue;
        const end=leg.end,lower=end.parent,upper=lower.parent;
        const [a,b,c]=[upper,lower,end].map(o=>o.getWorldPosition(spot()));
        const facing=end.getWorldQuaternion(turn());
        const l1=a.distanceTo(b),l2=b.distanceTo(c),target=leg.target[i];
        const along=target.clone().sub(a),far=Math.min((l1+l2)*STRETCH,Math.max(Math.abs(l1-l2)+1e-6,along.length()));
        along.normalize();
        // The knee keeps the hinge it was bent about, even when the target swings the whole leg past it.
        const side=along.clone().cross(b.clone().sub(a).cross(c.clone().sub(a))).normalize();
        const cos=Math.min(1,Math.max(-1,(l1*l1+far*far-l2*l2)/(2*l1*far)));
        aim(upper,lower,a.clone().addScaledVector(along,l1*cos).addScaledVector(side,l1*Math.sqrt(1-cos*cos)));
        aim(lower,end,a.clone().addScaledVector(along,far));
        if(w) facing.slerp(leg.face[i],w);
        end.quaternion.copy(end.parent.getWorldQuaternion(turn()).invert().multiply(facing));
        if(w) leg.below.forEach((o,k)=>o.quaternion.slerp(leg.curl[i][k],w));
        end.updateMatrixWorld(true);
      }
      for(const [o,key] of keys){
        const v=o[key.property].toArray(),n=key.values.length-4;
        if(v.length===4&&n>=0&&v.reduce((dot,x,k)=>dot+x*key.values[n+k],0)<0) v.forEach((x,k)=>v[k]=-x);
        key.values.push(...v);
      }
    });

    const made=new Map();
    for(const [o,{property,values}] of keys){
      const old=base.find(b=>b.node===o&&b.property===property)?.track;
      const Type=property==='quaternion'?THREE.QuaternionKeyframeTrack:THREE.VectorKeyframeTrack;
      made.set(old??o,new Type(old?.name??o.uuid+'.'+property,times,values));
    }
    const tracks=clip.tracks.map(t=>made.get(t)??t);
    for(const [key,track] of made) if(!clip.tracks.includes(key)) tracks.push(track);
    return new THREE.AnimationClip(clip.name,clip.duration,tracks);
  }finally{
    for(const [o,[p,q,s]] of was){o.position.copy(p);o.quaternion.copy(q);o.scale.copy(s);}
    root.updateMatrixWorld(true);
  }
}
