// Project-only metadata. Never serialize editor flags into ordinary GLB extras.
export const organization=new WeakMap();

export function visibleInScene(object){
  for(let node=object;node;node=node.parent)if(node.visible===false)return false;
  return true;
}

export function drawOutliner(view,list,items) {
  const groups=new Map();
  const nodes=new Map();
  view.modelRoot?.traverse(node=>nodes.set(node.uuid,node));
  for(const item of items) {
    const object=nodes.get(item.id);
    if(!object) continue;
    const state=organization.get(object)??{};
    let parent=list;
    if(state.group) {
      if(!groups.has(state.group)) {
        const group=document.createElement('details');
        group.open=true;
        const heading=document.createElement('summary');
        heading.textContent=state.group;
        group.append(heading);
        groups.set(state.group,group);
        list.append(group);
      }
      parent=groups.get(state.group);
    }
    const row=document.createElement('div');
    row.className='object-row';
    const button=document.createElement('button');
    button.className='scene-item';
    button.dataset.objectId=item.id;
    button.style.paddingLeft=(9+Math.min(item.depth,5)*12)+'px';
    const icon=document.createElement('span');
    icon.className='scene-item-icon';
    icon.textContent=item.type==='Mesh'?'◇':'▸';
    const label=document.createElement('span');
    label.textContent=item.name;
    button.append(icon,label);
    button.disabled=!!state.locked||!visibleInScene(object);
    button.classList.toggle('selected',view.selectedObject===object);
    button.onclick=()=>view.selectObject(item.id);
    row.append(button);
    if(object.isMesh) {
      const lock=document.createElement('button');
      lock.className='lock-item';
      lock.textContent=state.locked?'Unlock':'Lock';
      lock.setAttribute('aria-label',lock.textContent+' selection for '+item.name);
      lock.onclick=()=>{
        if(view.selectedObject===object) view.selectObject(null);
        organization.set(object,{...state,locked:!state.locked});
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
}
