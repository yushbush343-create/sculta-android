import {Plane,Raycaster,Vector2,Vector3} from '../vendor/three/build/three.module.js';

// DOM markers stay out of the scene graph, exports and viewport recordings.
export function limbHandles(view,context,apply,restore,save){
  const {canvas,camera,container}=view;
  const abort=new AbortController(),options={capture:true,signal:abort.signal};
  const markers=['target','pole'].map((kind,i)=>{
    const node=document.createElement('span');
    node.id='viewport-limb-'+kind;
    node.textContent=i?'P':'T';
    node.setAttribute('aria-hidden','true');
    node.style.cssText='position:absolute;z-index:3;pointer-events:none;transform:translate(-50%,-50%);border:2px solid #fff;box-shadow:0 0 0 1px #162225;border-radius:50%;width:24px;height:24px;text-align:center;font:bold 14px/20px sans-serif;color:#132229;background:'+(i?'#ffd480':'#79f1da');
    node.hidden=true;
    container.append(node);
    return {kind,node,world:new Vector3(),screen:new Vector3()};
  });
  const ray=new Raycaster(),ndc=new Vector2(),point=new Vector3();
  let drag;
  const matchesDrag=state=>state&&state.mesh===drag.state.mesh&&
    state.chain.length===drag.state.chain.length&&state.chain.every((bone,i)=>bone===drag.state.chain[i]);
  function sync(state=context()){
    if(drag&&!matchesDrag(state)) finish(false);
    if(state){
      const {chain:[upper],reach}=state;
      const {width,height}=canvas.getBoundingClientRect();
      camera.updateMatrixWorld();
      upper.parent.updateWorldMatrix(true,false);
      for(const marker of markers){
        if(!state[marker.kind]) {marker.node.hidden=true;continue;}
        marker.world.fromArray(state[marker.kind]).multiplyScalar(marker.kind==='pole'?.75*reach:1).add(upper.position);
        upper.parent.localToWorld(marker.world);
        marker.screen.copy(marker.world).project(camera);
        const {x,y,z}=marker.screen;
        marker.node.hidden=!width||!height||Math.abs(x)>1||Math.abs(y)>1||Math.abs(z)>1;
        if(!marker.node.hidden){
          marker.node.style.left=(x+1)*50+'%';
          marker.node.style.top=(1-y)*50+'%';
        }
      }
    }else for(const {node} of markers) node.hidden=true;
  }
  function projectEvent(e,rect){
    ndc.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
    ray.setFromCamera(ndc,camera);
  }
  function consume(e){e.stopImmediatePropagation();if(e.cancelable)e.preventDefault();}
  function finish(commit){
    const current=drag;
    if(!current) return;
    drag=null;
    if(canvas.hasPointerCapture(current.id)) canvas.releasePointerCapture(current.id);
    if(!current.changed) return;
    if(commit) save();
    else restore(current.state,current.pose);
  }
  canvas.addEventListener('pointerdown',e=>{
    if(drag){consume(e);return;}
    if(e.button!==0||e.isPrimary===false||view.activePointers?.size) return;
    const state=context();
    if(!state) return;
    sync(state);
    const rect=canvas.getBoundingClientRect();
    projectEvent(e,rect);
    let hit,distance=22;
    for(const marker of markers){
      if(marker.node.hidden) continue;
      const d=Math.hypot((marker.screen.x-ndc.x)*rect.width/2,(marker.screen.y-ndc.y)*rect.height/2);
      if(d<distance){hit=marker;distance=d;}
    }
    if(!hit) return;
    const plane=new Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new Vector3()),hit.world);
    if(!ray.ray.intersectPlane(plane,point)) return;
    const offset=hit.world.clone().sub(point);
    try{canvas.setPointerCapture(e.pointerId);}catch{return;}
    drag={id:e.pointerId,state,kind:hit.kind,plane,offset,pose:state.chain.map(b=>b.quaternion.clone()),changed:false};
    consume(e);
  },options);
  canvas.addEventListener('pointermove',e=>{
    if(e.pointerId!==drag?.id) return;
    consume(e);
    const state=context();
    if(!matchesDrag(state)) return finish(false);
    projectEvent(e,canvas.getBoundingClientRect());
    if(!ray.ray.intersectPlane(drag.plane,point)) return;
    const [upper]=state.chain,goal=point.add(drag.offset).clone();
    const scale=drag.kind==='pole'?.75*state.reach:state.reach;
    drag.changed=true;
    // A driven collarbone moves with the arm it carries, so settle both together.
    for(let i=0;i<(upper.parent.userData.scultaFollower?6:1);i++)
      apply(state,drag.kind,upper.parent.worldToLocal(goal.clone()).sub(upper.position).multiplyScalar(1/scale).toArray());
    sync(context());
  },options);
  for(const type of ['pointerup','pointercancel','lostpointercapture']){
    canvas.addEventListener(type,e=>{
      if(e.pointerId===drag?.id){consume(e);finish(type==='pointerup'&&matchesDrag(context()));}
    },options);
  }
  return {sync,dispose(){finish(false);abort.abort();markers.forEach(({node})=>node.remove());}};
}
