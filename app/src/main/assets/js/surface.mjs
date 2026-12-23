import {solve,solid,example} from './sketch.mjs';
import {PlaneGeometry,MeshStandardMaterial,DoubleSide,Mesh,Vector3} from '../vendor/three/build/three.module.js';

export const patch={type:'NURBS',steps:24,points:Array.from({length:16},(_,i)=>{
  const x=i%4-1.5,z=Math.floor(i/4)-1.5;
  return [x,Math.abs(x)+Math.abs(z)===1?1:0,z,1];
})};

// Cox–de Boor basis for a clamped uniform cubic knot vector.
function basis(n,t,custom){
  if(t===1) return Array.from({length:n},(_,i)=>Number(i===n-1));
  const knots=custom??Array.from({length:n+4},(_,i)=>Math.min(1,Math.max(0,(i-3)/(n-3))));
  let a=knots.slice(1).map((end,i)=>Number(t>=knots[i]&&t<end));
  for(let d=1;d<=3;d++){
    a=a.slice(1).map((_,i)=>{
      const left=knots[i+d]-knots[i],right=knots[i+d+1]-knots[i+1];
      return (left?(t-knots[i])*a[i]/left:0)+(right?(knots[i+d+1]-t)*a[i+1]/right:0);
    });
  }
  return a;
}

export function surface({type,steps,points,trim=[0,1,0,1],knotsU,knotsV,extend=false}){
  const n=Math.sqrt(points?.length);
  if(!Array.isArray(points)||!Number.isInteger(n)||n<4||n>10||!['Bezier','NURBS'].includes(type)||
     (type==='Bezier'&&n!==4)) throw Error('Use 16 points for Bézier or a square grid of 4–10 points per side for NURBS.');
  if(!Number.isInteger(steps)||steps<2||steps>128) throw Error('Choose 2–128 segments.');
  for(const p of points){
    if(!Array.isArray(p)||p.length!==4||p.some(x=>!Number.isFinite(x)||Math.abs(x)>10000)||p[3]<.001||
       (type==='Bezier'&&p[3]!==1)) throw Error('Use [x,y,z,weight] with positive weights (1 for Bézier).');
  }
  if(!Array.isArray(trim)||trim.length!==4||!trim.every(t=>Number.isFinite(t)&&t>=0&&t<=1)||
    trim[0]>=trim[1]||trim[2]>=trim[3]||typeof extend!=='boolean') throw Error('Use increasing U and V bounds in [0,1].');
  for(const k of [knotsU,knotsV]){
    if(k==null) continue;
    if(type!=='NURBS'||!Array.isArray(k)||k.length!==n+4||k.some((x,i)=>!Number.isFinite(x)||
      (i<4?x!==0:i>=n?x!==1:x<=0||x>=1||x<k[i-1]||x===k[i-3]))) throw Error('Use clamped cubic knots with four zeros and four ones.');
  }
  const [u0,u1,v0,v1]=trim;
  const cols=steps*(extend?2:1);
  const geometry=new PlaneGeometry(1,1,cols,steps),pos=geometry.attributes.position;
  const rows=Array.from({length:steps+1},(_,i)=>basis(n,u0+(u1-u0)*i/steps,knotsU));
  function sample(u,v){
    let x=0,y=0,z=0,w=0;
    for(let i=0;i<points.length;i++){
      const p=points[i],b=u[i%n]*v[Math.floor(i/n)]*p[3];
      x+=b*p[0];y+=b*p[1];z+=b*p[2];w+=b;
    }
    return new Vector3(x/w,y/w,z/w);
  }
  let index=0;
  for(let j=0;j<=steps;j++){
    const v=basis(n,v0+(v1-v0)*j/steps,knotsV);
    for(const u of rows) sample(u,v).toArray(pos.array,index++*3);
    if(extend){
      const end=sample(rows[steps],v);
      const tangent=end.clone().sub(sample(basis(n,u1-(u1-u0)*1e-6,knotsU),v)).multiplyScalar(1e6);
      for(let k=1;k<=steps;k++) end.clone().addScaledVector(tangent,k/steps).toArray(pos.array,index++*3);
    }
  }
  geometry.computeVertexNormals();
  if(geometry.attributes.normal.array.every(x=>x===0)){geometry.dispose();throw Error('Surface has no area.');}
  const mesh=new Mesh(geometry,new MeshStandardMaterial({color:0x60bcac,side:DoubleSide}));
  mesh.name='Surface';
  mesh.userData.scultaSurface={type,steps,points,trim,knotsU,knotsV,extend};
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
    el('domain').value=JSON.stringify({trim:spec.trim??[0,1,0,1],knotsU:spec.knotsU??null,knotsV:spec.knotsV??null});
    el('extend').checked=!!spec.extend;
    el('type').value=spec.type;
    el('steps').value=spec.steps;
  }
  function read(){
    return surface({...JSON.parse(el('domain').value),extend:el('extend').checked,points:JSON.parse(el('points').value),steps:el('steps').valueAsNumber,type:el('type').value});
  }
  function selected(){
    const v=getView();
    if(!v?.modelRoot||v.componentMode!=='object'||v.animationPlaying||v.paint||v.weights||v.sculptMode||v.retopo)
      throw Error('Open a scene, pause playback and use Object mode.');
    return v;
  }
  load(patch);
  const sketch=()=>JSON.parse(el('sketch').value);
  el('sketch').value=JSON.stringify(example,null,2);
  action('solve',()=>{
    const input=sketch();
    el('sketch').value=JSON.stringify({...input,points:solve(input)},null,2);
    report('Dimensions solved.');
  });
  action('extrude',()=>{
    const v=selected(),m=solid(sketch());
    v.insertLibraryMesh(m);checkpoint();report('Sketch extruded.');
  });
  action('restore',()=>{
    const spec=selected().selectedObject?.userData.scultaSketch;
    if(!spec) throw Error('Select an extruded sketch.');
    el('sketch').value=JSON.stringify(spec,null,2);
    report('Sketch restored.');
  });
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
    v.commitPose(m,()=>{
      m.position.copy(next.position);m.scale.copy(next.scale);m.quaternion.copy(next.rotation);
    });
    m.updateMatrixWorld(true);v.selectionBox?.update();v.hasEdits=true;
    v.onEditChange(v.describeEditState());checkpoint();
    const size=m.geometry.boundingBox.getSize(new Vector3()).multiply(m.scale);
    report('Local dimensions · '+size.toArray().map(x=>Number(Math.abs(x).toPrecision(6))).join(' × '));
  });
}
