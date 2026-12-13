import {stamp} from './history.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {bytesToBase64} from './core.mjs';
import {cages,inspect,edit,trace,obj} from './retopo.mjs';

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

export function bindCage(getViewport,notify,checkpoint) {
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
    let moving=false, auto=false;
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
      mesh.layers.mask=layers;
      dispose();
      overlay.removeFromParent();
      if(undo.length||redo.length) view.closedCage=view.retopo;
      view.retopo=null;
      view.onHistoryChange?.();
      el('panel').hidden=true;
      el('toggle').textContent='Build cage';
      el('panel').onclick=el('panel').onchange=null;
    }
    function draw() {
      dispose();
      mesh.layers.mask=el('source').checked?layers:0;
      overlay.visible=el('show').checked;
      sync();
      button('move').textContent=moving?'Tap surface · Cancel':'Move point';
      button('quad').textContent=auto?'Auto quad · On':'Auto quad · Off';
      const info=inspect(cage);
      const options={depthTest:!el('through').checked,depthWrite:false,transparent:true};
      const positions=list=>new T.BufferGeometry().setFromPoints(list.map(i=>new T.Vector3(...cage.points[i])));
      const lines=new T.LineSegments(positions(info.lines.flat()),new T.LineBasicMaterial({...options,color:0x20ffda}));
      lines.renderOrder=100;
      overlay.add(lines);
      const selected=new Set(ids);
      for(const active of [false,true]) {
        const list=cage.points.map((_,i)=>i).filter(i=>selected.has(i)===active);
        const dots=new T.Points(positions(list),new T.PointsMaterial({...options,color:active?0xffaa22:0x20ffda,size:active?16:12,sizeAttenuation:false}));
        dots.renderOrder=active?102:101;
        overlay.add(dots);
      }
      el('report').textContent=[ids.length+' selected',cage.points.length+' points',info.lines.length+' edges',
        info.quads+'/'+cage.faces.length+' quads',info.poles+' poles',info.stretched+' stretched',
        info.winding+' winding conflicts',info.asymmetric+' unmatched X',info.density.toPrecision(3)+' faces/unit²'].join(' · ');
      for(const [name,stack] of [['undo',undo],['redo',redo]])
        el('panel').querySelector('[data-cage='+name+']').disabled=!stack.length;
    }
    function commit(next,selection=[],history=true) {
      inspect(next);
      if(history) { view.recordAction(cage); undo.push(cage); if(undo.length>30) undo.shift(); redo.length=0; }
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
    function tap(pointer,rect) {
      if(!el('show').checked) return notify('Show the cage to edit it.',true);
      try {
        const hit=view.raycaster.intersectObject(mesh,false)[0];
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
    el('panel').onchange=draw;
    el('panel').onclick=event=>{
      const action=event.target.dataset.cage;
      if(!action) return;
      try {
        if(action==='move') {
          if(ids.length!==1) throw Error('Select one point to move.');
          moving=!moving;
          return draw();
        }
        moving=false;
        if(action==='quad') auto=!auto;
        else if(action==='clear') ids=[];
        else if(['loop','ring'].includes(action)) ids=trace(cage,ids,action);
        else if(action==='export') {
          if(!cage.points.length) throw Error('Add cage points first.');
          window.NativeBridge.saveExport('cage.obj','text/plain',bytesToBase64(new TextEncoder().encode(obj(cage))));
        } else if(action==='undo'||action==='redo') {
          return view.stepHistory(action,'cage');
        } else {
          const snap=['wrap','slide','relax'].includes(action)?projector(mesh.geometry,ids.length||cage.points.length):undefined;
          return commit(edit(cage,action,ids,snap));
        }
        draw();
      } catch(error) { notify(error.message,true); }
    };
    view.retopo={tap,close,sync,mesh,
      valid:()=>mesh.geometry===geometry && view.modelRoot?.getObjectById(mesh.id)===mesh,
      history:{scope:'cage',undo,redo,apply:replay}};
    draw();
  };
}
