import {profile,deviceSample} from './performance.mjs';
import {MeshJobPool} from './gap18-jobs.mjs';
import {cacheSelectedGeometry} from './gap18-selected-cache.mjs';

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
  // Explicit read-only diagnostic. Never replace authored normals using an
  // approximate GPU result; this action measures parity and transfer cost.
  const compute=document.createElement('button'),computeReport=document.createElement('p');
  compute.type='button';compute.id='perf-geometry-compute';compute.textContent='Benchmark selected geometry';
  computeReport.id='perf-geometry-compute-report';computeReport.setAttribute('aria-live','polite');
  field('sample').after(compute,computeReport);
  compute.onclick=async()=>{
    const g=view.selectedObject?.geometry,p=g?.attributes.position,i=g?.index;
    if(!p||p.itemSize!==3||!(p.array instanceof Float32Array)||p.isInterleavedBufferAttribute||
       !(i?.array instanceof Uint16Array||i?.array instanceof Uint32Array)||p.count>500000||i.count/3>350000){
      computeReport.textContent='Select an indexed mesh with packed positions below 500,000 vertices and 350,000 triangles.';return;
    }
    compute.disabled=true;computeReport.textContent='Testing CPU and WebGL2 geometry compute…';
    const root=view.modelRoot,selected=view.selectedObject,pv=p.version,iv=i.version;
    const pool=new MeshJobPool({size:1,maxPending:1});
    try{
      const input={positions:p.array,indices:i.array};let begin=performance.now();
      const cpu=await pool.submit('normals',input),cpuMs=performance.now()-begin;
      begin=performance.now();
      const gpu=await pool.submit('normals-gpu',input),gpuMs=performance.now()-begin;
      if(view.disposed||view.modelRoot!==root||view.selectedObject!==selected||selected.geometry!==g||
         g.attributes.position!==p||g.index!==i||p.version!==pv||i.version!==iv){computeReport.textContent='Selection or geometry changed; result discarded.';return;}
      let error=0;for(let k=0;k<cpu.normals.length;k++)error=Math.max(error,Math.abs(cpu.normals[k]-gpu.normals[k]));
      const backend=gpu.backend==='webgl2-hybrid'?'WebGL2 hybrid':'CPU fallback';
      computeReport.textContent=backend+' · '+i.count/3+' triangles · CPU '+cpuMs.toFixed(1)+' ms · test '+gpuMs.toFixed(1)+' ms (including worker/transfer) · max normal difference '+error.toExponential(2)+'. Original geometry unchanged.';
    }catch(e){computeReport.textContent='Compute unavailable: '+e.message;}
    finally{pool.dispose();compute.disabled=false;}
  };
  const cacheButton=document.createElement('button'),cacheReport=document.createElement('p');
  cacheButton.type='button';cacheButton.id='perf-geometry-cache';cacheButton.textContent='Test selected geometry cache';
  cacheReport.id='perf-geometry-cache-report';cacheReport.setAttribute('aria-live','polite');
  computeReport.after(cacheButton,cacheReport);
  let cacheController=null;
  cacheButton.onclick=async()=>{
    if(cacheController){cacheController.abort();return;}
    cacheController=new AbortController();cacheButton.textContent='Cancel cache test';
    cacheReport.textContent='Writing a temporary position snapshot…';
    try{
      const report=await cacheSelectedGeometry(view,{signal:cacheController.signal,
        onProgress:({chunks,total})=>cacheReport.textContent='Reopened cache · '+chunks+'/'+total+' chunks checked'});
      cacheReport.textContent='Exact position stream · '+report.vertices+' vertices · '+report.chunks+' chunks · '+Math.ceil(report.peakCacheBytes/1024)+' KiB peak cache · '+report.writeMs.toFixed(1)+' ms write / '+report.streamMs.toFixed(1)+' ms read. Temporary cache removed; original unchanged.';
    }catch(e){cacheReport.textContent=e.message;}
    finally{cacheController=null;cacheButton.textContent='Test selected geometry cache';}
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
