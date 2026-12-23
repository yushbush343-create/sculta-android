import {monster,monsterKinds,monsterPresets} from './monster.mjs';
import {disposeStarter} from './r15-editor.mjs';

export function bindMonster(create){
  const el=key=>document.getElementById('monster-'+key),report=text=>el('report').textContent=text;
  const parts=[...document.querySelectorAll('[data-monster]')],percent=['size','bulk','legs','arms','head','claws','asymmetry'];
  const show=input=>{if(input.type==='range') input.nextElementSibling.value=input.value+(percent.includes(input.id.slice(8))?'%':'');};
  const skin=()=>{el('skin').value=monsterKinds[el('kind').value].skin;};
  function fill(spec){
    el('kind').value=spec.kind;
    el('skin').value=spec.skin??monsterKinds[spec.kind].skin;
    for(const input of parts){input.value=spec[input.dataset.monster]??(input.tagName==='SELECT'?'':input.defaultValue);show(input);}
  }
  // Only what differs from the plain kind, so the scene records what was asked for.
  function options(){
    const out={};
    for(const input of parts){
      const {value,dataset:{monster:key}}=input;
      if(value===(input.tagName==='SELECT'?'':input.defaultValue)) continue;
      out[key]=['wings','horns','tail','pupils','hair'].includes(key)?value:Number(value);
    }
    return out;
  }
  for(const name of Object.keys(monsterPresets)) el('preset').add(new Option(name,name));
  for(const input of [el('size'),el('bulk'),...parts]) if(input.type==='range') input.oninput=()=>show(input);
  el('preset').onchange=()=>fill(monsterPresets[el('preset').value]??{kind:el('kind').value});
  el('kind').onchange=skin;
  skin();
  el('create').onclick=async()=>{
    el('create').disabled=true;
    report('Growing the skin…');
    // Let the message paint before the main thread is busy.
    await new Promise(done=>setTimeout(done,50));
    let made;
    try{
      const started=performance.now();
      made=await monster({kind:el('kind').value,size:el('size').valueAsNumber,bulk:el('bulk').valueAsNumber,
        detail:el('detail').value,skin:el('skin').value,...options()});
      const seconds=((performance.now()-started)/1000).toFixed(1);
      const triangles=made.root.children.reduce((sum,m)=>sum+(m.geometry?.index.count??0)/3,0);
      if(await create(made.root,made.animation,made.clips)) report(made.root.name+' ready · '+triangles+' triangles · '+
        made.animation.rigs[0].bones.length+' bones · clips '+made.clips.map(c=>c.name).join(', ')+' · built in '+seconds+' s. Pick a clip in the animation timeline, or select a bone to pose it.');
      else report('Cancelled. The scene is unchanged.');
    }catch(error){report(error.message);}
    finally{
      if(made) disposeStarter(made.root);
      el('create').disabled=false;
    }
  };
}
