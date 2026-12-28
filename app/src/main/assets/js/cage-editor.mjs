import {projectMaterialIds} from './project-material-groups.mjs';
import {regions} from './regions.mjs';
import {generate,paintBand,bend,scanStress,captureGuidedGeometry} from './guided.mjs';
import {stamp,evictUndo} from './history.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {bytesToBase64} from './core.mjs';
import {rigJoints} from './joint-loops.mjs';
import {cages,inspect,edit,trace,obj,quadPanels,cageTriangles,pairSourceTriangles,insertQuadLoop} from './retopo.mjs';

const el=id=>document.getElementById('cage-'+id);

// Project in mesh-local coordinates without allocating a triangle per face.
function projector(geometry,count) {
  const {index,attributes:{position}}=geometry;
  const total=index?.count??position.count;
  if (total*count>15000000) throw Error('Select fewer points to project at once.');
  const triangle=new T.Triangle(), tmp=new T.Vector3();
  const read=(v,i)=>v.fromBufferAttribute(position,index?index.getX(i):i);
  return point=>{
    const p=new T.Vector3(...point), best=p.clone();
    let distance=Infinity;
    for(let i=0;i<total;i+=3) {
      read(triangle.a,i); read(triangle.b,i+1); read(triangle.c,i+2);
      triangle.closestPointToPoint(p,tmp);
      const d=p.distanceToSquared(tmp);
      if(d<distance) { distance=d; best.copy(tmp); }
    }
    return best.toArray();
  };
}

export function bindCage(getViewport,notify,checkpoint,create) {
  el('toggle').onclick=()=>{
    const view=getViewport(), mesh=view?.selectedObject;
    view?.paint?.close();
    if(view?.retopo) return view.retopo.close();
    if(!mesh?.isMesh || mesh.isSkinnedMesh || view.sculptMode || view.componentMode!=='object')
      return notify('Exit Sculpt and select a static mesh in Object mode.',true);
    const overlay=new T.Group(), layers=mesh.layers.mask;
    overlay.matrixAutoUpdate=false;
    view.scene.add(overlay);
    let cage=cages.get(mesh)??{points:[],edges:[],faces:[]}, ids=[];
    const geometry=mesh.geometry;
    const previous=view.closedCage;
    const {undo,redo}=previous?.mesh===mesh && previous.valid() ? previous.history : {undo:[],redo:[]};
    view.closedCage=null;
    let moving=false, auto=false, preview=null, paired=null, guideJob=null,guideCleanup=null,guideLabel='',stressFrame=0;
    const axis=el('axis'),tool=el('tool'),bent=el('bent');
    axis.selectedIndex=cage.bands?.axis??1;
    tool.selectedIndex=0;
    bent.checked=false;
    const button=name=>el('panel').querySelector('[data-cage='+name+']');
    function sync() {
      mesh.updateWorldMatrix(true,false);
      if(!overlay.matrix.equals(mesh.matrixWorld)) {
        overlay.matrix.copy(mesh.matrixWorld);
        overlay.matrixWorldNeedsUpdate=true;
      }
    }
    el('panel').hidden=false;
    el('toggle').textContent='Finish cage';
    el('source').checked=el('show').checked=true;

    function dispose() {
      for(const child of overlay.children) { child.geometry.dispose(); child.material.dispose(); }
      overlay.clear();
    }
    function close() {
      stopGuide();
      if(stressFrame)cancelAnimationFrame(stressFrame);
      stressFrame=0;
      mesh.layers.mask=layers;
      dispose();
      overlay.removeFromParent();
      if(undo.length||redo.length) view.closedCage=view.retopo;
      view.retopo=null;
      view.onHistoryChange?.();
      el('panel').hidden=true;
      el('toggle').textContent='Build cage';
      el('panel').onclick=el('panel').onchange=el('panel').oninput=null;
    }
    function draw() {
      dispose();
      mesh.layers.mask=el('source').checked?layers:0;
      overlay.visible=el('show').checked;
      sync();
      button('move').textContent=moving?'Tap surface · Cancel':'Move point';
      button('insert-loop').disabled=!!preview||!!guideJob||bent.checked||ids.length!==2;
      button('reverse-face').disabled=!!preview||!!guideJob||bent.checked||![3,4].includes(ids.length);
      button('bridge-rows').disabled=!!preview||!!guideJob||bent.checked||ids.length<6||ids.length>64||ids.length%2!==0;
      el('loop-position').disabled=!!preview||!!guideJob||bent.checked;
      button('quad').textContent=auto?'Auto quad · On':'Auto quad · Off';
      const display=preview??cage;
      if(cage.bands) axis.selectedIndex=cage.bands.axis;
      axis.disabled=!!cage.bands||!!preview||!!guideJob;
      el('resolution').disabled=!!preview||!!guideJob;
      el('voxel-budget').disabled=el('voxel-density').disabled=!!preview||!!guideJob;
      for(const name of ['voxel-mirror','voxel-mirror-y','voxel-mirror-z'])el(name).disabled=!!preview||!!guideJob;
      el('voxel-relax').disabled=el('voxel-features').disabled=el('voxel-surface').disabled=!!preview||!!guideJob;
      tool.disabled=!!preview||bent.checked||!!guideJob;
      el('relax-passes').disabled=el('relax-pin-border').disabled=!!preview||bent.checked||!!guideJob;
      button('apply').disabled=!preview;
      button('cancel').disabled=!preview&&!guideJob;
      button('preview').disabled=!!guideJob;
      button('pair').disabled=!!guideJob||!!preview;
      el('joint-loops-row').hidden=!view.retopoRigSource(mesh);
      el('joint-loops').disabled=!!guideJob||!!preview;
      button('voxel').disabled=!!guideJob||!!preview;
      button('pair-textured').hidden=!paired;
      button('pair-textured').disabled=!paired;
      button('texture').hidden=!view.canProjectCageTexture(mesh);
      button('texture').disabled=!!guideJob||!!preview||!cage.faces.length;
      button('paint').hidden=!view.canProjectCagePaint(mesh);
      button('paint').disabled=!!guideJob||!!preview||!cage.faces.length;
      const copiedRig=button('insert-rig');
      copiedRig.hidden=!view.retopoRigSource(mesh);
      copiedRig.disabled=copiedRig.hidden||!!guideJob||!!preview||!cage.faces.length;
      const weights=cage.bands?.weights??Array(8).fill(0);
      el('density').textContent='−'+'XYZ'[axis.selectedIndex]+'  '+weights.map(w=>'▁▃▅█'[w]).join(' ')+'  +'+'XYZ'[axis.selectedIndex];
      if(tool.selectedIndex && !tool.disabled && cage.bands){
        if(!geometry.boundingBox) geometry.computeBoundingBox();
        const box=geometry.boundingBox;
        const i=axis.selectedIndex;
        const size=box.getSize(new T.Vector3());
        const span=size.getComponent(i);
        size.setComponent(i,span/8);
        weights.forEach((weight,j)=>{
          if(!weight) return;
          const slab=new T.Mesh(new T.BoxGeometry(...size.toArray()),
            new T.MeshBasicMaterial({color:0xffaa22,opacity:0.1*weight,transparent:true,depthWrite:false}));
          box.getCenter(slab.position).setComponent(i,box.min.getComponent(i)+span*(j+0.5)/8);
          overlay.add(slab);
        });
      }
      const info=inspect(display);
      button('scan-stress').disabled=!!guideJob||!info.lines.length;
      button('repair-winding').disabled=!!preview||!!guideJob||bent.checked||!info.winding||![3,4].includes(ids.length);
      const stress={mode:el('stress-mode').value,degrees:el('stress-angle').valueAsNumber};
      el('stress-mode').disabled=el('stress-angle').disabled=!bent.checked;
      el('stress-angle-value').textContent=stress.degrees+'°';
      const simulation=bent.checked?bend(display,geometry,axis.selectedIndex,stress):null;
      const points=simulation?.points??display.points;
      const summary=result=>Math.round(result.peak*100)+'% peak · '+result.hot.length+' red edges';
      el('strain').textContent=simulation?
        (preview?'Current: '+summary(bend(cage,geometry,axis.selectedIndex,stress))+' · Preview: ':'Current: ')+summary(simulation):'';
      const options={depthTest:!el('through').checked,depthWrite:false,transparent:true};
      const positions=list=>new T.BufferGeometry().setFromPoints(list.map(i=>new T.Vector3(...points[i])));
      const lines=new T.LineSegments(positions(info.lines.flat()),new T.LineBasicMaterial({...options,color:0x20ffda}));
      lines.renderOrder=100;
      overlay.add(lines);
      el('winding-hint').hidden=!info.windingEdges.length;
      if(info.windingEdges.length){
        const conflict=new T.LineSegments(positions(info.windingEdges.flat()),new T.LineBasicMaterial({...options,color:0xff66cc}));
        conflict.name='Retopology winding conflicts';
        conflict.renderOrder=104;
        overlay.add(conflict);
      }
      if(simulation){
        const hot=new T.LineSegments(positions(simulation.hot.flat()),new T.LineBasicMaterial({...options,color:0xff3636}));
        hot.renderOrder=103;
        overlay.add(hot);
      }
      const selected=new Set(preview?[]:ids),dense=display.points.length>400;
      for(const active of [false,true]) {
        const list=points.map((_,i)=>i).filter(i=>selected.has(i)===active);
        const dots=new T.Points(positions(list),new T.PointsMaterial({...options,color:active?0xffaa22:0x20ffda,size:dense?(active?10:3):(active?16:12),sizeAttenuation:false}));
        dots.renderOrder=active?102:101;
        overlay.add(dots);
      }
      el('report').textContent=[guideJob?guideLabel:preview?'Preview':ids.length+' selected',points.length+' points',info.lines.length+' edges',
        info.quads+'/'+display.faces.length+' quads',...(display.voxelDensity?['Auto used '+display.voxelDensity+' cells']:[]),
        info.poles+' poles',info.stretched+' stretched',info.winding+' winding conflicts',info.pinched.length+' pinched vertices',info.asymmetric+' unmatched X',info.density.toPrecision(3)+' faces/unit²'].join(' · ');
      for(const [name,stack] of [['undo',undo],['redo',redo]])
        el('panel').querySelector('[data-cage='+name+']').disabled=!stack.length;
    }
    function commit(next,selection=[],history=true) {
      inspect(next);
      preview=null;paired=null;
      if(view.retopo?.history.apply===replay) bent.checked=false;
      if(history) { view.recordAction(cage); undo.push(cage); if(undo.length>30) evictUndo(view,undo); redo.length=0; }
      cage=next;
      cages.set(mesh,cage);
      ids=selection;
      view.hasEdits=true;
      if(view.retopo?.history.apply===replay) draw();
      checkpoint();
    }
    function replay(direction) {
      moving=false;
      const [from,to]=direction==='undo'?[undo,redo]:[redo,undo];
      if (!from.length) return false;
      to.push(stamp(cage,from.at(-1)));
      commit(from.pop(),[],false);
      return true;
    }
    function stopGuide(abandoned=true){
      if(!guideJob)return;
      guideJob.terminate();
      guideJob=null;
      const cleanup=guideCleanup;guideCleanup=null;
      if(abandoned)cleanup?.();
    }
    const sameIds=(saved,live)=>live?.length===saved?.length&&(!saved||saved.every((id,i)=>id===live[i]));
    const sameFaceIds=saved=>sameIds(saved,regions.get(geometry)?.ids);
    function sameMaterialIds(saved){
      try{return sameIds(saved,projectMaterialIds(mesh));}catch{return false;}
    }
    function showPreview(result,sourceFaceIds,sourceMaterialIds){
      const {renderIndices,renderFaceIds,renderMaterialIds,relaxed,fittedFeatures,surfaceFitted,jointLoops,...cage}=result;
      inspect(cage);
      paired=renderIndices&&!mesh.morphTargetInfluences?.length
        ?{indices:renderIndices,renderFaceIds,renderMaterialIds,sourceFaceIds,sourceMaterialIds,
          position:geometry.attributes.position,index:geometry.index,
          pv:geometry.attributes.position.version,iv:geometry.index?.version}:null;
      preview=cage;
      moving=auto=false;
      tool.selectedIndex=0;
      el('show').checked=true;
      draw();
      if(jointLoops!==undefined)notify(jointLoops?'Closed loops added around '+jointLoops+' joints.':'No joint could get a closed loop; this is the plain pairing.');
      if(fittedFeatures!==undefined)notify(fittedFeatures?fittedFeatures+' feature vertices fitted.':'No safe feature fit; keeping the original voxel preview.');
      if(surfaceFitted!==undefined)notify(surfaceFitted?'Cage fitted closer to the source.':'No safe surface improvement; keeping the original cage.');
      if(relaxed===false)notify('No safe spacing improvement; keeping the original voxel preview.');
    }
    function requestPreview(resolution,strategy='guided'){
      const position=geometry.attributes.position,index=geometry.index;
      const count=index?.count??position.count;
      const keepRenderSeams=!!geometry.attributes.uv||!!geometry.attributes.uv1;
      const faceIds=strategy==='pairing'?regions.get(geometry)?.ids.slice():undefined;
      const materialIds=strategy==='pairing'?projectMaterialIds(mesh):undefined;
      const joints=strategy==='pairing'&&el('joint-loops').checked?rigJoints(view.retopoRigSource(mesh)?.[0]):[];
      if(strategy==='voxel'&&typeof Worker!=='function')throw Error('Voxel quads need workers in this WebView.');
      if(strategy!=='voxel'&&(count<24000||typeof Worker!=='function'))
        return showPreview(strategy==='pairing'?pairSourceTriangles(geometry,{keepRenderSeams,faceIds,materialIds,joints}):generate(geometry,axis.selectedIndex,cage.bands,resolution),faceIds,materialIds);
      if(strategy==='voxel'&&(count>30000||position.count>30000))throw Error('Voxel quads support a source with up to 10,000 triangles.');
      if(count>90000||position.count>90000)throw Error('Use a source with at most 30,000 triangles and 90,000 vertices.');
      const {positions,indices}=captureGuidedGeometry(geometry);
      return runCageWorker({positions,indices,axis:axis.selectedIndex,bands:cage.bands,resolution,strategy,keepRenderSeams,faceIds,materialIds,joints,
        voxelBudget:el('voxel-budget').valueAsNumber,
        voxelCells:el('voxel-density').value==='auto'?'auto':+el('voxel-density').value,voxelMirrorAxes:['x','y','z'].filter((axis,i)=>el(i?'voxel-mirror-'+axis:'voxel-mirror').checked),
        voxelRelax:el('voxel-relax').checked,voxelFeatureFit:el('voxel-features').checked,voxelSurfaceFit:el('voxel-surface').checked},
        indices?[positions.buffer,indices.buffer]:[positions.buffer],data=>showPreview(data.cage,faceIds,materialIds),
        ()=>strategy!=='pairing'||sameFaceIds(faceIds)&&sameMaterialIds(materialIds));
    }

    function runCageWorker(message,transfer,apply,stillCurrent=()=>true,onAbandon){
      const position=geometry.attributes.position,index=geometry.index;
      const revision=a=>a?.isInterleavedBufferAttribute?a.data.version:a?.version;
      const version=revision(position),indexVersion=revision(index),posArray=position.array,indexArray=index?.array;
      const worker=new Worker(new URL('./guided-quad-worker.mjs',import.meta.url),{type:'module'});
      guideJob=worker;guideCleanup=onAbandon;
      guideLabel=message.wrap?.action==='relax'?'Relaxing cage…':message.wrap?'Shrinkwrapping cage…':'Projecting quads…';
      const finish=({data})=>{
        if(guideJob!==worker)return;
        stopGuide(false);
        if(view.retopo?.mesh!==mesh||mesh.geometry!==geometry||geometry.attributes.position!==position||
           position.array!==posArray||revision(position)!==version||geometry.index!==index||index?.array!==indexArray||
           revision(index)!==indexVersion){onAbandon?.();return draw();}
        if(!stillCurrent()){onAbandon?.();draw();return notify('Source attributes changed. Project again.',true);}
        try{
          if(message.strategy==='voxel'&&data.cage?.faces?.length>message.voxelBudget)throw Error('Voxel quad budget exceeded.');
          if(data?.error)throw Error(data.error);
          apply(data);
        }catch(error){onAbandon?.();if(view.retopo?.mesh===mesh)draw();notify(error.message,true);}
      };
      worker.onmessage=event=>{
        if(guideJob!==worker)return;
        const progress=event.data?.progress;
        if(message.strategy==='voxel'&&message.voxelCells==='auto'&&progress?.stage==='voxel-grid'){
          const {cells,attempt,total}=progress;
          if([12,16,24,36,64].includes(cells)&&Number.isInteger(attempt)&&total===5&&attempt>=1&&attempt<=total)
            el('report').textContent='Testing '+cells+' cells ('+attempt+'/'+total+') · Current cage unchanged.';
          return;
        }
        finish(event);
      };
      worker.onerror=worker.onmessageerror=()=>finish({data:{error:'Could not finish the cage operation.'}});
      try{worker.postMessage(message,transfer);}
      catch(error){stopGuide();throw error;}
      draw();
    }

    function addProjectedCage(textured){
      if(typeof Worker!=='function')throw Error('Cage attribute projection needs workers in this WebView.');
      const target={positions:Float32Array.from(cage.points.flat()),indices:Uint32Array.from(quadPanels(cage))};
      const {payload,stillCurrent}=textured?view.captureQuadCageTexture(mesh,target):view.captureQuadCagePaint(mesh,target);
      const {source}=payload,buffers=[source.positions.buffer,source.indices.buffer,target.positions.buffer,target.indices.buffer];
      if(source.uv)buffers.push(source.uv.buffer);
      if(source.uvAlt)buffers.push(source.uvAlt.buffer);
      if(source.colors)buffers.push(source.colors.buffer);
      runCageWorker({texture:payload},buffers,data=>{
        const copy=view.makeProjectedQuadCage(mesh,data.texture,textured);
        close();
        view.insertLibraryMesh(copy);
        checkpoint();
        notify(textured?'Added quads with projected UVs and source attributes.':'Added quads with projected surface attributes.');
      },stillCurrent);
    }

    function tap(pointer,rect) {
      if(!el('show').checked) return notify('Show the cage to edit it.',true);
      try {
        const hit=view.raycaster.intersectObject(mesh,false)[0];
        if(guideJob||preview||bent.checked) throw Error('Finish preview and turn off bend to edit.');
        if(tool.selectedIndex){
          if(!hit) throw Error('Tap the visible source.');
          const i=axis.selectedIndex;
          geometry.computeBoundingBox();
          const box=geometry.boundingBox;
          const span=box.getSize(new T.Vector3()).getComponent(i);
          if(!span) throw Error('No extent along this axis.');
          const t=(mesh.worldToLocal(hit.point).getComponent(i)-box.min.getComponent(i))/span;
          const bands=paintBand(cage.bands,i,t,tool.selectedIndex===1?1:-1);
          if(bands.weights.every((w,j)=>w===(cage.bands?.weights[j]??0))) return;
          return commit({...cage,bands:bands.weights.some(Boolean)?bands:undefined},ids);
        }
        if(moving) {
          if(!hit) return notify('Tap the source to move the point.');
          moving=false;
          draw();
          return commit(edit(cage,'move',ids,()=>mesh.worldToLocal(hit.point).toArray()));
        }
        let nearest=-1, distance=16;
        cage.points.forEach((p,i)=>{
          const q=new T.Vector3(...p).applyMatrix4(mesh.matrixWorld);
          if(!el('through').checked && hit && q.distanceTo(view.camera.position)>hit.distance*1.02) return;
          q.project(view.camera);
          const d=Math.hypot((q.x-pointer.x)*rect.width/2,(q.y-pointer.y)*rect.height/2);
          if(Math.abs(q.z)<=1 && d<distance) { nearest=i; distance=d; }
        });
        if(nearest>=0) {
          ids=ids.includes(nearest)?ids.filter(i=>i!==nearest):[...ids,nearest];
          draw();
          if(auto && ids.length===4) commit(edit(cage,'face',ids));
          return;
        }
        if(!hit) return notify('Tap the visible source surface to place a point.');
        const p=mesh.worldToLocal(hit.point).toArray();
        commit({...cage,points:[...cage.points,p]},[...ids,cage.points.length]);
        if(auto && ids.length===4) commit(edit(cage,'face',ids));
      } catch(error) { notify(error.message,true); }
    }
    el('panel').oninput=event=>{
      if(event.target===el('stress-angle')&&bent.checked&&!stressFrame)
        stressFrame=requestAnimationFrame(()=>{stressFrame=0;draw();});
    };
    el('panel').onchange=event=>{
      if(stressFrame){cancelAnimationFrame(stressFrame);stressFrame=0;}
      for(const id of ['voxel-features','voxel-relax','voxel-surface'])if(event.target===el(id)&&event.target.checked)
        for(const other of ['voxel-features','voxel-relax','voxel-surface'])if(other!==id)el(other).checked=false;
      moving=false;
      draw();
    };
    el('panel').onclick=async event=>{
      const action=event.target.dataset.cage;
      if(!action) return;
      try {
        if(action==='scan-stress'&&!guideJob){
          const peak=scanStress(preview??cage,geometry,axis.selectedIndex);
          el('stress-mode').value=peak.mode;el('stress-angle').value=peak.degrees;
          bent.checked=true;moving=false;return draw();
        }
        if(action==='cancel'){stopGuide();preview=null;paired=null;bent.checked=false;return draw();}
        if(action==='pair-textured'&&paired){
          const {position,index,pv,iv,indices,renderFaceIds,renderMaterialIds,sourceFaceIds,sourceMaterialIds}=paired;
          if(!view.retopo?.valid()||geometry.attributes.position!==position||position.version!==pv||
             geometry.index!==index||index?.version!==iv)throw Error('Source geometry changed. Pair it again.');
          const changed=!sameFaceIds(sourceFaceIds)?'face sets':!sameMaterialIds(sourceMaterialIds)?'material groups':null;
          if(changed){paired=null;preview=null;draw();throw Error('Source '+changed+' changed. Pair it again.');}
          const copy=view.makePairedSurface(mesh,indices,renderFaceIds,renderMaterialIds);
          close();
          view.insertLibraryMesh(copy);
          checkpoint();
          notify('Added paired quads with the original material and UVs. Save a project to keep both meshes.');
          return;
        }
        if(action==='apply'&&preview) return commit(preview);
        if(action==='preview'&&!guideJob)return requestPreview(+el('resolution').value);
        if(action==='pair'&&!guideJob&&!preview)return requestPreview(+el('resolution').value,'pairing');
        if(action==='voxel'&&!guideJob&&!preview)return requestPreview(+el('resolution').value,'voxel');
        if(guideJob||preview||bent.checked)throw Error('Finish preview and turn off bend first.');
        if(action==='texture'||action==='paint')return addProjectedCage(action==='texture');
        if(action==='model'||action==='insert'||action==='insert-rig'){
          const indices=cageTriangles(cage);
          const geometry=new T.BufferGeometry();
          geometry.setAttribute('position',new T.Float32BufferAttribute(cage.points.flat(),3));
          geometry.setIndex(indices);
          geometry.computeVertexNormals();
          const withRig=action==='insert-rig';
          const base=withRig?new T.SkinnedMesh(geometry,new T.MeshStandardMaterial()):new T.Mesh(geometry,new T.MeshStandardMaterial());
          base.name=withRig?'QuadCage-rig':'QuadCage';
          if(cage.faces.every(face=>face.length===4))base.userData.scultaQuadPanels=true;
          if(action==='insert'||withRig){
            let disposed=false;
            const cleanup=()=>{if(!disposed&&!base.parent){disposed=true;geometry.dispose();base.material.dispose();}};
            const insert=prepareRig=>{
              view.placeRetopoCopy(mesh,base);
              const stem=base.name;
              for(let i=2;view.modelRoot.getObjectByName(base.name);i++)base.name=stem+'-'+i;
              if(withRig)view.animationObjectId(base,true);
              close();
              view.insertLibraryMesh(base,prepareRig);
              checkpoint();
              notify(withRig?'Added quads with copied weights and editable bone keys.':'Added quads beside the source. Save a project to keep both.');
            };
            try{
              if(withRig&&typeof Worker==='function'){
                const {payload,stillCurrent,finish}=view.captureRetopoRig(mesh,geometry),{source,target,normals}=payload;
                const buffers=[source.positions,source.indices,source.skinIndices,source.skinWeights,target,normals]
                  .filter(Boolean).map(data=>data.buffer);
                runCageWorker({skin:payload},buffers,data=>insert(finish(data.skin)),stillCurrent,cleanup);
              }else insert(withRig?view.prepareRetopoRig(mesh,geometry):undefined);
            }catch(error){cleanup();throw error;}
            return;
          }
          try{await create(base);}
          finally{geometry.dispose(); base.material.dispose();}
          return;
        }
        if(action==='resetBands') return commit({...cage,bands:undefined},ids);
        if(action==='move') {
          tool.selectedIndex=0;
          if(ids.length!==1) throw Error('Select one point to move.');
          moving=!moving;
          return draw();
        }
        moving=false;
        if(action==='quad') auto=!auto;
        else if(action==='clear') ids=[];
        else if(['loop','ring'].includes(action)) ids=trace(cage,ids,action);
        else if(action==='insert-loop'){
          const start=cage.points.length,next=insertQuadLoop(cage,ids,+el('loop-position').value);
          commit(next,Array.from({length:next.points.length-start},(_,i)=>start+i));
          return;
        }
        else if(action==='export') {
          if(!cage.points.length) throw Error('Add cage points first.');
          window.NativeBridge.saveExport('cage.obj','text/plain',bytesToBase64(new TextEncoder().encode(obj(cage))));
        } else if(action==='undo'||action==='redo') {
          return view.stepHistory(action,'cage');
        } else {
          const count=geometry.index?.count??geometry.attributes.position.count;
          const pinBoundary=action==='relax'&&el('relax-pin-border').checked,passes=action==='relax'?+el('relax-passes').value:1;
          const points=ids.length||cage.points.length;
          if(['wrap','relax'].includes(action)&&typeof Worker==='function'&&count*points*passes>500000){
            const {positions,indices}=captureGuidedGeometry(geometry),draft=cage;
            const transfer=[positions.buffer];if(indices)transfer.push(indices.buffer);
            return runCageWorker({wrap:{positions,indices,cage:draft,ids,action,pinBoundary,passes}},transfer,
              data=>commit(data.wrap.cage),()=>cage===draft);
          }
          const snap=['wrap','slide','relax'].includes(action)?projector(mesh.geometry,points*passes):undefined;
          return commit(edit(cage,action,ids,snap,{pinBoundary,passes}));
        }
        draw();
      } catch(error) { notify(error.message,true); }
    };
    view.retopo={tap,close,sync,mesh,gestureTool:()=>['cage-points','cage-add','cage-erase'][tool.selectedIndex]||'cage-points',
      valid:()=>mesh.geometry===geometry && view.modelRoot?.getObjectById(mesh.id)===mesh,
      history:{scope:'cage',undo,redo,apply:replay}};
    draw();
  };
}
