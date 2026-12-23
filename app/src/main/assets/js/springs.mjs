// Loose parts. Long hair, skirts, tails and wing tips hang on chains of bones that lag behind the body, sink towards the ground
// and rest on skin and clothes. The motion is worked out for a whole clip and stored as ordinary bone keys, which every engine
// can play. The step is the Verlet chain known from VRM spring bones, with two changes: the modelled shape is the balance under
// gravity, so a body at rest stays exactly as made, and contact uses the moving skin itself.
import {Matrix4,PropertyBinding,Quaternion,QuaternionKeyframeTrack,Vector3} from '../vendor/three/build/three.module.js';
import {overlay,thin} from './contact.mjs';

const RATE=30,SUB=4,BEND=1.15,HOOP=1.15,SPOTS=[.4,.7,1],mix=(a,b,t)=>a+(b-a)*t,clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v));
const keyOf=bone=>bone.userData.scultaBoneId??bone.name;

// ---- binding ----------------------------------------------------------------------------------------------------

const spot=v=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<10);
// chains: [{ids, parent, rest: offsets from the bone above, tip, swing 0 to 1, gravity 0 to 1, next: number of the chain beside it in a skirt}]
export function validSprings(data,bones){
  const names=new Set(bones.map(keyOf)),ids=data?.chains?.flatMap?.(c=>c?.ids??[])??[];
  return Array.isArray(data?.chains)&&data.chains.length>0&&data.chains.length<=48&&ids.length<=160&&new Set(ids).size===ids.length&&data.chains.every(c=>Array.isArray(c.ids)&&c.ids.length&&c.ids.every(id=>names.has(id))&&names.has(c.parent)&&
    Array.isArray(c.rest)&&c.rest.length===c.ids.length&&c.rest.every(spot)&&spot(c.tip)&&(c.next===undefined||Number.isInteger(c.next)&&c.next>=0&&c.next<data.chains.length)&&c.swing>0&&c.swing<=1&&c.gravity>=0&&c.gravity<=1);
}
export function bindSprings(mesh,data=mesh.userData.scultaSprings){
  if(!data) return null;
  const bones=new Map(mesh.skeleton.bones.map(b=>[keyOf(b),b]));
  return {mesh,chains:data.chains.map(c=>({...c,bones:c.ids.map(id=>bones.get(id)),tip:new Vector3(...c.tip)}))};
}

// Skin and outer clothes as a moving surface. at() takes the pose the bones have now. Skin that hangs on `own` bones is left out:
// a tail does not bump into itself. near: balls [x,y,z,radius] at rest outside of which nothing can be touched.
export function surfaceOf(meshes,cell=.02,own=null,near=null){
  const list=meshes.filter((m,i)=>m?.isSkinnedMesh&&meshes.indexOf(m)===i),{rows,from}=thin(list.map(m=>{const {position,normal,skinIndex:s,skinWeight:w}=m.geometry.attributes;return {points:position.array,normals:normal.array,skip:own&&(i=>{for(let k=0;k<4;k++) if(w.getComponent(i,k)>.15&&own.has(m.skeleton.bones[s.getComponent(i,k)])) return true;return false;})};}),cell),m=new Matrix4(),table=new Map();
  if(near){let k=0;for(let i=0;i<from.length/2;i++) if(near.some(([x,y,z,r])=>(rows[6*i]-x)**2+(rows[6*i+1]-y)**2+(rows[6*i+2]-z)**2<r*r)){for(let q=0;q<6;q++) rows[6*k+q]=rows[6*i+q];from[2*k]=from[2*i];from[2*k+1]=from[2*i+1];k++;}rows.length=6*k;from.length=2*k;}
  const n=from.length/2;
  return {points:n,rows,at(){
    table.clear();const now=new Array(6*n),out=[0,0,0,0,0,0];
    for(let i=0;i<n;i++){
      const mesh=list[from[2*i]],v=from[2*i+1],{skinIndex:j,skinWeight:w}=mesh.geometry.attributes,{bones,boneInverses}=mesh.skeleton,[x,y,z,a,b,c]=[rows[6*i],rows[6*i+1],rows[6*i+2],rows[6*i+3],rows[6*i+4],rows[6*i+5]];out.fill(0);
      for(let k=0;k<4;k++){
        const s=w.getComponent(v,k);if(!s) continue;
        const b0=j.getComponent(v,k),bone=bones[b0];let e=table.get(bone);if(!e) table.set(bone,e=m.multiplyMatrices(bone.matrixWorld,boneInverses[b0]).elements.slice());
        out[0]+=s*(e[0]*x+e[4]*y+e[8]*z+e[12]);out[1]+=s*(e[1]*x+e[5]*y+e[9]*z+e[13]);out[2]+=s*(e[2]*x+e[6]*y+e[10]*z+e[14]);
        out[3]+=s*(e[0]*a+e[4]*b+e[8]*c);out[4]+=s*(e[1]*a+e[5]*b+e[9]*c);out[5]+=s*(e[2]*a+e[6]*b+e[10]*c);
      }
      const l=Math.hypot(out[3],out[4],out[5])||1;for(let q=0;q<6;q++) now[6*i+q]=q<3?out[q]:out[q]/l;
    }
    const {gap,up}=overlay(now,.05);return Object.assign(gap,{up,now});
  }};
}

// ---- motion -----------------------------------------------------------------------------------------------------

// What stays the same for every clip of a mesh: its surface at rest, and how close each link may come to it.
export function prepareSprings(mesh,data){
  const bound=bindSprings(mesh,data),root=mesh.parent??mesh,own=new Set(bound.chains.flatMap(c=>c.bones)),worn=[],hung=[],v=new Vector3();
  root.traverse(m=>{if(!m.isSkinnedMesh) return;if(hangs(m,own)) hung.push(m);else if(m!==mesh&&m.userData.scultaWear&&m.userData.scultaWear.kind!=='hair') worn.push(m);});
  const base=new Map(mesh.skeleton.bones.map((b,i)=>[b,mesh.skeleton.boneInverses[i].clone().invert()]));
  const restPlace=bound.chains.map(({bones,tip})=>[...bones.map(b=>v.setFromMatrixPosition(base.get(b)).toArray()),v.copy(tip).applyMatrix4(base.get(bones.at(-1))).toArray()]);
  // What a chain can reach while the body moves under it.
  const reach=restPlace.map(p=>[...p[0],.25+1.4*p.slice(1).reduce((s,v,i)=>s+Math.hypot(...v.map((x,c)=>x-p[i][c])),0)]),surface=surfaceOf([mesh,...worn],.02,own,reach),gapAtRest=overlay(surface.rows,.05).gap;
  // How thick the hair or cloth around each link is, and how much room it had to the skin. A link may come that much closer.
  const links=new Map();bound.chains.forEach(({bones},i)=>bones.forEach((b,j)=>links.set(b,{a:restPlace[i][j],b:restPlace[i][j+1],far:[],room:[]})));
  for(const m of hung){
    const {position:p,skinIndex:s,skinWeight:w}=m.geometry.attributes,step=Math.ceil(p.count/6000);
    for(let i=0;i<p.count;i+=step) for(let k=0;k<4;k++){
      const l=w.getComponent(i,k)>.4&&links.get(m.skeleton.bones[s.getComponent(i,k)]);if(!l) continue;
      const x=[p.getX(i),p.getY(i),p.getZ(i)],d=l.b.map((v,c)=>v-l.a[c]),t=clamp(d.reduce((n,v,c)=>n+v*(x[c]-l.a[c]),0)/(d.reduce((n,v)=>n+v*v,0)||1));
      l.far.push(Math.hypot(...x.map((v,c)=>v-l.a[c]-d[c]*t)));l.room.push(gapAtRest(...x));
    }
  }
  const low=(list,q)=>list.length?list.sort((a,b)=>a-b)[Math.floor(q*(list.length-1))]:0,turnOf=b=>{const m=base.get(b);return m?new Quaternion().setFromRotationMatrix(m):new Quaternion();};
  // Cloth does not follow its chains exactly: between two of them it is blended and falls inside the chord. A skirt's chains
  // therefore stand further off than modelled once the legs move, though never further than they were at rest.
  const clear=(g,thick,spare,ring)=>{const held=Math.min(thick,g-spare);return ring?Math.min(g-5e-4,held+.02):held;};
  // The cloth between two chains must stay off the skin as well: the middle between their links is held like a link of its own.
  const beside=bound.chains.map(()=>[]),between=(i,k)=>Array.from({length:Math.min(restPlace[i].length,restPlace[k].length)-1},(_,j)=>{
    const links_=[i,k].map(c=>links.get(bound.chains[c].bones[j])),thick=(low(links_[0].far,.8)+low(links_[1].far,.8))/2,spare=Math.max(0,Math.min(.1,low(links_[0].room,.1),low(links_[1].room,.1)));
    return SPOTS.map(t=>clear(gapAtRest(...[0,1,2].map(c=>(mix(restPlace[i][j][c],restPlace[i][j+1][c],t)+mix(restPlace[k][j][c],restPlace[k][j+1][c],t))/2)),thick,spare,true));
  });
  bound.chains.forEach((c,i)=>{if(c.next===undefined||c.next===i) return;const keep=between(i,c.next);beside[i].push([c.next,keep]);beside[c.next].push([i,keep]);});
  // A skirt whose chains all have as many links holds round: how far joint j of a chain and of the one beside it may part.
  const even=bound.chains.every((c,i)=>c.next===undefined||bound.chains[c.next].bones.length===c.bones.length),hoops=[];
  if(even) bound.chains.forEach(({next,bones},i)=>{if(next!==undefined&&next!==i) bones.forEach((_,j)=>hoops.push([i,next,3*j+3,HOOP*Math.hypot(...[0,1,2].map(c=>restPlace[i][j+1][c]-restPlace[next][j+1][c]))]));});
  const parts=bound.chains.map(({bones,swing,gravity},i)=>{
    const n=bones.length,stiff=mix(260,26,swing);
    return {n,gravity,beside:beside[i],rest:turnOf(bones[0].parent).invert(),k:bones.map((_,j)=>stiff*(1-.55*j/n)),
      lens:bones.map((_,j)=>Math.hypot(...[0,1,2].map(c=>restPlace[i][j+1][c]-restPlace[i][j][c]))),
      keep:[null,...bones.map(b=>{const {a,b:end,far,room}=links.get(b),thick=low(far,.8),spare=Math.max(0,Math.min(.1,low(room,.1)));return SPOTS.map(t=>clear(gapAtRest(...a.map((v,c)=>mix(v,end[c],t))),thick,spare,bound.chains[i].next!==undefined));})]};
  });
  // How each loose bone is turned at rest, from the one above it. The stiff shape the chain springs back to.
  const still=new Map([...own].map(b=>[b,turnOf(b.parent).invert().multiply(turnOf(b)).normalize()]));
  return {mesh,geometry:mesh.geometry,root,bound,own,still,surface,parts,hoops};
}

// pose(t) puts every driving bone where it belongs at time t. Returns the turns of all chain bones, and leaves the bones alone.
export function bakeSprings(mesh,pose,duration,ready=prepareSprings(mesh)){
  const {bound,root,own,still,surface,parts,hoops}=ready,kept=mesh.skeleton.bones.map(b=>[b,b.position.clone(),b.quaternion.clone(),b.scale.clone()]);
  const N=Math.max(1,Math.round(duration*RATE)),frames=[],q=new Quaternion(),inverse=new Quaternion(),v=new Vector3();
  const look=()=>{ // where the chains would be if they were stiff
    root.updateMatrixWorld(true);
    return bound.chains.map(({bones,tip})=>{
      const p=[];for(const b of bones){v.setFromMatrixPosition(b.matrixWorld);p.push(v.x,v.y,v.z);}v.copy(tip).applyMatrix4(bones.at(-1).matrixWorld);p.push(v.x,v.y,v.z);
      return {p,turns:bones.map(b=>b.getWorldQuaternion(new Quaternion())),above:bones[0].parent.getWorldQuaternion(new Quaternion())};
    });
  };
  try{
    for(let k=0;k<=N;k++){for(const b of own) b.quaternion.copy(still.get(b));pose(duration*k/N);const at=look();frames.push({at,gap:surface.at()});}
    const same=frames[0].at.every((c,i)=>c.p.every((x,k)=>Math.abs(x-frames[N].at[i].p[k])<1e-3)),h=duration/N/SUB,drag=parts.map(({k})=>k.map(v=>Math.exp(-.7*Math.sqrt(v)*h)));
    const state=bound.chains.map((c,i)=>{const p=frames[0].at[i].p;return {x:p.slice(),old:p.slice()};});
    // Within a frame the surface stands still, so a spot that was well clear of it needs no new look until it has moved that far.
    const first=[];let spots=0;for(const {n,beside} of parts){first.push(spots);spots+=3*n*(1+beside.length);}
    const seen=new Float64Array(4*spots);
    const pull=new Vector3(),run=(from,to,record)=>{
      seen.fill(0);
      for(let s=1;s<=SUB;s++){
        const t=s/SUB,{gap}=to;
        // Cloth does not stretch: a chain that the legs push takes its neighbours along. Contact comes after and has the last word.
        // Most of the pull gives no speed, or the two would keep throwing each other back against the legs.
        for(const [i,k,o,most] of hoops){
          const {x,old}=state[i],{x:y,old:other}=state[k],d=Math.hypot(y[o]-x[o],y[o+1]-x[o+1],y[o+2]-x[o+2]);
          if(d>most) for(let c=0;c<3;c++){const move=(y[o+c]-x[o+c])*(1-most/d)/2;x[o+c]+=move;y[o+c]-=move;old[o+c]+=.75*move;other[o+c]-=.75*move;}
        }
        state.forEach(({x,old},i)=>{
          const {n,lens,keep,k,gravity,rest,beside}=parts[i],a=from.at[i],b=to.at[i];
          // Gravity as it changed for this chain since the rest pose.
          q.copy(b.above).multiply(rest);pull.set(0,-1,0).applyQuaternion(q);const g=[-pull.x*9.81*gravity,(-1-pull.y)*9.81*gravity,-pull.z*9.81*gravity];
          for(let c=0;c<3;c++){x[c]=mix(a.p[c],b.p[c],t);old[c]=x[c];}
          const held=[0,0,0],before=[0,0,0],last=[0,0,0]; // this link in the modelled shape, carried along by the link above it
          for(let j=1;j<=n;j++){
            const o=3*j,L=lens[j-1],way=[0,0,0];
            for(let c=0;c<3;c++){const aim=mix(a.p[o+c],b.p[o+c],t),speed=(x[o+c]-old[o+c])*drag[i][j-1];old[o+c]=x[o+c];x[o+c]+=speed+(k[j-1]*(aim-x[o+c])+g[c])*h*h;}
            for(let c=0;c<3;c++) held[c]=(mix(a.p[o+c],b.p[o+c],t)-mix(a.p[o-3+c],b.p[o-3+c],t))/L;
            if(j>1){ // turned by the smallest arc from the modelled link above to the real one
              const s=before[0]*held[0]+before[1]*held[1]+before[2]*held[2],d=1+before[0]*last[0]+before[1]*last[1]+before[2]*last[2],e=((before[0]+last[0])*held[0]+(before[1]+last[1])*held[1]+(before[2]+last[2])*held[2])/Math.max(d,1e-3);
              for(let c=0;c<3;c++){const h=held[c];held[c]=h+2*s*last[c]-e*(before[c]+last[c]);before[c]=h;}
            }else for(let c=0;c<3;c++) before[c]=held[c];
            for(let pass=0;pass<3;pass++){
              for(let c=0;c<3;c++) way[c]=x[o+c]-x[o-3+c];const l=Math.hypot(...way)||1;for(let c=0;c<3;c++) way[c]/=l;
              // No joint folds further than BEND, or a tip caught behind the head would stay there.
              const along=way[0]*held[0]+way[1]*held[1]+way[2]*held[2];
              if(along<Math.cos(BEND)){const side=way.map((v,c)=>v-along*held[c]),m=Math.hypot(...side)||1;for(let c=0;c<3;c++) way[c]=Math.cos(BEND)*held[c]+Math.sin(BEND)*side[c]/m;}
              for(let c=0;c<3;c++) x[o+c]=x[o-3+c]+way[c]*L;
              if(pass===2) break;
              let hit=false;
              for(let m=0;m<=beside.length;m++){
                const y=m?state[beside[m-1][0]].x:x,want=m?beside[m-1][1][j-1]:keep[j];if(!want) continue; // the chain beside may be shorter
                for(let e=0;e<3;e++){
                  const t=SPOTS[e],px=(mix(x[o-3],x[o],t)+mix(y[o-3],y[o],t))/2,py=(mix(x[o-2],x[o+1],t)+mix(y[o-2],y[o+1],t))/2,pz=(mix(x[o-1],x[o+2],t)+mix(y[o-1],y[o+2],t))/2,w=4*(first[i]+3*((j-1)*(1+beside.length)+m)+e),clear=seen[w+3];
                  if(clear>0&&(px-seen[w])**2+(py-seen[w+1])**2+(pz-seen[w+2])**2<clear*clear) continue;
                  const d=gap(px,py,pz);seen[w]=px;seen[w+1]=py;seen[w+2]=pz;seen[w+3]=Math.min(.04,.8*(d-want[e]));if(d>=want[e]) continue;
                  hit=true;for(let c=0;c<3;c++){const out=gap.up[c]*(want[e]-d)/t;x[o+c]+=out;old[o+c]=mix(old[o+c]+out,x[o+c],.25);}
                }
              }
              if(!hit) break;
            }
            for(let c=0;c<3;c++) last[c]=way[c];
          }
        });
      }
      record?.push(state.map(({x})=>x.slice()));
    };
    // Let everything settle on the first frame, then run the clip until it repeats itself.
    for(let s=0;s<RATE;s++) run(frames[0],frames[0]);
    let track=[],error=0;
    if(same){
      let before;
      for(let cycle=0;cycle<8;cycle++){
        const start=state.map(({x})=>x.slice());before=track;track=[start];
        for(let k=1;k<=N;k++) run(frames[k-1],frames[k],track);
        error=Math.max(...state.map(({x},i)=>Math.max(...x.map((e,c)=>Math.abs(e-start[i][c])))));if(cycle&&error<2e-4) break;
      }
      // Hair on a shoulder can take turns between two resting places. The cycle ends as the one before it did, which is where it began.
      track=track.map((at,k)=>{const t=k/N,w=t*t*(3-2*t);return at.map((x,i)=>x.map((e,c)=>mix(e,before[k][i][c],w)));});
    }else{track.push(state.map(({x})=>x.slice()));for(let k=1;k<=N;k++) run(frames[k-1],frames[k],track);}
    // Joint places to bone turns: each link is swung from where its stiff parent would hold it to where it is.
    const bones=[],times=Array.from({length:N+1},(_,k)=>Math.fround(duration*k/N)),from=new Vector3(),to=new Vector3();
    bound.chains.forEach(({bones:list,rest,tip},i)=>{
      const turns=list.map(()=>new Float32Array(4*(N+1))),last=list.map(()=>null);
      for(let k=0;k<=N;k++){
        const x=track[k][i],stiff=frames[k].at[i],above=stiff.above.clone(),before=stiff.above.clone();
        list.forEach((b,j)=>{
          const local=inverse.copy(before).invert().multiply(stiff.turns[j]).clone(),end=j+1<list.length?v.fromArray(rest[j+1]):v.copy(tip);
          const w=above.clone().multiply(local);from.copy(end).applyQuaternion(w).normalize();to.set(x[3*j+3]-x[3*j],x[3*j+4]-x[3*j+1],x[3*j+5]-x[3*j+2]).normalize();
          const world=q.setFromUnitVectors(from,to).multiply(w).clone(),turn=above.clone().invert().multiply(world).normalize();
          if(last[j]&&last[j].dot(turn)<0) turn.set(-turn.x,-turn.y,-turn.z,-turn.w);last[j]=turn;turn.toArray(turns[j],4*k);
          above.copy(world);before.copy(stiff.turns[j]);
        });
      }
      list.forEach((bone,j)=>bones.push({bone,times,turns:turns[j]}));
    });
    return {bones,loop:same,error,frames:N};
  }finally{
    for(const [b,position,quaternion,scale] of kept){b.position.copy(position);b.quaternion.copy(quaternion);b.scale.copy(scale);}
    root.updateMatrixWorld(true);
  }
}
function hangs(mesh,own){
  const {skinIndex:j,skinWeight:w}=mesh.geometry.attributes;
  for(let i=0;i<j.count;i++) for(let k=0;k<4;k++) if(w.getComponent(i,k)&&own.has(mesh.skeleton.bones[j.getComponent(i,k)])) return true;
  return false;
}
export const springTracks=baked=>baked.bones.map(({bone,times,turns})=>new QuaternionKeyframeTrack(bone.uuid+'.quaternion',times,turns));
// Poses the bones under root as this clip does at a time. A mixer would skip values that did not change since its last call,
// also after someone else moved the bone.
export function clipPose(root,clip){
  const moved=clip.tracks.flatMap(t=>{const {nodeName,propertyName}=PropertyBinding.parseTrackName(t.name),to=PropertyBinding.findNode(root,nodeName)?.[propertyName];return to?.fromArray?[{to,at:t.createInterpolant()}]:[];});
  return t=>{for(const {to,at} of moved) to.fromArray(at.evaluate(t));};
}

// ---- in the editor ----------------------------------------------------------------------------------------------

// Keeps the chains in step with the editable tracks of a rig. The clip is worked out once, and again after an edit.
export function playSprings(mesh,state,pose,duration,time){
  const s=state.springs;if(!s||!(duration>0)) return;
  if(s.ready?.geometry!==mesh.geometry) s.ready=prepareSprings(mesh);
  const key=[duration,...state.tracks.values()];
  if(!s.baked||key.length!==s.key.length||key.some((v,i)=>v!==s.key[i])){s.baked=bakeSprings(mesh,pose,duration,s.ready);s.key=key;}
  const f=clamp(time/duration)*s.baked.frames,k=Math.min(s.baked.frames-1,Math.floor(f)),to=new Quaternion();
  for(const {bone,turns} of s.baked.bones) bone.quaternion.fromArray(turns,4*k).slerp(to.fromArray(turns,4*k+4),f-k);
}
// Lets hair and skirt come to rest on a body posed by hand.
export function settleSprings(mesh,state){
  const s=state.springs;if(!s) return;
  if(s.ready?.geometry!==mesh.geometry) s.ready=prepareSprings(mesh);
  for(const {bone,turns} of bakeSprings(mesh,()=>{},1/RATE,s.ready).bones) bone.quaternion.fromArray(turns);
}
