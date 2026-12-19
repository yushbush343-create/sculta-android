import {regions} from './regions.mjs';
import {layersFor,sculptLayerShapeBlock} from './sculpt-layers.mjs';

const el=id=>document.getElementById(id);
const all=selector=>document.querySelectorAll('.region-panel '+selector);
export function renderRegions(view,disabled) {
  const mesh=view.selectedObject;
  const state=regions.get(mesh?.geometry);
  const select=el('region-select');
  const blocked=disabled || Boolean(view.sculptStroke) || !mesh?.geometry?.index;
  el('mask-shape').disabled=blocked;
  for(const button of all('[data-filter]')) button.disabled=blocked || !mesh?.userData.scultaMask;
  for(const button of all('[data-region]')) {
    button.disabled=blocked || (button.dataset.region==='create' ? !mesh?.userData.scultaMask : !state);
    if(button.dataset.region==='restrict') button.setAttribute('aria-pressed',String(Boolean(state?.only)));
  }
  const movementBlock=view.isCoarseLayerLevel(mesh)?'':sculptLayerShapeBlock(layersFor.get(mesh));
  for(const button of all('[data-move]')) {
    button.disabled=blocked||!state||Boolean(movementBlock);
    button.title=movementBlock;
  }
  select.disabled=el('region-axis').disabled=blocked || !state;
  const ids=state ? [...new Set(state.ids)].sort((a,b)=>a-b) : [];
  select.replaceChildren(...(state ? ids.map(id=>new Option((id?'Set '+id:'Unassigned')+
    (state.hidden.has(id)?' · hidden':''),String(id))) : [new Option('No sets')]));
  if(state) select.value=String(state.selected);
  el('region-status').textContent=state
    ? state.ids.reduce((n,id)=>n+Number(id===state.selected),0)+' faces selected · '+state.hidden.size+
        ' sets hidden · '+(state.only?'Selected set only':'All visible sets')
    : 'Paint a mask, then tap Set from mask. Faces need at least 50% average coverage.';
}

export function bindRegions(getView,notify,refresh) {
  function edit(fn) {
    const view=getView();
    if(!view?.sculptMode || view.sculptStroke) return;
    try { fn(view); }
    catch(error) { notify(error.message,true); }
    refresh();
  }
  el('mask-shape').onchange=event=>edit(view=>{
    if(view.maskShape!==event.target.value&&view.shapeDrag)view.handleSculptInterrupted();
    view.maskShape=event.target.value;
    if(view.sculptSettings.mode==='sculpt') {
      view.updateSculptSettings({mode:'paint'});
      el('sculpt-mode').value='paint';
    }
  });
  for(const button of all('[data-filter]')) button.onclick=()=>edit(view=>view.filterSculptMask(button.dataset.filter));
  for(const button of all('[data-region]')) button.onclick=()=>edit(view=>view.editRegion(button.dataset.region));
  el('region-select').onchange=event=>edit(view=>view.editRegion('select',Number(event.target.value)));
  for(const button of all('[data-move]')) button.onclick=()=>edit(view=>{
    if(view.moveRegion(el('region-axis').value,Number(button.dataset.move))!==false)
      notify('Moved selected set. Undo stroke to restore.');
  });
}
