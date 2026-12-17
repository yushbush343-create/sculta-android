import {Vector2} from '../vendor/three/build/three.module.js';
import {settings,dimensions,frames,AnimationPNG} from './render-core.mjs';
import {isFabric,outfit,advance,saveDrape,reset} from './wardrobe.mjs';

export function restoreStudio(view,options){
  const o=settings(options);
  for(const [key,value] of Object.entries(o)){
    const input=document.getElementById('studio-'+key);
    if(input.type==='checkbox') input.checked=value;
    else input.value=value;
    if(input.nextElementSibling?.tagName==='OUTPUT') input.nextElementSibling.value=value;
  }
  document.getElementById('studio-info').textContent=view.studio.update(o);
}

// Shift a parallel camera across a disk and offset the projection so the focal plane stays fixed.
function capture(view,o,width,height){
  const {renderer,scene,camera}=view;
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  const lens=camera.clone(),samples=o.blur?17:1;
  const distance=camera.position.distanceTo(view.controls.target);
  const focus=Math.max(lens.near,distance*o.focus/100);
  lens.aspect=width/height;
  lens.updateProjectionMatrix();
  ctx.globalCompositeOperation='lighter';
  ctx.globalAlpha=1/samples;
  for(let i=0;i<samples;i++){
    const radius=distance*o.blur*.002*Math.sqrt((i+.5)/samples);
    const x=radius*Math.cos(i*2.4),y=radius*Math.sin(i*2.4);
    lens.position.copy(camera.position);
    lens.translateX(x);lens.translateY(y);
    const m=lens.projectionMatrix.elements;
    m[8]=-x*m[0]/focus;m[9]=-y*m[5]/focus;
    lens.projectionMatrixInverse.copy(lens.projectionMatrix).invert();
    renderer.render(scene,lens);
    if(renderer.getContext().isContextLost()) throw Error('Graphics memory exhausted. Try a smaller image.');
    ctx.drawImage(renderer.domElement,0,0);
  }
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('PNG encoding failed.'))));
}

export async function renderOutput(view,film,dialog){
  if(!view?.modelRoot) throw Error('Build a scene first.');
  if(view.sculptStroke||view.weights||view.paint||view.retopo) throw Error('Finish active edits before rendering.');
  const {scene,renderer,camera,studio,modelRoot}=view;
  const o=settings(studio.options);
  const [w,h]=dimensions(film?512:o.size,camera.aspect);
  const timeline=view.describeAnimation();
  const count=film?frames(timeline.duration,o.fps):1;
  const encoder=film?new AnimationPNG(count,o.fps):null;
  const oldSize=renderer.getSize(new Vector2()),ratio=renderer.getPixelRatio();
  const background=scene.background,alpha=renderer.getClearAlpha();
  const hidden=[],outfits=[],poses=[];
  const loop=view.animationLoop;
  function hide(obj){
    if(obj.visible){hidden.push(obj);obj.visible=false;}
  }
  let cancelled=false;
  dialog.oncancel=dialog.querySelector('button').onclick=e=>{e.preventDefault();cancelled=true;};
  dialog.showModal();
  try{
    view.renderingFilm=true;
    studio.skin.sync(modelRoot,o.skin);
    if(timeline.playing) view.stopAnimation();
    for(const child of scene.children){
      if(child!==modelRoot&&!child.isLight&&child!==studio.floor) hide(child);
    }
    modelRoot.traverse(obj=>{
      if(obj.userData.componentOverlay&&!isFabric(obj)) hide(obj);
      const state=outfit(obj);
      if(film&&state) outfits.push([obj,state,saveDrape(obj,state)]);
      if(film) poses.push([obj,obj.position.clone(),obj.quaternion.clone(),obj.scale.clone(),obj.morphTargetInfluences?.slice()]);
    });
    if(o.alpha){hide(studio.floor);scene.background=null;renderer.setClearAlpha(0);}
    renderer.setDrawingBufferSize(w,h,1);
    let blob;
    for(let i=0;i<count;i++){
      dialog.querySelector('p').textContent='Rendering '+(i+1)+' / '+count+' · '+w+' × '+h;
      await new Promise(resolve=>requestAnimationFrame(resolve));
      if(cancelled||modelRoot!==view.modelRoot) throw Error('Render cancelled.');
      if(film){
        const steps=i&&outfits.length?Math.ceil(60/o.fps):1;
        for(let j=1;j<=steps;j++){
          view.applyAnimationPose((i-1+j/steps)/o.fps);
          for(const [mesh,state] of outfits){
            if(!i) reset(mesh,state);
            else advance(mesh,state,1/(o.fps*steps),true);
          }
        }
      }
      blob=await capture(view,o,w,h);
      if(cancelled) throw Error('Render cancelled.');
      if(film) encoder.add(new Uint8Array(await blob.arrayBuffer()));
    }
    return film?encoder.finish():blob;
  }finally{
    dialog.close();
    view.renderingFilm=false;
    renderer.setDrawingBufferSize(oldSize.x,oldSize.y,ratio);
    renderer.setClearAlpha(alpha);
    scene.background=background;
    for(const obj of hidden) obj.visible=true;
    if(film&&modelRoot===view.modelRoot){
      view.applyAnimationPose(timeline.currentTime);
      for(const [obj,pos,rot,scale,weights] of poses){
        obj.position.copy(pos);obj.quaternion.copy(rot);obj.scale.copy(scale);
        if(weights) obj.morphTargetInfluences=weights;
      }
      modelRoot.updateMatrixWorld(true);
      for(const [,,restore] of outfits) restore();
      view.selectionBox?.update();
      view.fabricFrame=null;
    }
    if(timeline.playing&&modelRoot===view.modelRoot) view.playAnimation(loop);
  }
}
