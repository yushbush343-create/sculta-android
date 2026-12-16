import {starter,inspectR15,markers,locate} from './r15.mjs';

export function bindR15(getView,create,save){
  const el=k=>document.getElementById('r15-'+k);
  const report=text=>el('report').textContent=text;
  for(const {name} of markers) el('marker').add(new Option(name,name));
  el('scale').oninput=()=>el('scale').nextElementSibling.value=el('scale').value+'%';
  function check(){
    const root=getView()?.modelRoot;
    if(!root) throw Error('Create or import a scene first.');
    const r=inspectR15(root);
    report([r.parts+'/15 parts · '+r.attachments+'/19 markers · '+r.height.toFixed(2)+' studs at 0.28 m/stud',
      ...r.errors.length?r.errors:['No structural issues found in the I-pose checks.'],
      'Facial pose names missing ('+r.missing.length+'/17) · '+(r.missing.join(', ')||'none'),
      'Pose names alone do not validate facial motion. Studio import and cage fit unverified. Starters have no cages.'].join('\n'));
  }
  function action(id,fn){
    el(id).onclick=async()=>{
      try{await fn();}catch(error){report(error.message);}
    };
  }
  action('create',async()=>{
    const {root,animation}=starter(el('kind').value,el('scale').valueAsNumber);
    try{
      if(await create(root,animation)) check();
    }finally{
      root.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});
    }
  });
  action('check',check);
  function select(obj){
    const v=getView();
    if(!obj||!v?.selectObject(obj.uuid)) throw Error('Object unavailable or locked.');
    report('Selected '+obj.name+'.');
  }
  action('rig',()=>select(getView()?.modelRoot?.getObjectByName('LowerTorso_Geo')));
  action('select',()=>select(locate(getView()?.modelRoot,el('marker').value).obj));
  action('align',()=>{
    const v=getView(),{obj,target}=locate(v?.modelRoot,el('marker').value);
    if(v.componentMode!=='object'||v.animationPlaying||v.sculptMode||v.weights||v.paint||v.retopo)
      throw Error('Stop playback and finish editing in Object mode first.');
    select(obj);
    const delta=target.sub(obj.position);
    if(delta.length()>1e-7){
      v.applyTransform({operation:'move',values:delta.toArray()});
      save();
    }
    report(obj.name+' aligned to the rest mesh.');
  });
}
