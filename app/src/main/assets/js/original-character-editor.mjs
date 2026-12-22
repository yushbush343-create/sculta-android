import {recipe,recipeHistory} from './character-recipe.mjs';
import { bindOriginalGroom } from './original-groom-editor.mjs';
import { BUILDS, humanMarks, loadHuman } from './human.mjs';
import { anatomyGuide, BODY_TYPES } from './anatomy.mjs';
import { FEATURES } from './facial.mjs';
import { compareLighting, skinMaterial, SKIN_TONES } from './character-materials.mjs';

const el=id=>document.getElementById('original-'+id);
const axes=['x','y','z'];
const labelOf=id=>id.replace(/[A-Z]/g,c=>' '+c.toLowerCase()).replace(/^./,c=>c.toUpperCase());
const svg=(name,attributes)=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [k,v] of Object.entries(attributes))node.setAttribute(k,v);
  return node;
};

export function bindOriginalCharacter(createScene, notify, selection=()=>null) {
  let preview, revision=0;
  const groom=bindOriginalGroom(spec,()=>{clearPreview();remember();});
  const body=el('body'), diagram=el('rig-diagram'), status=el('rig-status');
  const proportions=[...el('proportions').querySelectorAll('[data-body-proportion]')];
  const face=Object.keys(FEATURES).map(name=>{
    const label=document.createElement('label'),input=document.createElement('input'),out=document.createElement('output');
    input.type='range';input.min=-100;input.max=100;input.value=0;
    label.append(labelOf(name),input,out);
    el('face-controls').append(label);
    return [name,input];
  });
  for(const name of Object.keys(SKIN_TONES))el('skin').add(new Option(labelOf(name),name));
  el('skin').value='medium';
  function showLighting(){
    const rows=compareLighting({skin:skinMaterial({tone:el('skin').value})}).rows;
    el('lighting-list').replaceChildren(...rows.map(({setup,hex})=>{
      const li=document.createElement('li'),swatch=document.createElement('i');
      swatch.style.backgroundColor=hex;swatch.setAttribute('aria-hidden','true');
      li.append(swatch,labelOf(setup)+' '+hex);
      return li;
    }));
  }
  el('skin').addEventListener('change',showLighting);
  showLighting();

  const bodyOverrides=()=>Object.fromEntries(proportions.map(input=>[input.dataset.bodyProportion,input.valueAsNumber]));
  const build=['figure','muscle','weight'].map(name=>[name,el(name)]);
  const guidePanel=el('anatomy-guide'),guideDiagram=el('anatomy-diagram'),guideStatus=el('anatomy-status');
  async function showBodyGuide(){
    if(!guidePanel.open)return;
    try {
      await loadHuman();
      const input=el('height');
      if(!input.validity.valid)throw Error('Enter a valid height from 0.51 to 2.59 m.');
      const guide=anatomyGuide(body.value,input.valueAsNumber,bodyOverrides(),humanMarks({...spec(),heightMeters:input.valueAsNumber}));
      const nodes=[svg('line',{x1:90,x2:90,y1:14,y2:268,stroke:'currentColor','stroke-opacity':'.38'})];
      let labelY=0;
      for(const {id,y,width} of guide.rows){
        const row=19+246*(1-y/guide.height), half=width?215*width/guide.height:64;
        nodes.push(svg('line',{x1:90-half,x2:90+half,y1:row,y2:row,stroke:'currentColor','stroke-width':2,'data-guide':id}));
        labelY=Math.max(row,labelY+13);
        nodes.push(svg('line',{x1:90+half,x2:173,y1:row,y2:labelY,stroke:'currentColor','stroke-opacity':'.27','stroke-dasharray':'3 3'}));
        const label=svg('text',{x:181,y:labelY+4});
        label.textContent=({eye:'Eye line',crotch:'Crotch',ground:'Ground'})[id]??labelOf(id);
        nodes.push(label);
      }
      guideDiagram.replaceChildren(...nodes);
      guideDiagram.removeAttribute('hidden');
      guideStatus.textContent=guide.height.toFixed(2)+' m · '+guide.heads.toFixed(1)+' heads'+(guide.issues.length?' · '+guide.issues.join(' '):'');
    }catch(e){
      guideDiagram.setAttribute('hidden','');guideDiagram.replaceChildren();guideStatus.textContent=e.message;
    }
  }
  guidePanel.addEventListener('toggle',showBodyGuide);
  el('height').addEventListener('input',showBodyGuide);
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
    for(const [name,input] of build){
      if(name!=='figure'){input.value=Math.round(BUILDS[body.value][name]*100);display(input);}
      input.disabled=body.value==='child';
    }
    groom.invalidate();clearPreview();showBodyGuide();
  }
  body.onchange=()=>{
    el('height').value=(1.75*BODY_TYPES[body.value].height/100).toFixed(2);
    resetProportions();
  };
  el('reset').onclick=resetProportions;
  for(const input of [...build.map(([,input])=>input),...proportions,...face.map(([,input])=>input),el('hair-curl')]){
    display(input);
    input.addEventListener('input',()=>{display(input);if(!face.some(([,f])=>f===input))groom.invalidate();clearPreview();showBodyGuide();});
  }
  el('hair-style').onchange=()=>{groom.invalidate();clearPreview();};
  for(const id of ['height','skin','iris','hair-color','hair-length','hair-density','detail','base-layer'])el(id).addEventListener('input',()=>{
    if(id==='height'||id==='hair-length')groom.invalidate();clearPreview();
  });

  function spec(){
    if(!['height','hair-length','hair-density','seed'].every(id=>el(id).reportValidity()&&Number.isFinite(el(id).valueAsNumber)))return null;
    return {
      name:'OriginalCharacter',base:'human',bodyType:body.value,heightMeters:el('height').valueAsNumber,detail:el('detail').value,
      build:Object.fromEntries(build.map(([name,input])=>[name,input.valueAsNumber/100])),baseLayer:el('base-layer').value,skinAtlas:el('atlas').checked,
      proportions:{height:100,...bodyOverrides()},
      face:Object.fromEntries(face.map(([name,input])=>[name,input.valueAsNumber/100])),
      lipTint:el('lip-tint').value,palmTint:el('palm-tint').value,soleTint:el('sole-tint').value,
      skinTone:el('skin').value,irisColor:el('iris').value,
      hair:{seed:el('seed').valueAsNumber,style:el('hair-style').value,color:el('hair-color').value,length:el('hair-length').valueAsNumber/100,
        strands:el('hair-density').valueAsNumber,curl:el('hair-curl').valueAsNumber/100,edits:structuredClone(groom.edits)}
    };
  }

  const fields=['seed','body','figure','muscle','weight','detail','base-layer','height','atlas','lip-tint','palm-tint','sole-tint','skin','iris','hair-style','hair-color','hair-length','hair-density','hair-curl','motion'].map(el);
  const inputs=[...fields,...proportions,...face.map(([,input])=>input)];
  const current=()=>recipe(spec(),el('motion').value);
  const history=recipeHistory(current());
  function sync(){
    el('undo').disabled=!history.canUndo;
    el('redo').disabled=!history.canRedo;
  }
  function remember(){
    if(inputs.some(input=>!input.validity.valid||input.value===''))return;
    history.push(current());sync();
  }
  function apply(saved){
    if(!saved)return;
    const {spec:s,motion}=saved;
    const values=[s.hair.seed,s.bodyType,...build.map(([name])=>Math.round((s.build?.[name]??BUILDS[s.bodyType]?.[name]??-1)*100)),s.detail??'game',s.baseLayer??'#3b4048',
      s.heightMeters,s.skinAtlas===true,
      s.lipTint??'#ffffff',s.palmTint??'#ffffff',s.soleTint??'#ffffff',s.skinTone,s.irisColor,
      s.hair.style,s.hair.color,Math.round(s.hair.length*100),s.hair.strands,Math.round(s.hair.curl*100),motion,
      ...proportions.map(input=>s.proportions?.[input.dataset.bodyProportion]??BODY_TYPES[s.bodyType]?.[input.dataset.bodyProportion]??100),
      ...face.map(([key])=>Math.round(s.face[key]*100))];
    // Check the entire imported draft before mutating controls or guide edits.
    inputs.forEach((input,i)=>{
      const value=values[i],check=input.cloneNode(true);
      if(input.type==='checkbox'&&typeof value==='boolean')return;
      check.value=value;
      if(check.value!==String(value)||!check.validity.valid)throw Error('These settings do not match the current generator.');
    });
    groom.invalidate();clearPreview();
    inputs.forEach((input,i)=>{
      if(input.type==='checkbox')input.checked=values[i];
      else input.value=values[i];
      if(input.type==='range')display(input);
    });
    for(const [,input] of build)input.disabled=body.value==='child';
    // Guide edits from the older hair cannot be mapped onto the sculpted locks.
    if(s.base==='human')groom.edits.push(...s.hair.edits);
    showBodyGuide();showLighting();sync();
    el('recipe-status').textContent='Settings restored. Preview joints before creating a replacement.';
  }
  for(const input of inputs)input.addEventListener('change',remember);
  el('seed').addEventListener('input',()=>{groom.invalidate();clearPreview();});
  el('reset').addEventListener('click',remember);
  el('undo').onclick=()=>apply(history.undo());
  el('redo').onclick=()=>apply(history.redo());
  el('recall').onclick=()=>{
    try{
      const saved=selection()?.userData?.scultaRecipe;
      if(saved?.version!==1||!Array.isArray(saved.spec?.hair?.edits))throw Error('Choose a body created with saved generator settings.');
      apply(recipe(saved.spec,saved.motion));remember();
    }catch(error){el('recipe-status').textContent=error.message;}
  };
  sync();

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
      const [workflow,api]=await Promise.all([import('./character-workflow.mjs'),import('./autorig.mjs'),loadHuman()]);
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
      const {animateCharacter,createCharacter,rigCharacter}=await import('./character-workflow.mjs');
      const {buildCharacterExport}=await import('./character-workflow-export.mjs');
      await loadHuman();
      const joints=preview?.key===JSON.stringify(options)?preview.draft.joints:undefined;
      const character=animateCharacter(rigCharacter(createCharacter(options),{joints}),{preset});
      const {root,clips}=buildCharacterExport(character);
      root.getObjectByName('Body').userData.scultaRecipe=recipe(options,preset);
      await createScene(root,undefined,clips);
      const influence=character.facePoints.gridInfluence;
      if(influence!==undefined){
        const axis=character.facePoints.gridAxis;
        const label=axis==='both'?'Horizontal and vertical':axis==='vertical'?'Vertical':'Horizontal';
        notify(label+' facial movement limited to '+Math.round(influence*100)+'% to preserve eye and lip openings.');
      }
    }catch(e){notify(e.message,true);}
    finally{button.disabled=false;}
  };
}
