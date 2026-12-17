import {pattern,kinds,validateRecipe} from './bake.mjs';

const el=id=>document.getElementById('uv-'+id);
const key='sculta.materials.v1';
const presets=[
  ['Woven copper',{nodes:[{kind:'checker',scale:12},{kind:'noise',scale:30}],low:'#481b12',high:'#fec490'}],
  ['Ripple',{nodes:[{kind:'noise',scale:6},{kind:'stripes',scale:10}],low:'#062441',high:'#3fffb5'}]
];

export function nodeEditor(saved,listen,notify){
  let recipe=structuredClone(saved??presets[0][1]);
  const library=new Map(presets);
  try{
    for(const [name,value] of JSON.parse(localStorage.getItem(key)??'[]')){
      validateRecipe(value);
      if(typeof name==='string'&&!library.has(name)&&library.size<34) library.set(name,value);
    }
  }catch{ notify('Device material library unavailable.',true); }
  function refresh(){
    el('library').replaceChildren(...Array.from(library.keys(),name=>new Option(name,name)));
  }
  function preview(){
    const pixels=pattern(recipe,128);
    el('swatch').getContext('2d').putImageData(new ImageData(pixels,128),0,0);
  }
  function render(){
    const {nodes}=recipe;
    el('append').disabled=nodes.length>=8;
    el('chain').replaceChildren();
    nodes.forEach((node,i)=>{
      const row=document.createElement('div');
      const select=document.createElement('select');
      select.setAttribute('aria-label','Node '+(i+1));
      for(const kind of kinds) if(i||kind!=='mix') select.add(new Option(kind,kind));
      select.value=node.kind;
      select.onchange=()=>{ node.kind=select.value; if(node.kind==='mix') node.source=0; render(); };
      row.append(select);
      if(node.kind==='mix'){
        const ref=document.createElement('select');
        ref.setAttribute('aria-label','Mix input '+(i+1));
        for(let j=0;j<i;j++) ref.add(new Option('Node '+(j+1),j));
        ref.value=node.source;
        ref.onchange=()=>{node.source=+ref.value; preview();};
        row.append(ref);
      }
      if(node.kind!=='invert'){
        const scale=document.createElement('input');
        scale.type='range'; scale.min=1; scale.max=32; scale.value=node.scale;
        scale.setAttribute('aria-label','Scale '+(i+1));
        const number=document.createElement('output');
        number.value=node.scale;
        scale.oninput=()=>{ number.value=node.scale=+scale.value; preview(); };
        row.append(scale,number);
      }
      for(const [label,text,disabled,act] of [
        ['Move up','↑',!i,()=>nodes.splice(i-1,0,...nodes.splice(i,1))],
        ['Delete','×',nodes.length===1,()=>nodes.splice(i,1)]
      ]){
        const button=document.createElement('button');
        button.textContent=text; button.disabled=disabled;
        button.setAttribute('aria-label',label+' node '+(i+1));
        button.onclick=()=>{
          const before=nodes.slice();
          const inputs=before.map(item=>item.kind==='mix'?before[item.source]:null);
          act();
          const refs=nodes.map(item=>nodes.indexOf(inputs[before.indexOf(item)]));
          if(nodes.some((item,j)=>item.kind==='mix'&&(refs[j]<0||refs[j]>=j))){
            recipe.nodes=before;
            render();
            return notify('Change the mix input before removing or moving its source.',true);
          }
          nodes.forEach((item,j)=>{if(item.kind==='mix') item.source=refs[j];});
          render();
        };
        row.append(button);
      }
      el('chain').append(row);
    });
    for(const field of ['low','high']) el(field).value=recipe[field];
    preview();
  }
  for(const field of ['low','high']) listen(el(field),'input',()=>{recipe[field]=el(field).value; preview();});
  listen(el('append'),'click',()=>{recipe.nodes.push({kind:'noise',scale:8}); render();});
  listen(el('load'),'click',()=>{recipe=structuredClone(library.get(el('library').value)); render();});
  for(const action of ['store','remove']) listen(el(action),'click',()=>{
    const name=action==='store'?el('name').value.trim():el('library').value;
    if(!name||presets.some(([title])=>title===name)) return notify('Choose a custom name.',true);
    const next=new Map(library);
    if(action==='store') next.set(name,structuredClone(recipe));
    else next.delete(name);
    if(next.size>34) return notify('Remove a saved material first.',true);
    try{ localStorage.setItem(key,JSON.stringify([...next].slice(presets.length))); }
    catch{ return notify('Could not write device library.',true); }
    if(action==='store') library.set(name,next.get(name));
    else library.delete(name);
    refresh();
    if(action==='store') el('library').value=name;
  });
  refresh(); render();
  return ()=>structuredClone(recipe);
}
