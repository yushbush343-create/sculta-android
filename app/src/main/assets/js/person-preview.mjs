// A small turnable picture of the person the current settings describe, separate from the open scene.
import * as T from '../vendor/three/build/three.module.js';

export function personPreview(panel,canvas,status,getSpec){
  let renderer,scene,camera,root,marks,turn=.35,look='body',timer,building=0,wanted=false,drag;
  function start(){
    if(renderer) return;
    renderer=new T.WebGLRenderer({canvas,antialias:true});renderer.setClearColor(0x2a3334);
    scene=new T.Scene();camera=new T.PerspectiveCamera(24,1,.05,30);
    const key=new T.DirectionalLight(0xffffff,2.1),rim=new T.DirectionalLight(0xbfd0ff,.8);key.position.set(-2,3,3.4);rim.position.set(3,2,-2);
    scene.add(new T.HemisphereLight(0xdfe6f0,0x6a5a50,1.2),key,rim);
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
      root=next;marks=c.marks;scene.add(root);draw();
      status.textContent='Drag to turn.';
    }catch(error){status.textContent=error.message;}
    finally{building=0;if(wanted) build();}
  }
  panel.addEventListener('toggle',()=>{
    if(panel.open){build();return;}
    if(root){scene.remove(root);drop(root);root=null;}
  });
  for(const button of panel.querySelectorAll('[data-look]')) button.onclick=()=>{look=button.dataset.look==='face'?'face':'body';turn=button.dataset.look==='back'?Math.PI+.35:.35;draw();};
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.pointerId,e.clientX,turn];};
  canvas.onpointermove=e=>{if(drag?.[0]!==e.pointerId) return;turn=drag[2]-(e.clientX-drag[1])*.012;draw();};
  canvas.onpointerup=canvas.onpointercancel=()=>{drag=null;};
  return {refresh(){clearTimeout(timer);if(panel.open) timer=setTimeout(build,450);}};
}
