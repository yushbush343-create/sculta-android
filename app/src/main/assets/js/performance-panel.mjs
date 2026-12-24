import {profile,deviceSample} from './performance.mjs';
import {MeshJobPool} from './gap18-jobs.mjs';
import {cacheSelectedGeometry} from './gap18-selected-cache.mjs';
import {translateSelectedPaged} from './gap18-live-paged.mjs';
import {applySelectedGPUDab} from './gap18-live-gpu-sculpt.mjs';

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
  field('reset').onclick=()=>{apply();pageToggle.checked=false;view.setScenePaging(false);};
  const pageToggle=document.createElement('input'),pageLabel=document.createElement('label');
  pageToggle.type='checkbox';pageToggle.id='perf-scene-paging';pageLabel.htmlFor=pageToggle.id;
  pageLabel.append(pageToggle,document.createTextNode(' Budgeted scene preview (temporarily hides distant static meshes; exports stay full)'));
  field('reset').after(pageLabel);pageToggle.addEventListener('change',event=>{event.stopPropagation();view.setScenePaging(pageToggle.checked);});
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
  const pagedForm=document.createElement('div'),pagedLabel=document.createElement('label'),pagedInput=document.createElement('input'),pagedAxis=document.createElement('select'),pagedButton=document.createElement('button'),pagedReport=document.createElement('p');
  pagedLabel.textContent='Paged local translation';pagedInput.type='number';pagedInput.step='any';pagedInput.value='0.1';pagedInput.id='perf-paged-distance';pagedLabel.htmlFor=pagedInput.id;
  pagedAxis.id='perf-paged-axis';pagedAxis.setAttribute('aria-label','Local translation axis');
  for(const axis of ['X','Y','Z']){const option=document.createElement('option');option.textContent=axis;pagedAxis.append(option);}
  pagedButton.type='button';pagedButton.id='perf-paged-edit';pagedButton.textContent='Translate mesh vertices';
  pagedReport.id='perf-paged-report';pagedReport.setAttribute('aria-live','polite');
  pagedForm.append(pagedLabel,pagedInput,pagedAxis,pagedButton,pagedReport);cacheReport.after(pagedForm);
  // These inputs are actions, not persistent rendering-profile settings.
  pagedForm.addEventListener('change',event=>event.stopPropagation());
  let pagedController=null;
  const cancel=()=>{pagedController?.abort();cacheController?.abort();};
  window.addEventListener('sculta-native-pause',cancel);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});
  pagedButton.onclick=async()=>{
    if(pagedController){pagedController.abort();return;}
    const axis=['X','Y','Z'].indexOf(pagedAxis.value),delta=[0,0,0];delta[axis]=pagedInput.valueAsNumber;
    pagedController=new AbortController();pagedButton.textContent='Cancel paged edit';pagedInput.disabled=true;pagedAxis.disabled=true;
    pagedReport.textContent='Staging selected positions…';
    try{
      const r=await translateSelectedPaged(view,delta,{signal:pagedController.signal,
       onProgress:({phase,chunks,total})=>pagedReport.textContent=phase+' · '+chunks+'/'+total+' chunks'});
      pagedReport.textContent='Translated '+r.vertices+' vertices in '+r.chunks+' pages · '+Math.ceil(r.peakCacheBytes/1024)+' KiB cache · '+Math.ceil(r.historyBytes/1024)+' KiB undo · '+r.elapsedMs.toFixed(1)+' ms. Use Undo to restore.';
    }catch(e){pagedReport.textContent=e.message;}
    finally{pagedController=null;pagedButton.textContent='Translate mesh vertices';pagedInput.disabled=false;pagedAxis.disabled=false;}
  };
  // Explicitly opt in to one native Draw/Crease dab on an independent static
  // mesh. Local-space brush parameters are independent of preview transforms.
  const gpuForm=document.createElement('fieldset'),gpuLegend=document.createElement('legend'),gpuReport=document.createElement('p');
  gpuLegend.textContent='GPU sculpt dab (local space)';gpuForm.append(gpuLegend);
  gpuForm.id='perf-gpu-sculpt';gpuReport.id='perf-gpu-sculpt-report';gpuReport.setAttribute('aria-live','polite');
  const inputs={};
  function gpuField(key,title,value,{min,max}={}){
    const label=document.createElement('label'),input=document.createElement('input');
    label.textContent=title;input.type='number';input.step='any';input.value=value;input.id='perf-gpu-'+key;
    if(min!==undefined)input.min=min;if(max!==undefined)input.max=max;
    label.htmlFor=input.id;label.append(input);gpuForm.append(label);inputs[key]=input;
  }
  for(const [k,title,value] of [['cx','Centre X',0],['cy','Centre Y',0],['cz','Centre Z',0],['nx','Direction X',0],['ny','Direction Y',0],['nz','Direction Z',1]])gpuField(k,title,value);
  gpuField('radius','Radius',1,{min:.00001});gpuField('strength','Strength',.35,{min:0,max:1});gpuField('pressure','Pressure',1,{min:0,max:1});
  function picker(key,title,values){
    const label=document.createElement('label'),select=document.createElement('select');
    label.textContent=title;select.id='perf-gpu-'+key;label.htmlFor=select.id;
    for(const [v,title] of values){const option=document.createElement('option');option.value=v;option.textContent=title;select.append(option);}
    label.append(select);gpuForm.append(label);inputs[key]=select;
  }
  picker('brush','Brush',[['draw','Draw'],['crease','Crease']]);picker('falloff','Falloff',[['smooth','Smooth'],['linear','Linear']]);
  const gpuButton=document.createElement('button');gpuButton.type='button';gpuButton.id='perf-gpu-sculpt-apply';gpuButton.textContent='Apply one sculpt dab';
  gpuForm.append(gpuButton,gpuReport);pagedForm.after(gpuForm);gpuForm.addEventListener('change',event=>event.stopPropagation());
  let gpuController=null;
  const cancelGpu=()=>gpuController?.abort();window.addEventListener('sculta-native-pause',cancelGpu);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelGpu();});
  gpuButton.onclick=async()=>{
    if(gpuController){cancelGpu();return;}
    gpuController=new AbortController();gpuButton.textContent='Cancel GPU sculpt dab';
    for(const input of Object.values(inputs))input.disabled=true;
    gpuReport.textContent='Computing one protected sculpt dab…';
    try{
      const read=key=>inputs[key].valueAsNumber;
      const r=await applySelectedGPUDab(view,{center:['cx','cy','cz'].map(read),normal:['nx','ny','nz'].map(read),radius:read('radius'),
        strength:read('strength'),pressure:read('pressure'),brush:inputs.brush.value,falloff:inputs.falloff.value},{signal:gpuController.signal});
      gpuReport.textContent=(r.backend==='webgl2-sculpt'?'WebGL2 sculpt':'CPU fallback')+' · '+r.changedVertices+' changed vertices · '+r.elapsedMs.toFixed(1)+' ms'+(r.changedVertices?' · Undo to restore.':'. No geometry changed.');
    }catch(e){gpuReport.textContent=e.message;}
    finally{gpuController=null;gpuButton.textContent='Apply one sculpt dab';for(const input of Object.values(inputs))input.disabled=false;}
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
      ...(d.pagesPreview?.pages?[`Scene pages ${d.pagesPreview.pages} · ${d.pagesPreview.hidden} meshes temporarily hidden · ${d.pagesPreview.triangles.toLocaleString()} preview tris`]:[]),
      ...(d.texturePreview?.entries?[`Texture preview ${d.texturePreview.entries} maps (${d.texturePreview.compressed??0} ETC2, ${d.texturePreview.streamed??0} coarse) · ${(d.texturePreview.bytes/1048576).toFixed(1)} MiB resident · ${(d.texturePreview.savedBytes/1048576).toFixed(1)} MiB smaller sampled maps`]:[]),
      ...(d.lods?.entries?[`Preview LODs ${d.lods.entries} (${d.lods.savedTriangles} triangles avoided)`]:[]),
      ...(d.governorScale<1?[`Auto scale ${Math.round(d.governorScale*100)}%`]:[]),
      d.over?'Over budget. Preview resolution reduced.':'Within budget'
    ].join(' · ');
  };
  apply(settings,false);
  panel.hidden=false;
}
