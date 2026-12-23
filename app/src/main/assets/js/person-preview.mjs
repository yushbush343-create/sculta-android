// A small turnable picture of the person the current settings describe, separate from the open scene. Grown hair can be combed on it.
import * as T from '../vendor/three/build/three.module.js';
import {STROKE_LIMIT,applyStroke,hairCards} from './strands.mjs';

const TOOLS=[['comb','Comb'],['brush','Brush along the stroke'],['smooth','Smooth'],['clump','Clump'],['cut','Cut'],['lengthen','Lengthen'],['-lengthen','Shorten'],['curl','Curl'],['-curl','Straighten'],['part','Draw a parting'],['direction','Turn the growth'],['density','Thicken'],['-density','Thin out'],['mask','Shave'],['-mask','Grow back'],['guide','Pull one lock']];
const el=k=>document.getElementById('original-comb-'+k);

// The brush settings and the recorded strokes. `strokes` belongs to the recipe, onEdit remembers it.
export function combPanel(strokes,onEdit){
  el('tool').append(...TOOLS.map(([value,text])=>new Option(text,value)));
  const say=text=>{el('status').textContent=text;};
  const panel={
    on:false,redraw:null,
    get brush(){const id=el('tool').value;return {tool:id.replace('-',''),size:el('size').valueAsNumber/100,power:el('power').valueAsNumber/100*(id[0]==='-'?-1:1)};},
    get full(){return strokes.length>=STROKE_LIMIT;},
    add(stroke){strokes.push(stroke);onEdit();},
    count(cards){
      const list=Object.values(cards),sum=k=>list.reduce((s,m)=>s+m[k],0).toLocaleString('en');
      say(`${strokes.length} of ${STROKE_LIMIT} strokes · ${sum('cards')} locks, about ${sum('hairs')} hairs, ${(list.reduce((s,m)=>s+m.indices.length/3,0)).toLocaleString('en')} triangles`);
    }
  };
  el('on').onclick=()=>{panel.on=!panel.on;el('on').setAttribute('aria-pressed',panel.on);el('on').textContent=panel.on?'Stop combing':'Comb and cut';panel.redraw?.(panel.on);};
  el('undo').onclick=()=>{if(strokes.length){strokes.pop();onEdit();if(!panel.back?.()) panel.redraw?.(false,true);}};
  el('clear').onclick=()=>{if(strokes.length){strokes.length=0;onEdit();panel.redraw?.(false,true);}};
  return panel;
}

export function personPreview(panel,canvas,status,getSpec,comb){
  let renderer,scene,camera,root,marks,hair,plain,ring,turn=.35,look='body',timer,building=0,wanted=false,drag,stroke;
  const ray=new T.Raycaster(),at=new T.Vector3(),flat=new T.Plane();
  function start(){
    if(renderer) return;
    renderer=new T.WebGLRenderer({canvas,antialias:true});renderer.setClearColor(0x2a3334);
    scene=new T.Scene();camera=new T.PerspectiveCamera(24,1,.05,30);
    const key=new T.DirectionalLight(0xffffff,2.1),rim=new T.DirectionalLight(0xbfd0ff,.8);key.position.set(-2,3,3.4);rim.position.set(3,2,-2);
    ring=new T.Mesh(new T.RingGeometry(.95,1,40),new T.MeshBasicMaterial({color:0x74e7c8,depthTest:false,transparent:true}));ring.renderOrder=9;ring.visible=false;
    scene.add(new T.HemisphereLight(0xdfe6f0,0x6a5a50,1.2),key,rim,ring);
  }
  function draw(){
    if(!root||!panel.open) return;
    const size=Math.max(200,Math.round(canvas.getBoundingClientRect().width));renderer.setPixelRatio(Math.min(2,devicePixelRatio));renderer.setSize(size,size,false);
    const top=marks.crown[1],headH=top-marks.chin[1],face=look==='face',y=face?marks.chin[1]+headH*.45:top*.5,d=face?headH*4.4:top*2.75;
    camera.position.set(Math.sin(turn)*d,y+(face?.05:.12)*d,Math.cos(turn)*d);camera.lookAt(0,y,face?.03:0);renderer.render(scene,camera);
  }
  const drop=object=>object?.traverse(o=>{o.geometry?.dispose();for(const m of [o.material].flat()) if(m){for(const k of ['map','normalMap','roughnessMap']) m[k]?.dispose();m.dispose();}});
  async function build(){
    if(building){wanted=true;return;}
    building=1;wanted=false;status.textContent='Making the preview…';
    try{
      const spec=getSpec();
      if(!spec) return;
      const [{prepareHuman},workflow,{buildCharacterExport},{humanTextures}]=await Promise.all([import('./human.mjs'),import('./character-workflow.mjs'),import('./character-workflow-export.mjs'),import('./human-skin.mjs')]);
      if(spec.surface) spec.surface=512;
      await prepareHuman(spec);
      const c=workflow.animateCharacter(workflow.rigCharacter(workflow.createCharacter(spec))),next=buildCharacterExport(c,await humanTextures(c.spec,c.meshes)).root;
      start();
      if(root){scene.remove(root);drop(root);}
      root=next;marks=c.marks;scene.add(root);stroke=null;past.length=0;hair=c.strands??null;plain={};
      // Combing changes the number of corners, which is simpler on meshes without bones.
      if(hair) for(const name of ['Hair','Beard','Body_hair']){const m=root.getObjectByName(name);if(m){plain[name]=new T.Mesh(m.geometry,m.material);plain[name].frustumCulled=false;m.visible=false;root.add(plain[name]);}}
      if(hair) comb.count(hairCards(hair));
      draw();
      status.textContent=comb.on&&hair?'Drag on the hair to groom, beside the head to turn.':'Drag to turn.';
    }catch(error){status.textContent=error.message;}
    finally{building=0;if(wanted) build();}
  }
  comb.redraw=(face,rebuild)=>{canvas.style.touchAction=comb.on?'none':'';if(face&&look==='body') look='face';if(rebuild) build();else draw();if(!rebuild&&hair) status.textContent=comb.on?'Drag on the hair to groom, beside the head to turn.':'Drag to turn.';};

  // ---- combing ----
  const past=[]; // the last few states, so undoing a stroke does not rebuild the person
  comb.back=()=>{if(!past.length||building) return false;back(past.pop());comb.count(comb3());draw();return true;};
  function comb3(){
    const cards=hairCards(hair);
    for(const [name,mesh] of Object.entries(plain)){
      const m=cards[name];mesh.visible=Boolean(m);if(!m) continue;
      const g=new T.BufferGeometry();for(const [k,a,n] of [['position',m.positions,3],['normal',m.normals,3],['uv',m.uvs,2]]) g.setAttribute(k,new T.BufferAttribute(a,n));
      g.setIndex(new T.BufferAttribute(m.indices,1));mesh.geometry.dispose();mesh.geometry=g;
    }
    return cards;
  }
  // The hair or scalp point in front, under the finger. Tools that act on roots always reach for the scalp.
  function touch(e){
    const r=canvas.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);
    const {origin:o,direction:d}=ray.ray,reach=.06*hair.headH;let best=Infinity;
    const look=(p,k)=>{
      const x=p[k]-o.x,y=p[k+1]-o.y,z=p[k+2]-o.z,t=x*d.x+y*d.y+z*d.z;
      if(t<best&&(x-t*d.x)**2+(y-t*d.y)**2+(z-t*d.z)**2<reach*reach){best=t;at.set(p[k],p[k+1],p[k+2]);}
    };
    if(!['part','direction','mask'].includes(stroke?.tool??comb.brush.tool)) for(const s of hair.strands) if(!s.hidden) for(let k=3;k<s.points.length;k+=3) look(s.points,k);
    const {points,regions,skin}=hair.ground;for(let i=0;i<skin;i++) if(regions.scalp[i]>.1||regions.beard[i]>.1) look(points,3*i);
    return best<Infinity;
  }
  const local=()=>[at.x,at.y,at.z].map((v,c)=>Math.round((v-hair.center[c])/hair.headH*1e4)/1e4);
  const keep=()=>hair.strands.map(({points,step,curl,amount,hidden})=>({points:points.slice(),step,curl,amount,hidden}));
  const back=old=>hair.strands.forEach((s,i)=>Object.assign(s,old[i],{points:old[i].points.slice()}));
  function showRing(){ring.position.copy(at);ring.quaternion.copy(camera.quaternion);ring.scale.setScalar(stroke.size*hair.headH);ring.visible=true;}
  canvas.onpointerdown=e=>{
    if(drag||stroke) return;
    canvas.setPointerCapture(e.pointerId);
    if(comb.on&&hair&&!building&&touch(e)){
      if(comb.full){status.textContent=`${STROKE_LIMIT} strokes is the limit. Undo or clear some first.`;return;}
      stroke={id:e.pointerId,...comb.brush,path:[local()],old:keep()};flat.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()),at);showRing();draw();return;
    }
    drag=[e.pointerId,e.clientX,turn];
  };
  const play=path=>applyStroke(hair,{tool:stroke.tool,size:stroke.size,power:stroke.power,path:path.flat()});
  canvas.onpointermove=e=>{
    if(stroke?.id===e.pointerId){
      const last=stroke.path.at(-1);
      if(!touch(e)&&!ray.ray.intersectPlane(flat,at)) return;
      const next=local(),far=Math.hypot(...next.map((v,c)=>v-last[c]));
      if(far<Math.min(.05,stroke.size*.3)||far>1||stroke.path.length>=40) return;
      stroke.path.push(next);
      if(['part','guide'].includes(stroke.tool)){back(stroke.old);play(stroke.path);}else play([last,next]);
      comb3();showRing();draw();return;
    }
    if(drag?.[0]!==e.pointerId) return;turn=drag[2]-(e.clientX-drag[1])*.012;draw();
  };
  const finish=(e,cancel)=>{
    if(drag?.[0]===e.pointerId) drag=null;
    if(stroke?.id!==e.pointerId) return;
    // The stored stroke is played once more from the start, so the picture is what the recipe gives.
    back(stroke.old);
    if(!cancel) play(stroke.path);
    ring.visible=false;const cards=comb3(),{tool,size,power,path,old}=stroke;stroke=null;
    if(!cancel){past.push(old);if(past.length>10) past.shift();comb.add({tool,size,power,path:path.flat()});}
    comb.count(cards);draw();
  };
  canvas.onpointerup=e=>finish(e,false);canvas.onpointercancel=e=>finish(e,true);

  panel.addEventListener('toggle',()=>{
    if(panel.open){build();return;}
    if(root){scene.remove(root);drop(root);root=hair=null;}
  });
  for(const button of panel.querySelectorAll('[data-look]')) button.onclick=()=>{look=button.dataset.look==='face'?'face':'body';turn=button.dataset.look==='back'?Math.PI+.35:.35;draw();};
  return {refresh(){clearTimeout(timer);if(panel.open) timer=setTimeout(build,450);}};
}
