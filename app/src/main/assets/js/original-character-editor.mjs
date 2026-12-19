import { bindOriginalGroom } from './original-groom-editor.mjs';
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

export function bindOriginalCharacter(createScene, notify) {
  let preview, revision=0;
  const groom=bindOriginalGroom(spec,clearPreview);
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
  const guidePanel=el('anatomy-guide'),guideDiagram=el('anatomy-diagram'),guideStatus=el('anatomy-status');
  function showBodyGuide(){
    if(!guidePanel.open)return;
    try {
      const input=el('height');
      if(!input.validity.valid)throw Error('Enter a valid height from 0.51 to 2.59 m.');
      const guide=anatomyGuide(body.value,input.valueAsNumber,bodyOverrides());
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
  for(const input of proportions)input.addEventListener('input',showBodyGuide);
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
    groom.invalidate();clearPreview();showBodyGuide();
  }
  body.onchange=()=>{
    el('height').value=(1.75*BODY_TYPES[body.value].height/100).toFixed(2);
    resetProportions();
  };
  el('reset').onclick=resetProportions;
  for(const input of [...proportions,...face.map(([,input])=>input),el('hair-curl')]){
    display(input);
    input.addEventListener('input',()=>{display(input);if(proportions.includes(input)||input===el('hair-curl'))groom.invalidate();clearPreview();});
  }
  el('hair-style').onchange=()=>{groom.invalidate();clearPreview();};
  for(const id of ['height','skin','iris','hair-color','hair-length','hair-density','thumbs'])el(id).addEventListener('input',()=>{
    if(id==='height'||id==='hair-length')groom.invalidate();clearPreview();
  });

  function spec(){
    if(!['height','hair-length','hair-density'].every(id=>el(id).reportValidity()))return null;
    return {
      name:'OriginalCharacter',bodyType:body.value,heightMeters:el('height').valueAsNumber,detailHands:el('thumbs').checked,
      proportions:{height:100,...bodyOverrides()},
      face:Object.fromEntries(face.map(([name,input])=>[name,input.valueAsNumber/100])),
      skinTone:el('skin').value,irisColor:el('iris').value,
      hair:{style:el('hair-style').value,color:el('hair-color').value,length:el('hair-length').valueAsNumber/100,
        strands:el('hair-density').valueAsNumber,curl:el('hair-curl').valueAsNumber/100,edits:groom.edits}
    };
  }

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
      const [workflow,api]=await Promise.all([import('./character-workflow.mjs'),import('./autorig.mjs')]);
      if(requested!==revision) return;
      const character=workflow.createCharacter(options);
      const draft=api.startRigSession(character.meshes[0].positions);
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
      const joints=preview?.key===JSON.stringify(options)?preview.draft.joints:undefined;
      const character=animateCharacter(rigCharacter(createCharacter(options),{joints}),{preset});
      const {root,clips}=buildCharacterExport(character);
      await createScene(root,undefined,clips);
    }catch(e){notify(e.message,true);}
    finally{button.disabled=false;}
  };
}
