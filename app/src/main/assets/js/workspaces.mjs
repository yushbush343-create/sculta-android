import {organization} from './outliner.mjs';

const help={
  all:'Choose a workspace to narrow the tools. Find takes you to a control without running it.',
  model:'Select an object or mesh components, then transform or add modifiers.',
  sculpt:'Select a static mesh, enter Sculpt Mode and use two fingers to navigate.',
  uv:'UV tools unwrap any model or rig in one tap. Edit texture marks seams and paints static meshes.',
  paint:'Edit texture, choose a layer and paint on the surface or UV map.',
  rig:'Select a mesh, choose a skeleton and bind it before painting weights.',
  animate:'Select a mesh or bone and record keyframes at different times.',
  render:'Choose a lighting preset and preview mode. Use Performance to adjust viewport quality.'
};

export function bindWorkspaces(view,notify) {
  const el=id=>document.getElementById(id);
  const mode=el('workspace'), fold=el('fold-tools'), full=el('focus-view');
  const box=el('command-box'), query=el('command-query'), results=el('command-results');
  for(const button of el('guide').querySelectorAll('button[data-target]')){
    button.onclick=()=>{
      const target=el(button.dataset.target);
      target.scrollIntoView({block:'center'});
      target.focus({preventScroll:true});
    };
  }
  const panels=[
    ['#surface',['model']],['#library',['model','paint','render']],['#complete-library',['model','rig','animate','paint','render']],['#landscape',['model']],['#procedural',['model']],['#vessel',['model']],['.mesh-edit-panel',['model']],['.modifier-panel',['model']],
    ['[aria-label="Retopology"]',['model','sculpt']],
    ['[aria-label="Sculpting tools"]',['sculpt']],
    ['#uv-tools',['paint','uv']],
    ['[aria-label="UV and texture paint"]',['paint','uv']],
    ['.material-panel',['paint','render']],['.rigging-panel',['rig','animate']],
    ['#facial',['animate','rig']],['.animation-panel',['animate']],
    ['#effects',['render']],['#studio',['render','paint']],['#performance',['render']]
  ].map(([selector,modes])=>[document.querySelector(selector),modes]);
  for(const [panel] of panels) {
    if(panel.matches('details')) continue;
    const toggle=document.createElement('button');
    toggle.className='fold-section';
    toggle.textContent=panel.getAttribute('aria-label');
    toggle.setAttribute('aria-expanded','true');
    toggle.onclick=()=>{
      const collapsed=panel.classList.toggle('collapsed-tool');
      toggle.setAttribute('aria-expanded',String(!collapsed));
    };
    panel.prepend(toggle);
  }
  let folded=false;
  function layout() {
    for(const [panel,modes] of panels)
      panel.classList.toggle('tool-hidden',folded || (mode.value!=='all'&&!modes.includes(mode.value)));
    fold.textContent=folded?'Show tools':'Hide tools';
    fold.setAttribute('aria-expanded',String(!folded));
    el('workspace-help').textContent=help[mode.value];
  }
  mode.onchange=()=>{
    const name=mode.value;
    if(name!=='all') {
      if(name!=='sculpt' && view.sculptMode) el('sculpt-mode-toggle').click();
      if(!['uv','paint'].includes(name)) view.paint?.close();
      if(!['model','sculpt'].includes(name)) view.retopo?.close();
      if(name!=='rig') view.weights?.close();
    }
    folded=false;
    layout();
  };
  layout();
  fold.onclick=()=>{folded=!folded;layout();};
  el('assign-group').onclick=()=>{
    const mesh=view.selectedObject;
    if(!mesh?.isMesh) return;
    const group=el('collection').value.trim();
    organization.set(mesh,{...organization.get(mesh),group});
    view.organizationChanged=true;
    view.onSceneChange(view.sceneItems);
    notify(group?'Assigned to '+group:'Removed from group');
  };
  full.onclick=()=>{
    const active=document.body.classList.toggle('focus-view');
    full.textContent=active?'Exit':'Full';
    full.setAttribute('aria-pressed',String(active));
    view.resize();
  };
  function search() {
    results.replaceChildren();
    const term=query.value.trim().toLowerCase();
    function add(label,action) {
      if(!label.toLowerCase().includes(term)) return;
      const row=document.createElement('button');
      row.textContent=label;
      row.onclick=()=>{box.close();action();};
      results.append(row);
    }
    for(const option of mode.options) add('Workspace · '+option.text,()=>{
      mode.value=option.value;
      mode.onchange();
    });
    for(const [panel,modes] of panels) {
      const title=panel.getAttribute('aria-label') || panel.querySelector('summary')?.textContent;
      const locate=target=>{
        mode.value=modes[0];
        mode.onchange();
        if(panel.matches('details')) panel.open=true;
        if(panel.classList.contains('collapsed-tool')) panel.querySelector('.fold-section').click();
        const visible=target.getClientRects().length?target:panel;
        visible.scrollIntoView({block:'center'});
        if(visible===target && !target.disabled) target.focus({preventScroll:true});
        else notify(help[mode.value]);
      };
      add(title,()=>locate(panel));
      for(const button of panel.querySelectorAll('button:not(.fold-section)')) {
        if(button.textContent.trim()) add(button.textContent.trim()+' · '+title,()=>locate(button));
      }
    }
    if(!results.childElementCount) results.textContent='No tools found.';
  }
  el('commands').onclick=()=>{
    if(document.body.classList.contains('focus-view')) full.click();
    query.value='';
    search();
    box.showModal();
    query.focus();
  };
  query.oninput=search;
  query.onkeydown=e=>{
    if(e.key==='Escape' && !e.isComposing) { e.preventDefault(); box.close(); return; }
    if(e.key==='Enter') { e.preventDefault(); results.querySelector('button')?.click(); }
  };
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
    const key=e.key.toLowerCase(), ctrl=e.ctrlKey||e.metaKey;
    if(key==='escape' && document.body.classList.contains('focus-view')) return full.click();
    if(e.target.matches('input,textarea,select,[contenteditable]') || e.altKey) return;
    if(ctrl && key==='k') el('commands').click();
    else if(ctrl && key==='z') el(e.shiftKey?'redo-button':'undo-button').click();
    else if(!ctrl && key==='f') full.click();
    else return;
    e.preventDefault();
  });
}
