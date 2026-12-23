// Chains of bones for what hangs loose on a person: long hair and skirts. springs.mjs moves them.
const clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v));

// Chains down through a cloud of points that hangs around an upright axis. Every sector with something long enough gets one.
export function layChains(points,{name,parent,center:[cx,cz],top,sectors=12,reach=.08,link=.085,most=4,ring=false}){
  const found=[];
  for(let k=0;k<sectors;k++){
    const turn=2*Math.PI*k/sectors,near=[];
    for(let i=0;i<points.length;i+=3){
      if(points[i+1]>top+link) continue;
      const a=Math.atan2(points[i]-cx,points[i+2]-cz)-turn;
      if(Math.abs(Math.atan2(Math.sin(a),Math.cos(a)))<1.15*Math.PI/sectors) near.push([points[i],points[i+1],points[i+2]]);
    }
    if(near.length<5) continue;
    near.sort((a,b)=>a[1]-b[1]);
    const low=near[Math.max(2,Math.floor(near.length*.012))][1],long=top-low;if(long<reach) continue;
    found.push({k,near,long});
  }
  // Chains of a skirt hold each other joint by joint, so all of them have as many links.
  const links=long=>clamp(Math.round(long/link),2,most),all=ring&&links(found.reduce((s,f)=>s+f.long,0)/found.length);
  const out=found.map(({k,near,long})=>{
    const n=all||links(long),joints=[];
    for(let j=0;j<=n;j++){
      const y=top-long*j/n,sum=[0,0,0];let w=0;
      for(const p of near){const e=(p[1]-y)/(.45*long/n),g=Math.exp(-e*e);w+=g;for(let c=0;c<3;c++) sum[c]+=g*p[c];}
      joints.push([sum[0]/w,y,sum[2]/w]);
    }
    return {name:`${name}_${k+1}`,parent,joints};
  });
  // A closed ring of chains, as in a skirt, moves together.
  if(ring&&out.length===sectors) out.forEach((c,i)=>{c.next=(i+1)%sectors;});
  return out;
}

// Hands points over to the chains, from nothing at their roots to everything one link down. first: bone number of the first link.
// Points further than `near` from every chain fade back to the bones they had.
export function hangOn(positions,influences,chains,first,near0){
  const starts=[];let at=first;for(const c of chains){starts.push(at);at+=c.joints.length-1;}
  return influences.map((row,i)=>{
    const p=[positions[3*i],positions[3*i+1],positions[3*i+2]],near=chains.map((c,q)=>{
      let best={d:Infinity};
      for(let j=0;j+1<c.joints.length;j++){
        const a=c.joints[j],b=c.joints[j+1],v=b.map((x,k)=>x-a[k]),l=v.reduce((s,x)=>s+x*x,0),raw=v.reduce((s,x,k)=>s+x*(p[k]-a[k]),0)/l,t=j?clamp(raw):Math.min(1,raw),d=Math.hypot(...a.map((x,k)=>x+v[k]*Math.max(0,t)-p[k]));
        if(d<best.d) best={d,s:j+t,q};
      }
      return best;
    }).sort((a,b)=>a.d-b.d),use=near[1]&&near[1].d<2.2*near[0].d+.01?near.slice(0,2):near.slice(0,1),sum=new Map(),share=use.map(u=>1/(u.d*u.d+1e-5)),all=share.reduce((a,b)=>a+b,0);
    const add=(b,w)=>{if(w>0) sum.set(b,(sum.get(b)??0)+w);},far=clamp(2-use[0].d/near0);
    row.boneIndices.forEach((b,q)=>add(b,(1-far)*row.weights[q]));
    use.forEach((u,n)=>{
      const t=u.s-.5,j=Math.floor(t),f=t-j,w=far*share[n]/all,last=chains[u.q].joints.length-2,give=(k,v)=>{if(k<0) row.boneIndices.forEach((b,q)=>add(b,v*row.weights[q]));else add(starts[u.q]+Math.min(last,k),v);};
      if(j<-1) give(-1,w);else{give(j,w*(1-f));give(j+1,w*f);}
    });
    const top=[...sum].sort((a,b)=>b[1]-a[1]).slice(0,4),total=top.reduce((s,[,w])=>s+w,0);while(top.length<4) top.push([0,0]);
    return {boneIndices:top.map(([b])=>b),weights:top.map(([,w])=>w/total)};
  });
}

const SKIRTS=new Set(['skirt','shift-dress','halter-dress']);
// Lays chains in the hair and the skirt and hands their points over. first: number of the first free bone.
// guides: points of grown hair, which are the same at every detail level.
export function looseParts({hair,guides,worn,head,joints,swing,first}){
  const all=[],{center,headH}=head;
  const add=(part,points,opts,much)=>{
    const chains=layChains(points,opts).map(c=>({...c,swing:clamp(swing*much,.02,1),gravity:1,...(c.next===undefined?{}:{next:c.next+all.length})}));if(!chains.length) return;
    part.influences=hangOn(part.positions,part.influences,chains,first+all.reduce((n,c)=>n+c.joints.length-1,0),opts.near);all.push(...chains);
  };
  if(hair?.influences) add(hair,guides??hair.positions,{name:'Hair',parent:'head',center:[center[0],center[2]],top:center[1]-.1*headH,sectors:10,reach:.5*headH,link:.4*headH,near:.3*headH},1);
  const hip=joints['hip.L'];
  for(const part of worn) if(SKIRTS.has(part.id)) add(part,part.positions,{name:'Skirt',parent:'hips',center:[0,hip[2]],top:hip[1]-.01*headH,sectors:12,reach:.5*headH,link:.62*headH,near:.6*headH,ring:true},.75);
  return all;
}
