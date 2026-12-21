import {garment} from './garments.mjs';

// The wearer is the largest skin on the selected rig, so clothes, teeth or eyes may be selected too.
export function dress(view,options){
  const picked=view?.selectedObject;
  if(!picked?.isSkinnedMesh) throw Error('Select a rigged character first.');
  if(view.componentMode!=='object'||view.sculptMode||view.paint||view.weights||view.retopo||view.animationPlaying)
    throw Error('Stop playback and finish editing in Object mode first.');
  let body=picked;
  const worn=new Map();
  view.modelRoot.traverse(m=>{
    if(!m.isSkinnedMesh||m.skeleton.bones[0]!==picked.skeleton.bones[0]) return;
    if(m.userData.scultaGarment) worn.set(m.userData.scultaGarment.type,m);
    else if(body.userData.scultaGarment||m.geometry.index?.count>body.geometry.index?.count) body=m;
  });
  const mesh=garment(body,options),old=worn.get(options.type);
  if(old){
    old.userData.scultaGarment=mesh.userData.scultaGarment;
    view.swapSurfaces([{mesh:old,geometry:mesh.geometry,material:mesh.material}]);
  }else view.insertLibraryMesh(mesh);
  return {name:mesh.name,triangles:mesh.geometry.index.count/3,replaced:!!old};
}

export function bindGarments(getView,save){
  const el=key=>document.getElementById('garment-'+key),report=text=>el('report').textContent=text;
  el('damage').oninput=()=>el('damage').nextElementSibling.value=el('damage').value+'%';
  el('add').onclick=()=>{
    try{
      const r=dress(getView(),{type:el('type').value,damage:el('damage').valueAsNumber,color:el('color').value,seed:el('seed').valueAsNumber});
      report(r.name+(r.replaced?' replaced':' added')+' · '+r.triangles+' triangles. It follows the rig. Undo removes the last change.');
      save();
    }catch(error){report(error.message);}
  };
}
