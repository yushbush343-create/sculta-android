import {reveal} from './reveal.mjs';
import {organization} from './outliner.mjs';
import {mountWorkspacePreferences,rankCommands} from './gap17-workspace.mjs';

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
      reveal(target);
      target.scrollIntoView({block:'center'});
      target.focus({preventScroll:true});
    };
  }
  const panels=[
    ['#gap16-panel',['model','rig','animate','paint','sculpt','uv','render']],['#surface',['model']],['#starter-models',['model']],['#make',['model']],['#flipbook-panel',['animate']],['#quick-motion',['animate']],['#sketch',['model']],['#library',['model','paint','render']],['#complete-library',['model','rig','animate','paint','render']],['#landscape',['model']],['#procedural',['model']],['#vessel',['model']],['.mesh-edit-panel',['model']],['.modifier-panel',['model']],
    ['[aria-label="Retopology"]',['model','sculpt']],
    ['[aria-label="Sculpting tools"]',['sculpt']],
    ['#uv-tools',['paint','uv']],
    ['[aria-label="UV and texture paint"]',['paint','uv']],
    ['.material-panel',['paint','render']],['.rigging-panel',['rig','animate']],
    ['#facial',['animate','rig']],['.animation-panel',['animate']],
    ['#effects',['render']],['#studio',['render','paint']],['#performance',['render']]
  ].map(([selector,modes])=>[document.querySelector(selector),modes,selector]).filter(([panel])=>panel);
  // Other integrated workspaces can expose their own top-level sections via data-workspaces.
  for(const panel of document.querySelectorAll('.preview-panel > [data-workspaces]')){
    if(panels.some(([existing])=>existing===panel))continue;
    const modes=panel.dataset.workspaces.split(/[ ,]+/).filter(value=>Array.from(mode.options).some(o=>o.value===value&&value!=='all'));
    if(modes.length)panels.push([panel,modes,panel.id]);
  }
  for(const [panel,,selector] of panels) {
    panel.dataset.gap17Panel=panel.id||'group-'+selector.replace(/[^a-zA-Z0-9]+/g,'-').replace(/^-|-$/g,'').toLowerCase();
    if(panel.matches('details')) continue;
    const toggle=document.createElement('button');
    toggle.className='fold-section';
    toggle.textContent=panel.getAttribute('aria-label')||panel.querySelector('h2,h3')?.textContent||panel.id;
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
    el('workspace-help').textContent=help[mode.value] ?? help.all;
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
  const categories=document.createElement('div');
  categories.className='gap17-category-controls';
  const category=document.createElement('select');
  category.setAttribute('aria-label','Filter command categories');
  category.append(new Option('All categories','all'),...Array.from(mode.options).filter(o=>o.value!=='all').map(o=>new Option(o.text,o.value)));
  const pinLabel=document.createElement('label');
  const pinned=document.createElement('input');pinned.type='checkbox';
  pinLabel.append(pinned,document.createTextNode('Favorites only'));
  categories.append(category,pinLabel);query.after(categories);
  const count=document.createElement('p');count.id='gap17-searchcount';count.setAttribute('role','status');count.setAttribute('aria-live','polite');categories.after(count);
  function locate(command) {
    if(document.body.classList.contains('focus-view'))full.click();
    if(command.kind==='workspace'){
      mode.value=command.modes[0];mode.dispatchEvent(new Event('change'));return;
    }
    if(command.mode && command.panel){
      if(!command.modes.includes(mode.value))mode.value=command.mode;
      mode.dispatchEvent(new Event('change'));
      let parent=command.target.parentElement;
      while(parent&&parent!==command.panel.parentElement){
        if(parent.matches('details'))parent.open=true;
        parent=parent.parentElement;
      }
      if(command.panel.matches('details'))command.panel.open=true;
      if(command.panel.classList.contains('collapsed-tool'))command.panel.querySelector('.fold-section').click();
    }
    reveal(command.target);
    const target=command.target,visible=target.getClientRects().length?target:command.panel;
    visible?.scrollIntoView({block:'center'});
    if(visible===target && !target.disabled){
      if(target.matches('details'))target.querySelector('summary')?.focus({preventScroll:true});
      else if(target.matches('section'))target.querySelector('.fold-section')?.focus({preventScroll:true});
      else target.focus({preventScroll:true});
    }else notify(help[mode.value]||help.all);
  }
  function commandCatalog(){
    const commands=Array.from(mode.options).map(option=>({id:'workspace:'+option.value,label:'Workspace · '+option.text,category:'Workspace',kind:'workspace',modes:[option.value]}));
    for(const [panel,modes] of panels){
      const title=panel.getAttribute('aria-label')||panel.querySelector('summary')?.textContent?.trim()||panel.id;
      const common={category:title,panel,mode:modes[0],modes};
      commands.push({...common,id:'panel:'+panel.dataset.gap17Panel,label:title,target:panel,kind:'panel'});
      for(const button of panel.querySelectorAll('button:not(.fold-section),input[id]:not([type=file]):not([type=hidden]),select[id],textarea[id]')){
        const label=button.matches('button')?button.textContent.trim():(button.getAttribute('aria-label')||button.labels?.[0]?.childNodes[0]?.textContent?.trim()||button.id.replace(/[-_]/g,' '));
        if(label)commands.push({...common,id:button.id?(button.matches('button')?'button:':'field:')+button.id:button.dataset.action?'action:'+panel.dataset.gap17Panel+':'+button.dataset.action:button.dataset.meshTool?'mesh:'+button.dataset.meshTool:button.dataset.componentMode?'component:'+button.dataset.componentMode:null,label,keywords:[button.id,button.getAttribute('aria-label'),button.title].join(' ').replace(/[-_]/g,' '),target:button,kind:'button'});
      }
    }
    for(const id of ['run-button','undo-button','redo-button','import-button','export-button','checkpoint-save','level-recover','project-name','export-format','viewport-canvas','assign-group']){
      const target=el(id);if(!target)continue;
      commands.push({id:'global:'+id,label:target.getAttribute('aria-label')||target.textContent.trim()||id,category:'Project',kind:'global',target,modes:[]});
    }
    return commands;
  }
  let preferences;
  function search() {
    results.replaceChildren();
    const favorites=preferences?.prefs.favorites||[];
    const filtered=commandCatalog().filter(c=>(category.value==='all'||c.modes.includes(category.value))&&(!pinned.checked||favorites.includes(c.id)));
    const commands=rankCommands(filtered,query.value,favorites);
    count.textContent=commands.length?commands.length+' tools found. Select to locate, or star to save.':'No tools found.';
    for(const command of commands.slice(0,120)){
      const row=document.createElement('div');row.className='gap17-command-row';
      const label=document.createElement('button');
      label.type='button';label.textContent=command.label;
      const detail=document.createElement('small');detail.textContent=command.category;label.append(detail);
      label.onclick=()=>{box.close();locate(command);};
      row.append(label);
      if(command.id){
        const star=document.createElement('button');star.className='gap17-star';star.type='button';star.textContent=favorites.includes(command.id)?'★':'☆';
        star.setAttribute('aria-label',(favorites.includes(command.id)?'Remove favorite ':'Save favorite ')+command.label);
        star.setAttribute('aria-pressed',String(favorites.includes(command.id)));
        star.onclick=()=>{
          preferences.favorite(command.id);
          const active=preferences.prefs.favorites.includes(command.id);
          star.textContent=active?'★':'☆';
          star.setAttribute('aria-label',(active?'Remove favorite ':'Save favorite ')+command.label);
          star.setAttribute('aria-pressed',String(active));
          if(pinned.checked&&!active)search();
        };
        row.append(star);
      }
      results.append(row);
    }
    if(commands.length>120)count.textContent+=' Refine search to see all matches.';
  }
  category.onchange=search;pinned.onchange=search;
  el('commands').onclick=()=>{
    if(document.body.classList.contains('focus-view')) full.click();
    query.value='';category.value='all';pinned.checked=false;
    search();
    box.showModal();
    query.focus();
  };
  query.oninput=search;
  query.onkeydown=e=>{
    if(e.key==='Escape' && !e.isComposing) { e.preventDefault(); box.close(); return; }
    if(e.key==='Enter') { e.preventDefault(); results.querySelector('button')?.click(); }
    if(e.key==='ArrowDown') { e.preventDefault(); results.querySelector('button')?.focus(); }
  };
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
    const key=e.key.toLowerCase(), ctrl=e.ctrlKey||e.metaKey;
    if(key==='escape' && document.body.classList.contains('focus-view')) return full.click();
    if(e.target.closest?.('input,textarea,select,[contenteditable=true],[role=textbox]') || e.altKey) return;
    if(ctrl && key==='z') el(e.shiftKey?'redo-button':'undo-button').click();
    else if(preferences?.keyboardAction(e)) {}
    else return;
    e.preventDefault();
  });
  preferences=mountWorkspacePreferences(view,{mode,panels,layout,notify,locate,commandCatalog,commandButton:el('commands')});
}
