// Project-only metadata. Never serialize editor flags into ordinary GLB extras.
export const organization=new WeakMap();
const listStates=new WeakMap(),PAGE_SIZE=64;
export function visibleInScene(object){
  for(let node=object;node;node=node.parent)if(node.visible===false)return false;
  return true;
}
export function outlinerWindow(items,nodes,{offset=0,limit=PAGE_SIZE,query='',revealId}={}){
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>500)throw Error('Invalid hierarchy page.');
  const key=String(query).trim().toLowerCase(),filtered=[];
  let revealIndex=-1;
  for(const item of items){
    const object=nodes.get(item.id);if(!object)continue;
    const info=organization.get(object)??{};
    if(key&&![item.name,item.id,info.group??''].some(v=>String(v).toLowerCase().includes(key)))continue;
    if(item.id===revealId)revealIndex=filtered.length;
    filtered.push({item,object});
  }
  if(revealIndex>=0)offset=Math.floor(revealIndex/limit)*limit;
  offset=Math.min(Math.floor(offset/limit)*limit,Math.max(0,Math.floor((filtered.length-1)/limit)*limit));
  return {items:filtered.slice(offset,offset+limit),total:filtered.length,offset,foundReveal:revealIndex>=0};
}
function button(label,action){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=action;b.style.minHeight='44px';b.style.minWidth='44px';return b;
}
function render(list,state,{revealId,preserveFocus=false}={}){
  const {items,nodes,view}=state;
  let page=outlinerWindow(items,nodes,{offset:state.offset,query:state.query,revealId});
  if(revealId&&!page.foundReveal&&state.query){
    state.query='';page=outlinerWindow(items,nodes,{offset:0,revealId});
  }
  state.offset=page.offset;
  const scroll=list.scrollTop;
  const oldFocus=preserveFocus&&document.activeElement?.id==='gap16-outliner-search';
  const cursor=oldFocus?[document.activeElement.selectionStart,document.activeElement.selectionEnd]:null;
  list.replaceChildren();
  if(items.length>PAGE_SIZE||state.query){
    const controls=document.createElement('div');controls.className='workbar';controls.id='gap16-outliner-controls';
    const input=document.createElement('input');input.type='search';input.id='gap16-outliner-search';input.placeholder='Find object or collection';input.maxLength=160;input.value=state.query;input.setAttribute('aria-label','Find hierarchy object or collection');
    const prev=button('Prev',()=>{state.offset=Math.max(0,state.offset-PAGE_SIZE);render(list,state);});
    prev.id='gap16-outliner-prev';prev.disabled=state.offset===0;
    const next=button('Next',()=>{state.offset+=PAGE_SIZE;render(list,state);});
    next.id='gap16-outliner-next';next.disabled=state.offset+PAGE_SIZE>=page.total;
    const count=document.createElement('output');count.id='gap16-outliner-count';count.setAttribute('role','status');count.textContent=(page.total?state.offset+1:0)+'–'+Math.min(page.total,state.offset+PAGE_SIZE)+' / '+page.total;
    input.oninput=()=>{state.query=input.value;state.offset=0;render(list,state,{preserveFocus:true});};
    controls.append(input,prev,next,count);list.append(controls);
    if(oldFocus){input.focus({preventScroll:true});if(cursor&&typeof input.setSelectionRange==='function')try{input.setSelectionRange(...cursor);}catch{}}
  }
  const groups=new Map();
  for (const {item,object} of page.items) {
    const info=organization.get(object)??{};
    let parent=list;
    if(info.group) {
      if(!groups.has(info.group)) {
        const group=document.createElement('details');
        group.open=!state.closedGroups.has(info.group);
        group.ontoggle=()=>{if(group.open)state.closedGroups.delete(info.group);else state.closedGroups.add(info.group);};
        const heading=document.createElement('summary');
        heading.textContent=info.group;
        group.append(heading);
        groups.set(info.group,group);
        list.append(group);
      }
      parent=groups.get(info.group);
    }
    const row=document.createElement('div');
    row.className='object-row';
    const itemButton=document.createElement('button');
    itemButton.className='scene-item';
    itemButton.dataset.objectId=item.id;
    itemButton.style.paddingLeft=(9+Math.min(item.depth,5)*12)+'px';
    const icon=document.createElement('span');
    icon.className='scene-item-icon';
    icon.textContent=item.type==='Mesh'?'◇':'▸';
    const label=document.createElement('span');
    label.textContent=item.name;
    itemButton.append(icon,label);
    itemButton.disabled=!!info.locked||!visibleInScene(object);
    itemButton.classList.toggle('selected',view.selectedObject===object);
    itemButton.onclick=()=>view.selectObject(item.id);
    row.append(itemButton);
    if(object.isMesh) {
      const lock=document.createElement('button');
      lock.className='lock-item';
      lock.textContent=info.locked?'Unlock':'Lock';
      lock.setAttribute('aria-label',lock.textContent+' selection for '+item.name);
      lock.onclick=()=>{
        if(view.selectedObject===object) view.selectObject(null);
        organization.set(object,{...info,locked:!info.locked});
        view.organizationChanged=true;
        view.onSceneChange(view.sceneItems);
      };
      row.append(lock);
    }
    const visibility=document.createElement('button');
    visibility.className='visibility-item';
    visibility.textContent=object.visible?'Hide':'Show';
    visibility.setAttribute('aria-label',visibility.textContent+' '+item.name);
    visibility.disabled=!visibleInScene(object.parent);
    visibility.onclick=()=>view.toggleObjectVisibility(object);
    row.append(visibility);
    parent.append(row);
  }
  if(!page.total){const p=document.createElement('p');p.className='scene-empty';p.textContent='No matching hierarchy objects.';list.append(p);}
  if(preserveFocus)list.scrollTop=scroll;
}
export function drawOutliner(view,list,items) {
  const root=view.modelRoot;
  const old=listStates.get(list);
  const state=old?.root===root?old:{root,offset:0,query:'',closedGroups:new Set()};
  // Avoid a recursive Three traversal on exceptionally deep imported hierarchies.
  const nodes=new Map(),stack=root?[root]:[],visited=new Set();
  while(stack.length){const node=stack.pop();if(!node||visited.has(node))continue;visited.add(node);nodes.set(node.uuid,node);for(const c of node.children??[])stack.push(c);}
  Object.assign(state,{view,items,nodes});listStates.set(list,state);
  render(list,state);
}
export function revealOutlinerSelection(list,id){
  const state=listStates.get(list);
  if(!state||!id||state.root!==state.view.modelRoot)return false;
  const shown=[...list.querySelectorAll('.scene-item')].find(b=>b.dataset.objectId===id);
  if(shown)return true;
  if(!state.nodes.has(id))return false;
  render(list,state,{revealId:id});
  return true;
}
