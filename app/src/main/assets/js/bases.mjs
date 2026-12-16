import {BufferGeometry,Float32BufferAttribute,Color,Mesh,MeshStandardMaterial,Vector3} from '../vendor/three/build/three.module.js';
import {createRig} from './rigging-core.mjs';

const V=(...args)=>new Vector3(...args);
const fixed=boneId=>[{boneId,weight:1}];
const bindings=new WeakMap();

// All sections share a single indexed mesh. Keep islands separate at the
// articulations so the starter shapes can be selected and sculpted by part.
export function baseMesh({kind,head=100,width=100,arms=100,legs=100}){
  const spec={kind,head,width,arms,legs};
  if(!['human','stylized','creature'].includes(kind)||
    ![head,width,arms,legs].every(n=>Number.isInteger(n)&&n>=75&&n<=125))
    throw Error('Choose a character and proportions from 75 to 125%.');
  const quad=kind==='creature',toon=kind==='stylized';
  const skin=quad?0x499c97:toon?0xe9a46d:0xc98c72;
  const suit=quad?0x2c727c:toon?0x415894:0x206569;
  const trim=0xe7b654,ink=0x202234,white=0xfff5df;
  const positions=[],colors=[],indices=[],weights=[],bones=[],joints=new Map();
  function joint(id,parentId,p){
    joints.set(id,p);
    bones.push({id,parentId,position:p.clone().sub(joints.get(parentId)??V()).toArray()});
    return id;
  }
  function vertex(p,color,row){
    positions.push(...p.toArray());
    colors.push(...color.toArray());
    return weights.push(row)-1;
  }
  function bridge(a,b){
    for(let i=0;i<Math.max(a.length,b.length);i++){
      const j=(i+1)%Math.max(a.length,b.length);
      if(a.length>1) indices.push(a[i],a[j],b[j]??b[0]);
      if(b.length>1) indices.push(a[i]??a[0],b[j],b[i]);
    }
  }
  // Radial profiles are sampled along a bone-local axis.
  function loft(start,end,profile,color,bone,segments=12){
    const axis=end.clone().sub(start).normalize();
    const u=V().crossVectors(Math.abs(axis.z)<.95?V(0,0,1):V(0,1,0),axis).normalize();
    const v=V().crossVectors(axis,u),tint=new Color(color);
    let previous;
    for(const [t,rx,ry=rx] of profile){
      const center=start.clone().lerp(end,t);
      const row=typeof bone==='function'?bone(t):fixed(bone);
      const ring=Array.from({length:rx?segments:1},(_,i)=>{
        const angle=i*2*Math.PI/segments;
        return vertex(center.clone().addScaledVector(u,rx*Math.cos(angle))
          .addScaledVector(v,ry*Math.sin(angle)),tint,row);
      });
      if(previous) bridge(previous,ring);
      previous=ring;
    }
  }
  function oval(center,x,y,z,color,bone,n=12){
    const profile=Array.from({length:9},(_,i)=>{
      const r=i===8?0:Math.sin(i*Math.PI/8);
      return [(1-Math.cos(i*Math.PI/8))/2,x*r,z*r];
    });
    loft(center.clone().sub(V(0,y,0)),center.clone().add(V(0,y,0)),profile,color,bone,n);
  }
  function limb(a,b,r,color,bone){
    loft(a,b,[[-.09,0],[0,r],[.22,r*1.07],[.55,r*.91],[.88,r*.74],[1,r*.72],[1.08,0]],color,bone);
  }
  function loop(center,x,y,r,color,bone){
    const tint=new Color(color),row=fixed(bone),rings=[];
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4;
      rings.push(Array.from({length:24},(_,j)=>{
        const t=j*Math.PI/12;
        return vertex(center.clone().add(V((x+r*Math.cos(a))*Math.cos(t),
          (y+r*Math.cos(a))*Math.sin(t),r*Math.sin(a))),tint,row);
      }));
    }
    rings.forEach((ring,i)=>bridge(ring,rings[(i+1)%8]));
  }

  const w=width/100,l=legs/100,a=arms/100;
  const hipY=(quad?1.08:toon?1.28:1.75)*l;
  const shoulderY=hipY+(quad ? .08:toon ? .91:1.12);
  const hips=V(0,hipY,quad?-.76:0),chest=V(0,shoulderY,quad ? .72:0);
  const neck=chest.clone().add(quad?V(0,.27,.25):V(0,.16,0));
  const h=(quad ? .47:toon ? .48:.31)*head/100;
  const skull=neck.clone().add(V(0,h*(quad ? .65:1.25),quad?h*.78:0));
  joint('hips',null,hips);
  joint('spine','hips',hips.clone().lerp(chest,.45));
  joint('chest','spine',chest);
  joint('neck','chest',neck);
  joint('head','neck',skull);
  joint('jaw','head',skull.clone().add(V(0,-.3*h,.55*h)));
  const torso=t=>{
    const s=Math.min(2,Math.max(0,t*2)),i=Math.min(1,Math.floor(s));
    return ['hips','spine','chest'].slice(i,i+2).map((boneId,j)=>({boneId,weight:j?s-i:1-s+i}));
  };
  loft(hips,chest,[[-.21,0],[-.12,.32*w,.23],[.06,.39*w,.28],[.33,.31*w,quad ? .33:.21],
    [.64,.4*w,quad ? .4:.26],[.89,.48*w,.28],[1,.45*w,.24],[1.13,0]],suit,torso,20);
  limb(chest,skull,.16,skin,'neck');
  oval(hips,.394*w,.24,.275,suit,'hips',20);
  if(!quad){
    // Fit the belt and collar around the profiles rather than intersecting
    // two similarly sized surfaces at the waist.
    loft(hips,chest,[[.035,0],[.045,.402*w,.294],[.12,.391*w,.291],[.13,0]],ink,'hips',20);
    oval(hips.clone().add(V(0,.08,.289)),.077,.056,.021,trim,'hips');
    oval(chest,.219,.099,.214,ink,'chest',20);
    oval(chest.clone().add(V(0,-.23,.26)),.064,.078,.021,trim,'chest');
  }
  oval(skull,h,h*(toon?1.08:1.15),h*.93,skin,'head',24);
  const parts={};
  const face=(x,y,z)=>skull.clone().add(V(x*h,y*h,z*h));
  for(const sign of [-1,1]){
    const side=sign===1?'.L':'.R';
    const x=.35*sign,eye=toon||quad ? .235:.178;
    const start=weights.length;
    oval(face(x,.14,.82),eye*h,eye*h,eye*h,white,'head');
    oval(face(x,.14,.81+eye),eye*.55*h,eye*.62*h,.04*h,ink,'head');
    oval(face(x-.04,.19,.85+eye),.032*h,.032*h,.016*h,white,'head',8);
    loop(face(x,.14,.864),eye*h,eye*.94*h,.038*h,skin,'head');
    const brow=weights.length;
    limb(face(x-sign*.17,.47,.795),face(x+sign*.17,.44,.795),.04*h,ink,'head');
    parts[sign<0?'left':'right']=[start,brow,weights.length];
    if(quad) loft(face(sign*.65,.55,0),face(sign*1.06,1.56,-.21),
      [[0,0],[.12,.25*h],[.52,.18*h],[1,0]],trim,'head');
    else oval(face(sign*.97,0,0),.17*h,.27*h,.12*h,skin,'head');
    const hip=V(sign*.21*w,hipY,hips.z);
    const knee=V(hip.x,hipY*.54,hips.z+(quad ? .19:.05));
    const ankle=V(hip.x,.13,hips.z);
    const upper=joint('hip'+side,'hips',hip);
    const lower=joint('knee'+side,upper,knee);
    const foot=joint('foot'+side,lower,ankle);
    limb(hip,knee,.175*w,suit,upper);
    limb(knee,ankle,.132*w,skin,lower);
    oval(knee,.157*w,.135,.156*w,suit,lower);
    oval(ankle.clone().add(V(0,0,.09)),.155*w,.13,.255,ink,foot);
    for(let j=-1;j<=1;j++) oval(ankle.clone().add(V(j*.08*w,-.04,.29)),.054*w,.062,.095,quad?trim:ink,foot,8);
    const shoulder=chest.clone().add(V(sign*(quad ? .29:.43)*w,0,0));
    const elbow=quad?V(shoulder.x,shoulder.y*.51,.72-.18*a):shoulder.clone().add(V(sign*.55*a,0,0));
    const wrist=quad?V(shoulder.x,.13,.72+.12*(a-1)):elbow.clone().add(V(sign*.49*a,0,0));
    const arm=joint('shoulder'+side,'chest',shoulder);
    const fore=joint('elbow'+side,arm,elbow);
    const hand=joint('hand'+side,fore,wrist);
    oval(shoulder,.164,.16,.166,suit,arm);
    limb(shoulder,elbow,.15,suit,arm);
    limb(elbow,wrist,.11,skin,fore);
    oval(elbow,.113,.128,.128,suit,fore);
    if(!quad) loft(elbow,wrist,[[.07,0],[.08,.127],[.14,.124],[.15,0]],trim,fore);
    if(quad){
      oval(wrist,.165,.13,.23,skin,hand);
      for(let j=-1;j<=1;j++) oval(wrist.clone().add(V(j*.09,-.04,.18)),.056,.066,.11,trim,hand,8);
    }else{
      oval(wrist.clone().add(V(sign*.114,0,0)),.156,.061,.109,skin,hand);
      for(let j=0;j<4;j++){
        const start=wrist.clone().add(V(sign*.21,0,(j-1.5)*.051));
        limb(start,start.clone().add(V(sign*[.12,.16,.18,.15][j],0,(j-1.5)*.012)),.023,skin,hand);
      }
      limb(wrist.clone().add(V(sign*.07,0,.076)),wrist.clone().add(V(sign*.18,-.02,.17)),.039,skin,hand);
    }
  }
  oval(face(0,-.12,.935),.12*h,.165*h,.135*h,quad?ink:skin,'head');
  parts.mouth=[weights.length];
  oval(face(0,-.45,.86),.325*h,.108*h,.04*h,ink,'jaw');
  loop(face(0,-.45,.87),.32*h,.112*h,.034*h,quad?suit:0x9b514e,'jaw');
  parts.mouth.push(weights.length);
  for(let i=0;i<6;i++) oval(face((i-2.5)*.085,-.413,.901),.043*h,.047*h,.025*h,white,'jaw',8);
  parts.mouth.push(weights.length);
  if(quad){
    const mid=hips.clone().add(V(0,.21,-.62)),end=mid.clone().add(V(0,.48,-.39));
    joint('tail','hips',hips); joint('tip','tail',mid);
    limb(hips,mid,.145,suit,'tail');
    loft(mid,end,[[-.09,0],[0,.112],[.54,.08],[1,0]],trim,'tip');
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh=new Mesh(geometry,new MeshStandardMaterial({vertexColors:true,roughness:.72}));
  mesh.name={human:'Scout',stylized:'Pip',creature:'Reef'}[kind];
  mesh.userData.scultaBase=spec;
  mesh.userData.scultaLandmarks={left:face(-.35,.14,.82).toArray(),right:face(.35,.14,.82).toArray(),
    mouth:face(0,-.45,.86).toArray(),parts,count:weights.length};
  bindings.set(mesh,{rig:createRig(bones),weights});
  return mesh;
}

// Never trust imported bone data. Recreate the template and check vertex order.
export function baseBinding(mesh,kind){
  const spec=mesh.userData.scultaBase;
  if(!spec||kind!==(spec.kind==='creature'?'quad':'human')) return null;
  let reference;
  try{reference=baseMesh(spec);}catch{return null;}
  const actual=mesh.geometry.attributes.position;
  const expected=reference.geometry.attributes.position;
  const binding=bindings.get(reference);
  reference.geometry.dispose();
  reference.material.dispose();
  if(actual.count!==expected.count) return null;
  for(let i=0;i<actual.count;i++) if(V().fromBufferAttribute(actual,i)
    .distanceToSquared(V().fromBufferAttribute(expected,i))>1e-10) return null;
  return binding;
}
