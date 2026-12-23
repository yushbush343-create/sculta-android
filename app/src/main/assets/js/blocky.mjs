import * as T from '../vendor/three/build/three.module.js';
import {assemble,stud} from './r15.mjs';

// Sizes are [width, height, depth] in studs. Limb heights run from the joint line to the tip.
export const blockyStyles={
  Classic:{head:[1.2,1.2,1.2],torso:[2,2,1],arm:[.94,2,.94],leg:[.94,2.1,.94],
    colors:{skin:'#e8b088',shirt:'#2f7fc4',trousers:'#34405e',hair:'#4a2c1c'}},
  Slim:{head:[1.12,1.18,1.1],torso:[1.55,1.95,.82],arm:[.6,2.15,.64],leg:[.71,2.6,.74],
    colors:{skin:'#c98a62',shirt:'#8a3550',trousers:'#23262f',hair:'#171419'}},
  Brute:{head:[1.12,1.02,1.1],torso:[3,2.45,1.6],arm:[1.16,2.9,1.2],leg:[1.3,1.9,1.34],
    colors:{skin:'#7d9a5b',shirt:'#5d4a38',trousers:'#3a332e',hair:'#b5472b'}},
  Toon:{head:[2.1,1.8,1.8],torso:[1.4,1.4,.9],arm:[.52,1.35,.56],leg:[.66,1.6,.72],
    colors:{skin:'#f6c79c',shirt:'#f0a63c',trousers:'#3f8f8a',hair:'#7a3fa0'}}
};
export const blockyColors=Object.keys(blockyStyles.Classic.colors);

// Face frames as [normal, right, up], all counterclockwise from outside with +Y up on the sides.
const X=[1,0,0],Y=[0,1,0],Z=[0,0,1],neg=a=>a.map(v=>-v);
const frames=[[X,neg(Z),Y],[neg(X),Z,Y],[Y,X,neg(Z)],[neg(Y),X,Z],[Z,X,Y],[neg(Z),neg(X),Y]];
const along=(size,axis)=>size.reduce((sum,v,i)=>sum+v*Math.abs(axis[i]),0);

// Shelf-pack every face without overlap at one texel density, so pixel textures stay square.
function pack(rects){
  const order=rects.map((_,i)=>i).sort((a,b)=>rects[b][1]-rects[a][1]),gap=.006;
  for(let scale=1/Math.sqrt(rects.reduce((s,[w,h])=>s+w*h,0));;scale*=.98){
    const spots=[];
    let x=gap,y=gap,row=0;
    for(const i of order){
      const [w,h]=rects[i].map(v=>v*scale);
      if(x+w+gap>1){x=gap;y+=row+gap;row=0;}
      if(x+w+gap>1||y+h+gap>1) break;
      spots[i]=[x,y,w,h];
      x+=w+gap;row=Math.max(row,h);
    }
    if(Object.keys(spots).length===rects.length) return spots;
  }
}

function geometry(list,index,unit){
  const position=[],normal=[],color=[],uv=[],tri=[];
  const spots=pack(list.flatMap(({size})=>frames.map(([,right,up])=>[along(size,right),along(size,up)])));
  list.forEach(({center,size,tint},b)=>frames.forEach(([n,right,up],f)=>{
    const first=position.length/3,[u,v,w,h]=spots[b*6+f];
    for(const [i,j] of [[0,0],[1,0],[1,1],[0,1]]){
      for(let k=0;k<3;k++) position.push((center[k]+size[k]/2*(n[k]+right[k]*(2*i-1)+up[k]*(2*j-1)))*unit);
      normal.push(...n);color.push(...tint.toArray());uv.push(u+i*w,v+j*h);
    }
    tri.push(first,first+1,first+2,first,first+2,first+3);
  }));
  const g=new T.BufferGeometry(),count=position.length/3;
  for(const [key,data,width] of [['position',position,3],['normal',normal,3],['color',color,3],['uv',uv,2],
    ['skinWeight',Array.from({length:count*4},(_,i)=>i%4?0:1),4]])
    g.setAttribute(key,new T.Float32BufferAttribute(data,width));
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(Array.from({length:count*4},(_,i)=>i%4?0:index),4));
  g.setIndex(tri);g.computeBoundingBox();
  return g;
}

// Raised pixels on the head. Each layer sits at its own depth so nothing shares a plane.
function face(style,[w,h,d],y,c,add){
  const front=(x,dy,sx,sy,out,tint)=>add([x*w,y+dy*h,d/2],[sx*w,sy*h,out*2],tint);
  const eye={Classic:[.23,.02,.2,.17],Slim:[.22,.02,.19,.14],Brute:[.21,.06,.15,.1],Toon:[.23,-.06,.22,.34]}[style];
  for(const s of [-1,1]){
    front(s*eye[0],eye[1],eye[2],eye[3],.025,c.white);
    front(s*(eye[0]-.025),eye[1]-eye[3]*.1,eye[2]*.52,eye[3]*.7,.045,c.ink);
    if(style==='Toon'){
      front(s*(eye[0]+.005),eye[1]+eye[3]*.16,.05,.07,.06,c.white);
      front(s*.38,-.3,.12,.07,.02,c.blush);
    }
    front(s*eye[0],eye[1]+eye[3]/2+(style==='Brute'?.045:.09),eye[2]*1.2,style==='Brute'?.1:.05,style==='Brute'?.12:.055,c.hair);
  }
  if(style==='Brute'){
    front(0,-.33,.86,.26,.08,c.skinDark);
    front(0,-.25,.5,.07,.1,c.ink);
    for(const s of [-1,1]) front(s*.17,-.2,.08,.13,.13,c.white);
    front(0,-.05,.17,.13,.1,c.skinDark);
    // Crest: three steps, tallest at the front.
    for(const [i,z] of [.28,0,-.28].entries())
      add([0,y+h/2+.13-i*.03,z*d],[.22-i*.02,.34-i*.06,.27*d],c.hair);
    return;
  }
  front(0,style==='Toon'?-.33:-.27,style==='Toon'?.14:.26,.055,.03,c.lip);
  if(style!=='Toon') front(0,-.1,.12,.1,.05,c.skinDark);
  const top=h/2;
  add([0,y+top-.06*h,0],[w+.14,.24*h,d+.14],c.hair);
  const drop={Classic:.62,Slim:1.12,Toon:.8}[style]*h;
  add([0,y+top-drop/2-.035,-d/2],[w+.11,drop,.26],c.hair);
  for(const s of [-1,1]) add([s*w/2,y+top-(style==='Slim'?.42:.26)*h,-.13*d],[.09,(style==='Slim'?.82:.5)*h,.66*d],c.hair);
  add([-.2*w,y+top-.2*h,d/2],[.55*w,.17*h,.17],c.hair);
  if(style==='Toon') for(const [x,z,s] of [[-.27,.12,.34],[.05,.2,.44],[.3,-.12,.3]])
    add([x*w,y+top+.05+s*.38,z*d],[s,s,s],c.hair);
}

export function blocky({style,scale,...custom}){
  if(!Object.hasOwn(blockyStyles,style)||!Number.isInteger(scale)||scale<85||scale>125)
    throw Error('Choose a blocky style and scale from 85 to 125%.');
  const {head,torso:[tw,th,td],arm:[aw,al,ad],leg:[lw,ll,ld],colors}=blockyStyles[style];
  const spec={...colors};
  for(const [key,value] of Object.entries(custom)){
    if(!blockyColors.includes(key)||!/^#[0-9a-f]{6}$/i.test(value)) throw Error('Use #rrggbb for '+blockyColors.join(', ')+'.');
    spec[key]=value.toLowerCase();
  }
  const c=Object.fromEntries(blockyColors.map(key=>[key,new T.Color(spec[key])]));
  const shade=(tint,k)=>tint.clone().multiplyScalar(k);
  Object.assign(c,{white:new T.Color('#f4f1e8'),ink:new T.Color('#1a1c26'),blush:new T.Color('#ef8f86'),metal:new T.Color('#d3a441'),
    lip:shade(c.skin,.38),skinDark:shade(c.skin,.72),trim:shade(c.shirt,.45),boot:shade(c.trousers,.35)});
  const lists={},pivots={},add=name=>(center,size,tint)=>(lists[name]??=[]).push({center,size,tint});

  const hip=-th*.14,waist=th*.14,top=waist+th*.72;
  const lower=add('LowerTorso'),upper=add('UpperTorso');
  lower([0,0,0],[tw*.97,th*.28,td*.95],c.trousers);
  lower([0,waist-.12,0],[tw*.985,.15,td*.975],c.ink);
  // Matched buckle and back loop keep the bounds, and Root_Att, centered on the origin.
  for(const s of [-1,1]) lower([0,waist-.12,s*td*.4875],[.26,.13,.08],s>0?c.metal:c.ink);
  upper([0,(waist+top)/2,0],[tw,th*.72,td],c.shirt);
  upper([0,waist,0],[tw*.9,.5,td*.86],c.trousers);
  upper([0,top,0],[head[0]*.45,.16,Math.min(td,head[2])*.55],c.skinDark);
  upper([0,top-.07,0],[head[0]*.78,.19,td+.06],c.trim);
  if(style==='Brute'){
    upper([.32*tw,(waist+top)/2,0],[.3,th*.75,td+.1],c.trim);
    upper([.32*tw,(waist+top)/2,td/2+.05],[.38,.3,.08],c.metal);
  }else upper([-.25*tw,waist+th*.44,td/2],[.24*tw,.13*th,.06],c.trim);
  pivots.LowerTorso=[0,0,0];pivots.UpperTorso=[0,waist,0];pivots.Head=[0,top,0];

  const headY=top+.05+head[1]/2;
  add('Head')([0,headY,0],head,c.skin);
  face(style,head,headY,c,add('Head'));

  // Each lower segment carries a plug past its hinge, as deep as half the limb, so bends do not open a gap.
  const inset=.96;
  for(const side of ['Left','Right']){
    const sign=side==='Left'?1:-1;
    const x=sign*(tw/2+aw/2+.03),shoulder=top-Math.max(aw,ad)/2,elbow=top-al*.46,wrist=top-al*.82;
    const arm=add(side+'UpperArm'),fore=add(side+'LowerArm'),hand=add(side+'Hand');
    arm([x,(top-.01+elbow)/2,0],[aw,top-.01-elbow,ad],c.shirt);
    arm([x,elbow+.09,0],[aw+.05,.14,ad+.05],c.trim);
    if(style==='Brute') arm([x+sign*.05,top-.1,0],[aw+.12,.42,ad+.16],c.metal);
    const plug=elbow+ad/2,cuff=wrist-.05;
    fore([x,(plug+cuff)/2,0],[aw*inset,plug-cuff,ad*inset],c.skin);
    hand([x,(wrist+top-al)/2,0],[aw*1.03,wrist-top+al,ad*1.03],style==='Brute'?c.ink:c.skinDark);
    pivots[side+'UpperArm']=[x,shoulder,0];pivots[side+'LowerArm']=[x,elbow,0];pivots[side+'Hand']=[x,wrist,0];

    const hx=sign*(lw/2+.015),knee=hip-ll*.46,ankle=hip-ll*.83;
    const thigh=add(side+'UpperLeg'),shin=add(side+'LowerLeg'),foot=add(side+'Foot');
    thigh([hx,(hip+ld/2+knee)/2,0],[lw*.985,hip+ld/2-knee,ld*.985],c.trousers);
    shin([hx,(knee+ld/2+ankle-.05)/2,0],[lw*.95,knee+ld/2-ankle+.05,ld*.95],c.trousers);
    foot([hx,(ankle+hip-ll+.09)/2,.07],[lw,ankle-hip+ll-.09,ld+.14],c.boot);
    foot([hx,hip-ll+.06,.1],[lw+.02,.12,ld+.26],c.ink);
    pivots[side+'UpperLeg']=[hx,hip,0];pivots[side+'LowerLeg']=[hx,knee,0];pivots[side+'Foot']=[hx,ankle,0];
  }
  const material=new T.MeshStandardMaterial({vertexColors:true,roughness:.85});
  material.name='Blocky '+style;
  const made=assemble({name:'Blocky'+style,percent:scale,material,pivots,
    geometry:(name,index)=>geometry(lists[name],index,stud*scale/100)});
  made.root.userData.scultaBlocky={style,scale,...spec};
  return made;
}
