import {profile,deviceSample} from './performance.mjs';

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
  const samples=[];
  field('sample').onclick=()=>{
    let raw;
    try{raw=window.NativeBridge?.sampleDeviceLoad?.();}catch{ /* Device data optional. */ }
    samples.unshift(new Date().toLocaleTimeString()+' · '+deviceSample(view.previewFps,raw));
    samples.length=Math.min(samples.length,5);
    field('samples').replaceChildren(...samples.map(text=>{
      const li=document.createElement('li');
      li.textContent=text;
      return li;
    }));
  };
  view.onDiagnostics=d=>{
    field('report').textContent=[
      (d.fps??'…')+' FPS',d.width+' × '+d.height+' px',
      d.triangles+' triangles',d.texture.toFixed(1)+' MiB estimated textures',
      d.shadows?'Shadows on':'Shadows off',
      ...(d.timing?.samples?[`Frame intervals p50 ${d.timing.p50.toFixed(1)} / p95 ${d.timing.p95.toFixed(1)} ms`]:[]),
      ...(d.geometryBytes!==undefined?[`Geometry buffers ${(d.geometryBytes/1048576).toFixed(1)} MiB`]:[]),
      ...(d.textureBytes!==undefined?[`Texture data estimate ${(d.textureBytes/1048576).toFixed(1)} MiB`]:[]),
      ...(d.instancesPreview?.instances?[`Instance preview ${d.instancesPreview.instances} objects (${d.instancesPreview.drawsAvoided} draws avoided)`]:[]),
      ...(d.lods?.entries?[`Preview LODs ${d.lods.entries} (${d.lods.savedTriangles} triangles avoided)`]:[]),
      ...(d.governorScale<1?[`Auto scale ${Math.round(d.governorScale*100)}%`]:[]),
      d.over?'Over budget. Preview resolution reduced.':'Within budget'
    ].join(' · ');
  };
  apply(settings,false);
  panel.hidden=false;
}
