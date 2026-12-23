import {recipe,recipeHistory} from './character-recipe.mjs';
import { bindOriginalGroom } from './original-groom-editor.mjs';
import { BUILDS, FACE_GROUPS, humanMarks, loadHuman, prepareHuman } from './human.mjs';
import { anatomyGuide, BODY_TYPES } from './anatomy.mjs';
import { compareLighting, skinMaterial } from './character-materials.mjs';
import { CONTROLS, fromSpec, toSpec, words } from './person-controls.mjs';
import { CATALOGUE } from './human-catalogue.mjs';
import { PEOPLE, randomPerson } from './people.mjs';
import { combPanel, personPreview } from './person-preview.mjs';

const el=id=>document.getElementById('original-'+id);
const axes=['x','y','z'];
const svg=(name,attributes)=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [k,v] of Object.entries(attributes))node.setAttribute(k,v);
  return node;
};

// Inputs from the control table. Every input is named after its table entry.
function drawControls(){
  const panel=el('character'),inputs={};
  for(const group of Object.keys(FACE_GROUPS)){
    const box=document.createElement('details'),title=document.createElement('summary'),body=document.createElement('div');
    title.textContent=group;body.dataset.controls='face:'+group;box.append(title,body);el('face-controls').append(box);
  }
  for(const c of CONTROLS){
    const label=document.createElement('label'),input=document.createElement(c.type==='select'?'select':'input');
    input.id='original-'+c.id;
    if(c.type==='select') input.append(...c.options.map(([value,text])=>new Option(text,value)));
    else{
      input.type=c.type;
      for(const k of ['min','max','step']) if(c[k]!==undefined) input[k]=c[k];
      if(c.type==='number'){input.required=true;input.inputMode='decimal';}
    }
    Object.assign(input.dataset,c.data);
    input.value=c.value;
    label.append(c.label+' ',input);
    if(c.type==='range') label.append(document.createElement('output'));
    panel.querySelector(`[data-controls="${c.section}"]`).append(label);
    inputs[c.id]=input;
  }
  return inputs;
}

export function bindOriginalCharacter(createScene, notify, selection=()=>null) {
  let preview, revision=0;
  const inputs=drawControls(),all=Object.values(inputs),body=inputs.body, diagram=el('rig-diagram'), status=el('rig-status');
  const groom=bindOriginalGroom(spec,()=>{clearPreview();remember();});
  const strokes=[],live=personPreview(el('live'),el('live-view'),el('live-status'),spec,combPanel(strokes,()=>{clearPreview();remember();}));
  const proportions=CONTROLS.filter(c=>c.section==='proportions').map(c=>inputs[c.id]);
  el('preset').append(...Object.keys(PEOPLE).map(name=>new Option(name,name)));
  function showLighting(){
    const rows=compareLighting({skin:skinMaterial({tone:inputs.skin.value})}).rows;
    el('lighting-list').replaceChildren(...rows.map(({setup,hex})=>{
      const li=document.createElement('li'),swatch=document.createElement('i');
      swatch.style.backgroundColor=hex;swatch.setAttribute('aria-hidden','true');
      li.append(swatch,words(setup)+' '+hex);
      return li;
    }));
  }
  // Show only what applies: lock settings without a hairstyle, cloth settings for worn pieces, tints for plain cloth.
  function sync(){
    for(const kind of ['top','bottom','dress','shoes','hat']){
      const id=inputs[kind].value;
      for(const k of ['color','loose','damage','dirt']) inputs[kind+'-'+k].parentElement.hidden=!id||k==='color'&&!CATALOGUE.find(i=>i.id===id)?.tint;
    }
    const mapped=inputs.surface.value!=='0',grown=mapped&&inputs.hair.value==='strands';
    el('strands').hidden=!grown;el('locks').hidden=Boolean(inputs.hair.value)&&(mapped||inputs.hair.value!=='strands');el('beard-panel').hidden=!mapped;
    const bearded=['beard','moustache','sideburns'].some(k=>inputs[k].valueAsNumber);
    for(const id of ['beard-length','beard-curl']) inputs[id].parentElement.hidden=!bearded;
    el('comb').hidden=!grown&&!(mapped&&bearded);
    el('atlas-row').hidden=mapped;
    for(const c of CONTROLS) if(['skin','eyes'].includes(c.section)&&!['surface','skin','base-layer','iris'].includes(c.id)) inputs[c.id].parentElement.hidden=!mapped;
    for(const id of ['figure','muscle','weight','age']) inputs[id].disabled=body.value==='child';
    showLighting();
  }

  const guidePanel=el('anatomy-guide'),guideDiagram=el('anatomy-diagram'),guideStatus=el('anatomy-status');
  async function showBodyGuide(){
    if(!guidePanel.open)return;
    try {
      await loadHuman();
      const input=inputs.height;
      if(!input.validity.valid)throw Error('Enter a valid height from 0.51 to 2.59 m.');
      const guide=anatomyGuide(humanMarks({...spec(),heightMeters:input.valueAsNumber}));
      const nodes=[svg('line',{x1:90,x2:90,y1:14,y2:268,stroke:'currentColor','stroke-opacity':'.38'})];
      let labelY=0;
      for(const {id,y,width} of guide.rows){
        const row=19+246*(1-y/guide.height), half=width?215*width/guide.height:64;
        nodes.push(svg('line',{x1:90-half,x2:90+half,y1:row,y2:row,stroke:'currentColor','stroke-width':2,'data-guide':id}));
        labelY=Math.max(row,labelY+13);
        nodes.push(svg('line',{x1:90+half,x2:173,y1:row,y2:labelY,stroke:'currentColor','stroke-opacity':'.27','stroke-dasharray':'3 3'}));
        const label=svg('text',{x:181,y:labelY+4});
        label.textContent=({eye:'Eye line',crotch:'Crotch',ground:'Ground'})[id]??words(id);
        nodes.push(label);
      }
      guideDiagram.replaceChildren(...nodes);
      guideDiagram.removeAttribute('hidden');
      guideStatus.textContent=guide.height.toFixed(2)+' m · '+guide.heads.toFixed(1)+' heads';
    }catch(e){
      guideDiagram.setAttribute('hidden','');guideDiagram.replaceChildren();guideStatus.textContent=e.message;
    }
  }
  guidePanel.addEventListener('toggle',showBodyGuide);
  function display(input){input.nextElementSibling.value=input.value+'%';}
  function clearPreview(){
    revision++;
    if(!preview&&!el('show-rig').disabled)return;
    preview=null;diagram.setAttribute('hidden','');el('rig-fields').disabled=true;
    status.textContent='Settings changed. Preview again before adjusting joints.';
  }
  function resetProportions(){
    const preset=BODY_TYPES[body.value];
    for(const input of proportions){input.value=preset[input.dataset.bodyProportion];display(input);}
    for(const name of ['muscle','weight']){inputs[name].value=Math.round(BUILDS[body.value][name]*100);display(inputs[name]);}
    groom.invalidate();changed();
  }
  function changed(){clearPreview();sync();showBodyGuide();live.refresh();}
  body.addEventListener('change',()=>{
    inputs.height.value=(1.75*BODY_TYPES[body.value].height/100).toFixed(2);
    resetProportions();
  });
  el('reset').onclick=resetProportions;
  // Guides are placed on the skull, so anything that moves the skull or regrows the locks clears their edits.
  const regrow=new Set(['main','proportions','shapes','ancestry','locks','seed']);
  for(const c of CONTROLS){
    const input=inputs[c.id];
    if(c.type==='range') display(input);
    if(c.id!=='body') input.addEventListener('input',()=>{
      if(c.type==='range') display(input);
      if(regrow.has(c.section)) groom.invalidate();
      // One garment covers the whole body, so it replaces the top and bottom.
      if(input.value) for(const id of {dress:['top','bottom'],top:['dress'],bottom:['dress']}[c.id]??[]) inputs[id].value='';
      changed();
    });
  }
  const values=()=>Object.fromEntries(CONTROLS.map(c=>[c.id,['range','number'].includes(c.type)?inputs[c.id].valueAsNumber:inputs[c.id].value]));
  function spec(){
    const bad=CONTROLS.map(c=>inputs[c.id]).find(input=>input.type==='number'&&(!input.validity.valid||!Number.isFinite(input.valueAsNumber)));
    if(bad){bad.reportValidity();return null;}
    const s=toSpec(values());
    if(s.groom&&strokes.length) s.groom.strokes=structuredClone(strokes);
    s.hair.edits=structuredClone(groom.edits);s.skinAtlas=!s.surface&&el('atlas').checked;
    return s;
  }
  const current=()=>recipe(spec(),el('motion').value);
  const history=recipeHistory(current());
  function buttons(){
    el('undo').disabled=!history.canUndo;
    el('redo').disabled=!history.canRedo;
  }
  function remember(){
    if(CONTROLS.some(c=>c.type==='number'&&(!inputs[c.id].validity.valid||inputs[c.id].value==='')))return;
    history.push(current());buttons();
  }
  function apply(saved){
    if(!saved)return;
    const {spec:s,motion}=saved,next=fromSpec(s);
    // Check the entire imported draft before mutating controls or guide edits.
    for(const c of CONTROLS){
      const input=inputs[c.id],check=input.cloneNode(true),value=c.type==='color'?String(next[c.id]).toLowerCase():next[c.id];
      check.value=value;
      if(check.value!==String(value)||!check.validity.valid)throw Error('These settings do not match the current generator.');
    }
    groom.invalidate();
    strokes.splice(0,strokes.length,...structuredClone(s.groom?.strokes??[]));
    for(const c of CONTROLS){inputs[c.id].value=next[c.id];if(c.type==='range')display(inputs[c.id]);}
    el('motion').value=motion;el('atlas').checked=s.skinAtlas===true||Boolean(s.surface);
    // Guide edits from the older hair cannot be mapped onto the sculpted locks.
    if(s.base==='human')groom.edits.push(...s.hair.edits??[]);
    changed();buttons();
    el('recipe-status').textContent='Settings restored. Create a character to use them.';
  }
  for(const input of [...all,el('motion'),el('atlas')])input.addEventListener('change',remember);
  el('reset').addEventListener('click',remember);
  el('undo').onclick=()=>apply(history.undo());
  el('redo').onclick=()=>apply(history.redo());
  const start=(s,text)=>{apply(recipe({...s,hair:{edits:[],...s.hair}},el('motion').value));remember();el('recipe-status').textContent=text;};
  el('preset').onchange=()=>{const name=el('preset').value;if(name) start(PEOPLE[name],name+' loaded. Change anything, then create.');el('preset').value='';};
  el('random').onclick=()=>{
    const seed=inputs.seed.validity.valid?(inputs.seed.valueAsNumber+1)%4294967296:1;
    start(randomPerson(seed),'Random person '+seed+'. Tap again for another, or use the same seed to get this one back.');
  };
  el('recall').onclick=()=>{
    try{
      const saved=selection()?.userData?.scultaRecipe;
      if(saved?.version!==1||!saved.spec?.hair)throw Error('Choose a body created with saved generator settings.');
      apply(recipe(saved.spec,saved.motion));remember();
    }catch(error){el('recipe-status').textContent=error.message;}
  };
  sync();buttons();

  function updateJointFields(){
    if(!preview)return;
    const values=preview.draft.joints[el('joint').value];
    axes.forEach((axis,i)=>{el('joint-'+axis).value=Number(values[i].toFixed(4));});
  }
  function show(){
    const {draft,api}=preview;
    const joints=Object.values(draft.joints), extent=Math.max(...joints.map(p=>Math.abs(p[0])),.2);
    const high=Math.max(...joints.map(p=>p[1]),.2),scale=Math.min(166/extent,196/high);
    const xy=p=>[210+p[0]*scale,209-p[1]*scale];
    const nodes=api.previewSkeleton(draft.joints).map(({from,to})=>{
      const [x1,y1]=xy(from),[x2,y2]=xy(to);
      return svg('line',{x1,y1,x2,y2,stroke:'currentColor','stroke-width':2});
    });
    const selected=el('joint').value;
    for(const [name,p] of Object.entries(draft.joints)){
      const [cx,cy]=xy(p);
      nodes.push(svg('circle',{cx,cy,r:name===selected?5:3,fill:name===selected?'#ffb574':'currentColor'}));
    }
    diagram.replaceChildren(...nodes);
    diagram.removeAttribute('hidden');
    const bad=api.validateSkeleton(draft.joints,draft.positions);
    status.textContent=bad[0]??(joints.length+' joints · ready to bind');
  }

  el('show-rig').onclick=async()=>{
    const options=spec();
    if(!options)return;
    const button=el('show-rig'),requested=revision;button.disabled=true;
    try {
      const [workflow,api]=await Promise.all([import('./character-workflow.mjs'),import('./autorig.mjs'),prepareHuman(options)]);
      if(requested!==revision) return;
      const character=workflow.createCharacter(options);
      const draft=api.startRigSession(character.meshes[0].positions);
      draft.joints=structuredClone(character.fitted.joints);
      preview={draft,api,key:JSON.stringify(options)};
      el('joint').replaceChildren(...Object.keys(draft.joints).map(id=>new Option(id,id)));
      el('rig-fields').disabled=false;
      updateJointFields();
      show();
    }catch(e){if(requested===revision)status.textContent=e.message;}
    finally{button.disabled=false;}
  };
  el('joint').onchange=()=>{updateJointFields();if(preview)show();};
  el('apply-joint').onclick=()=>{
    if(!preview)return;
    try {
      preview.api.moveJoint(preview.draft,el('joint').value,axes.map(axis=>el('joint-'+axis).valueAsNumber),
        {mirror:el('joint-mirror').checked});
      show();
    }catch(e){status.textContent=e.message;}
  };
  el('create').onclick=async()=>{
    const button=el('create'),options=spec(),preset=el('motion').value;
    if(!options)return;
    button.disabled=true;
    try {
      const [{animateCharacter,createCharacter,rigCharacter},{buildCharacterExport},{humanTextures}]=await Promise.all([
        import('./character-workflow.mjs'),import('./character-workflow-export.mjs'),import('./human-skin.mjs'),prepareHuman(options)]);
      const joints=preview?.key===JSON.stringify(options)?preview.draft.joints:undefined;
      const character=animateCharacter(rigCharacter(createCharacter(options),{joints}),{preset});
      button.textContent='Mixing skin and cloth…';
      const {root,clips}=buildCharacterExport(character,await humanTextures(character.spec,character.meshes));
      root.getObjectByName('Body').userData.scultaRecipe=recipe(options,preset);
      await createScene(root,undefined,clips);
    }catch(e){notify(e.message,true);}
    finally{button.disabled=false;button.textContent='Create rigged character';}
  };
}
