import {starter,inspectR15,markers,locate} from './r15.mjs';
import {blocky,blockyStyles,blockyColors} from './blocky.mjs';

export function disposeStarter(root){
  root.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});
}

export function bindR15(getView,create,save){
  const el=k=>document.getElementById('r15-'+k);
  const report=text=>el('report').textContent=text;
  for(const {name} of markers) el('marker').add(new Option(name,name));
  el('scale').oninput=()=>el('scale').nextElementSibling.value=el('scale').value+'%';
  function styleColors(){
    const style=blockyStyles[el('kind').value];
    el('colors').hidden=!style;
    if(style) for(const key of blockyColors) el(key).value=style.colors[key];
  }
  el('kind').onchange=styleColors;
  styleColors();
  function check(){
    const root=getView()?.modelRoot;
    if(!root) throw Error('Create or import a scene first.');
    const r=inspectR15(root);
    report([r.parts+'/15 parts · '+r.attachments+'/19 markers · '+r.height.toFixed(2)+' studs at 0.28 m/stud',
      ...r.errors.length?r.errors:['No structural issues found in the I-pose checks.'],
      'Missing or inactive facial poses ('+r.missing.length+'/17) · '+(r.missing.join(', ')||'none'),
      r.outerCages+' outer cages detected. Check cage fit, facial motion and import in Studio.'].join('\n'));
  }
  function action(id,fn){
    el(id).onclick=async()=>{
      try{await fn();}catch(error){report(error.message);}
    };
  }
  action('create',async()=>{
    const kind=el('kind').value,scale=el('scale').valueAsNumber;
    const {root,animation}=Object.hasOwn(blockyStyles,kind)?
      blocky({style:kind,scale,...Object.fromEntries(blockyColors.map(key=>[key,el(key).value]))}):starter(kind,scale);
    try{
      if(await create(root,animation)) check();
    }finally{
      disposeStarter(root);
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
