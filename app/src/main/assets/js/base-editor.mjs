import * as T from '../vendor/three/build/three.module.js';
import {baseMesh} from './bases.mjs';

const el=id=>document.getElementById('base-'+id);
export function bindBases(create,notify){
  const panel=el('studio');
  const scene=new T.Scene();
  const light=new T.DirectionalLight(0xfff3de,2.3);
  light.position.set(3,6,5);
  scene.add(light,new T.HemisphereLight(0xffffff,0x91b7dc,1.8));
  const camera=new T.OrthographicCamera(-1,1,1,-1,.01,50);
  let renderer,mesh,frame;
  const values=()=>({kind:el('kind').value,head:+el('head').value,width:+el('width').value,
    arms:+el('arms').value,legs:+el('legs').value});
  function release(){
    if(!mesh) return;
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh=null;
  }
  function render(){
    if(!panel.open) return;
    try{
      renderer??=new T.WebGLRenderer({canvas:el('preview'),antialias:true,preserveDrawingBuffer:true});
      renderer.setClearColor(0x10191e);
      const spec=values();
      if(!mesh||JSON.stringify(spec)!==JSON.stringify(mesh.userData.scultaBase)){
        release();
        mesh=baseMesh(spec);
        scene.add(mesh);
        mesh.geometry.computeBoundingBox();
      }
      const bounds=mesh.geometry.boundingBox;
      const center=bounds.getCenter(new T.Vector3());
      const size=bounds.getSize(new T.Vector3());
      const half=Math.max(size.y,Math.hypot(size.x,size.z)/1.2)*.57;
      Object.assign(camera,{top:half,bottom:-half,left:-half*1.2,right:half*1.2});
      const angle=+el('view').value*Math.PI/180;
      camera.position.copy(center).add(new T.Vector3(10*Math.sin(angle),1,10*Math.cos(angle)));
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      renderer.render(scene,camera);
      el('info').textContent=mesh.geometry.index.count/3+' triangles · '+(spec.kind==='creature'?'Quadruped':'Humanoid')+' rig';
      el('arm-label').textContent=spec.kind==='creature'?'Elbow bend':'Arms';
    }catch(error){el('info').textContent=error.message;}
  }
  function update(){
    for(const input of panel.querySelectorAll('input'))
      input.nextElementSibling.value=input.value+(input===el('view')?'°':'%');
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(render);
  }
  panel.ontoggle=()=>panel.open?update():release();
  panel.oninput=update;
  el('reset').onclick=()=>{
    for(const input of panel.querySelectorAll('input')) input.value=input.defaultValue;
    update();
  };
  el('create').onclick=async()=>{
    const base=baseMesh(values());
    el('create').disabled=true;
    try{await create(base);}
    catch(error){notify(error.message,true);}
    finally{
      base.geometry.dispose(); base.material.dispose();
      el('create').disabled=false;
    }
  };
}
