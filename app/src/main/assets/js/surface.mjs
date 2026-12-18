import {PlaneGeometry,MeshStandardMaterial,DoubleSide,Mesh,Vector3} from '../vendor/three/build/three.module.js';

export const patch={type:'NURBS',steps:24,points:Array.from({length:16},(_,i)=>{
  const x=i%4-1.5,z=Math.floor(i/4)-1.5;
  return [x,Math.abs(x)+Math.abs(z)===1?1:0,z,1];
})};

// Cox–de Boor basis for a clamped uniform cubic knot vector.
function basis(n,t){
  if(t===1) return Array.from({length:n},(_,i)=>Number(i===n-1));
  const knots=Array.from({length:n+4},(_,i)=>Math.min(1,Math.max(0,(i-3)/(n-3))));
  let a=knots.slice(1).map((end,i)=>Number(t>=knots[i]&&t<end));
  for(let d=1;d<=3;d++){
    a=a.slice(1).map((_,i)=>{
      const left=knots[i+d]-knots[i],right=knots[i+d+1]-knots[i+1];
      return (left?(t-knots[i])*a[i]/left:0)+(right?(knots[i+d+1]-t)*a[i+1]/right:0);
    });
  }
  return a;
}

export function surface({type,steps,points}){
  const n=Math.sqrt(points?.length);
  if(!Array.isArray(points)||!Number.isInteger(n)||n<4||n>10||!['Bezier','NURBS'].includes(type)||
     (type==='Bezier'&&n!==4)) throw Error('Use 16 points for Bézier or a square grid of 4–10 points per side for NURBS.');
  if(!Number.isInteger(steps)||steps<2||steps>128) throw Error('Choose 2–128 segments.');
  for(const p of points){
    if(!Array.isArray(p)||p.length!==4||p.some(x=>!Number.isFinite(x)||Math.abs(x)>10000)||p[3]<.001||
       (type==='Bezier'&&p[3]!==1)) throw Error('Use [x,y,z,weight] with positive weights (1 for Bézier).');
  }
  const rows=Array.from({length:steps+1},(_,i)=>basis(n,i/steps));
  const geometry=new PlaneGeometry(1,1,steps,steps),pos=geometry.attributes.position;
  let index=0;
  for(const v of rows) for(const u of rows){
    let x=0,y=0,z=0,w=0;
    for(let i=0;i<points.length;i++){
      const p=points[i],b=u[i%n]*v[Math.floor(i/n)]*p[3];
      x+=b*p[0];y+=b*p[1];z+=b*p[2];w+=b;
    }
    pos.setXYZ(index++,x/w,y/w,z/w);
  }
  geometry.computeVertexNormals();
  if(geometry.attributes.normal.array.every(x=>x===0)){geometry.dispose();throw Error('Surface has no area.');}
  const mesh=new Mesh(geometry,new MeshStandardMaterial({color:0x60bcac,side:DoubleSide}));
  mesh.name='Surface';
  mesh.userData.scultaSurface={type,steps,points};
  return mesh;
}

// Calculate the new pose without touching scene state until validation succeeds.
export function precision(mesh,op,axis,pivot,value,pivotAxis=axis){
  if(!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||!Number.isFinite(value)||
    ![0,1,2].includes(pivotAxis)||![0,1,2].includes(axis)||!['min','center','max'].includes(pivot)) throw Error('Select a static mesh and enter a finite value.');
  const position=mesh.position.clone(),scale=mesh.scale.clone(),rotation=mesh.quaternion.clone();
  mesh.geometry.computeBoundingBox();
  const box=mesh.geometry.boundingBox;
  const anchor=box.getCenter(new Vector3());
  if(pivot!=='center') anchor.setComponent(pivotAxis,box[pivot].getComponent(pivotAxis));
  const offset=()=>anchor.clone().multiply(scale).applyQuaternion(rotation);
  const old=offset();
  if(['size','uniform','volume'].includes(op)){
    const length=box.getSize(new Vector3()).getComponent(axis);
    if(!(length>0&&value>0)) throw Error('Both current and requested sizes must be positive.');
    const ratio=value/(length*Math.abs(scale.getComponent(axis)));
    for(let i=0;i<3;i++){
      const factor=i===axis||op==='uniform'?ratio:op==='volume'?1/Math.sqrt(ratio):1;
      scale.setComponent(i,scale.getComponent(i)*factor);
    }
    if(scale.toArray().some(x=>!Math.fround(x))) throw Error('Dimension out of range.');
    position.add(old).sub(offset());
  }else if(op==='rotate'){
    rotation.multiply(rotation.clone().setFromAxisAngle(new Vector3().setComponent(axis,1),value*Math.PI/180));
    position.add(old).sub(offset());
  }else if(op==='snap'||op==='align'){
    const current=position.getComponent(axis)+old.getComponent(axis);
    if(op==='snap'&&value<=0) throw Error('Grid interval must be positive.');
    position.setComponent(axis,(op==='snap'?Math.round(current/value)*value:value)-old.getComponent(axis));
  }else throw Error('Unknown precision edit.');
  if([...position,...scale,...rotation].some(v=>!Number.isFinite(Math.fround(v)))) throw Error('Transform out of range.');
  return {position,scale,rotation};
}

export function bindSurface(getView,create,checkpoint,busy){
  const el=id=>document.getElementById('patch-'+id);
  const report=text=>el('status').textContent=text;
  const action=(id,fn)=>el(id).onclick=async()=>{
    if(busy()) return;
    try{await fn();}catch(e){report(e.message);}
  };
  function load(spec){
    if(!spec) throw Error('Select a generated surface first.');
    el('points').value='[\n'+spec.points.map(p=>JSON.stringify(p)).join(',\n')+'\n]';
    el('type').value=spec.type;
    el('steps').value=spec.steps;
  }
  function read(){
    return surface({points:JSON.parse(el('points').value),steps:el('steps').valueAsNumber,type:el('type').value});
  }
  function selected(){
    const v=getView();
    if(!v?.modelRoot||v.componentMode!=='object'||v.animationPlaying||v.paint||v.weights||v.sculptMode||v.retopo)
      throw Error('Open a scene, pause playback and use Object mode.');
    return v;
  }
  load(patch);
  action('reset',()=>load(patch));
  action('read',()=>load(selected().selectedObject?.userData.scultaSurface));
  action('create',async()=>{
    const m=read();
    try{if(await create(m)) report('Created a new surface scene.');}
    finally{m.geometry.dispose();m.material.dispose();}
  });
  action('insert',()=>{
    const v=selected(),m=read();
    m.name='Surface_'+m.uuid.slice(0,8);
    v.insertLibraryMesh(m);
    checkpoint();report('Surface inserted. Move it or undo the insertion.');
  });
  action('apply',()=>{
    const v=selected(),m=v.selectedObject;
    const next=precision(m,el('operation').value,Number(el('axis').value),el('pivot').value,el('value').valueAsNumber,el('face').value==='auto'?undefined:Number(el('face').value));
    v.recordEditHistory(m,'object');
    m.position.copy(next.position);m.scale.copy(next.scale);m.quaternion.copy(next.rotation);
    m.updateMatrixWorld(true);v.selectionBox?.update();v.hasEdits=true;
    v.onEditChange(v.describeEditState());checkpoint();
    const size=m.geometry.boundingBox.getSize(new Vector3()).multiply(m.scale);
    report('Local dimensions · '+size.toArray().map(x=>Number(Math.abs(x).toPrecision(6))).join(' × '));
  });
}
