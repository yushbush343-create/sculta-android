import {monster,monsterKinds} from './monster.mjs';
import {disposeStarter} from './r15-editor.mjs';

export function bindMonster(create){
  const el=key=>document.getElementById('monster-'+key),report=text=>el('report').textContent=text;
  const skin=()=>{el('skin').value=monsterKinds[el('kind').value].skin;};
  for(const key of ['size','bulk']) el(key).oninput=()=>el(key).nextElementSibling.value=el(key).value+'%';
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
        detail:el('detail').value,skin:el('skin').value});
      const seconds=((performance.now()-started)/1000).toFixed(1);
      const triangles=made.root.children.reduce((sum,m)=>sum+(m.geometry?.index.count??0)/3,0);
      if(await create(made.root,made.animation)) report(made.root.name+' ready · '+triangles+' triangles · '+
        made.animation.rigs[0].bones.length+' bones · built in '+seconds+' s. Select a bone to pose it.');
      else report('Cancelled. The scene is unchanged.');
    }catch(error){report(error.message);}
    finally{
      if(made) disposeStarter(made.root);
      el('create').disabled=false;
    }
  };
}
