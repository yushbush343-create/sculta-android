import {profile} from './performance.mjs';

export function bindPerformance(view) {
  const key='sculta.mobile.performance.v1';
  const panel=document.getElementById('performance');
  const field=name=>document.getElementById('perf-'+name);
  let settings=profile();
  try { settings=profile(JSON.parse(localStorage.getItem(key))); } catch { /* Start with defaults. */ }
  function apply(next,persist=true) {
    settings=profile(next);
    for(const [name,value] of Object.entries(settings)) {
      const input=field(name);
      if(input.type==='checkbox') input.checked=value;
      else input.value=value;
    }
    view.setPerformance(settings);
    if(!persist) return;
    try {
      localStorage.setItem(key,JSON.stringify(settings));
      field('warning').hidden=true;
    } catch { field('warning').hidden=false; }
  }
  panel.onchange=event=>{
    const input=event.target;
    const name=input.id.slice(5);
    if(name==='name') return apply({...settings,name:input.value});
    const value=input.type==='checkbox' ? input.checked : Number(input.value);
    apply({...settings,name:'custom',[name]:value});
  };
  field('reset').onclick=()=>apply();
  view.onDiagnostics=d=>{
    field('report').textContent=[
      (d.fps??'…')+' FPS',d.width+' × '+d.height+' px',
      d.triangles+' triangles',d.texture.toFixed(1)+' MiB estimated textures',
      d.shadows?'Shadows on':'Shadows off',
      d.over?'Over budget. Preview resolution reduced.':'Within budget'
    ].join(' · ');
  };
  apply(settings,false);
  panel.hidden=false;
}
