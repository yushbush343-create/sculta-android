import {planRemesh,REMESH_CELLS} from './remesh-core.mjs';

/** sculta_remesh: standard voxel remesh of the selected mesh (or a fusion) as one undo step. */
export async function runRemeshTool(view,{cells=40,budget=40000,detail=true,preserve_volume=true,fuse=false}={},granted=()=>{}){
  if(!REMESH_CELLS.includes(cells))throw Error(`cells must be one of ${REMESH_CELLS.join(', ')}.`);
  const job=view.captureRemesh(fuse);
  planRemesh(job.parts,cells,budget);
  const before=job.parts.reduce((n,p)=>n+p.indices.length/3,0);
  const worker=new Worker(new URL('./remesh-worker.mjs',import.meta.url),{type:'module'});
  let timer,result;
  try{
    result=await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('Remesh timed out. Try fewer cells.')),90000);
      worker.onerror=()=>reject(Error('Remesh worker failed. Try a smaller mesh.'));
      worker.onmessage=({data})=>data?.error?reject(Error(data.error)):data?.positions?resolve(data):null;
      worker.postMessage({parts:job.parts,resolution:cells,budget,preserve:preserve_volume,detail,method:'standard'},job.parts.flatMap(p=>[p.positions.buffer,p.indices.buffer]));
    });
  }finally{clearTimeout(timer);worker.terminate();}
  granted();
  view.applyRemesh(job,result);
  return {trianglesBefore:before,triangles:result.indices.length/3,vertices:result.positions.length/3,cells,
    ...(result.rawTriangles?{reducedFrom:result.rawTriangles}:{}),...(result.closed?{closedIntoSolids:true}:{volumeChangePercent:Math.round(1e4*(result.volume/result.originalVolume-1))/100}),undo:'one viewport history item'};
}

export function bindRemeshPanel(getView, notify, protectScene) {
  const el = key => document.getElementById('remesh-'+key);
  const dialog = el('dialog'),standardWarning=el('warning').textContent;
  let worker, timer, pending;
  const signing=new Map();
  function stop() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    for(const signer of signing.values())signer.terminate();
    signing.clear();
    pending = null;
    el('preview').hidden = false;
    el('apply').hidden = true;
  }
  function report(text, error=false) {
    el('result').textContent = text;
    el('result').dataset.error = String(error);
  }
  function prepare() {
    stop();
    el('preview').disabled = true;
    el('plan').textContent = '';
    const method=el('method').value, sparse=method==='sparse';
    const signMode=sparse?el('sign-mode').value:'winding';
    el('sign-row').hidden=!sparse;
    el('adaptive-row').hidden=!sparse;
    el('local-shells-row').hidden=!sparse;
    el('mixed-cells-row').hidden=!sparse;
    el('hierarchical-row').hidden=!sparse;
    el('parallel-row').hidden=!sparse;
    el('detail-row').hidden=sparse;
    for(const option of el('density').options)if(Number(option.value)>40)option.disabled=sparse;
    if(sparse&&Number(el('density').value)>40)el('density').value='40';
    el('budget').max=sparse?'40000':'80000';
    el('warning').textContent=sparse
      ? 'Experimental: use one closed mesh. Masks, face sets, vertex colors and supported textures on UV0/UV1 are projected and may shift. Retains up to eight material slots with supported maps; skin weights are not retained. Thin features can disappear.'
      : standardWarning;
    try {
      const view = getView();
      if(sparse&&el('scope').value==='all')throw Error('Sparse preview supports one closed mesh. Use Standard for fusion.');
      const density=el('density');
      density.querySelector('option[value="auto"]').disabled=!sparse;
      if(!sparse&&density.value==='auto')density.value='24';
      const auto=sparse&&density.value==='auto',resolution=auto?'auto':Number(density.value);
      const budget = Math.min(el('budget').valueAsNumber,sparse?40000:Infinity);
      const job = view.captureRemesh(el('scope').value === 'all',{vertexColors:sparse,baseTexture:sparse});
      const adaptiveDensity=sparse&&el('adaptive').checked,localShells=sparse&&el('local-shells').checked;
      const mixedCells=sparse&&el('mixed-cells').checked,hierarchicalField=sparse&&el('hierarchical').checked;
      if(hierarchicalField&&(adaptiveDensity||el('parallel').checked))
        throw Error('Hierarchical sampling cannot combine with flat-detail reduction or parallel signing.');
      if(mixedCells&&adaptiveDensity)throw Error('Choose mixed-size cells or flat-detail reduction, not both.');
      const plan = planRemesh(job.parts,auto?16:resolution,budget,{estimateScanlines:!sparse});
      el('name').textContent = view.selectedObject.name || 'Selected mesh';
      const grid=hierarchicalField&&localShells?'Sample each separated solid independently, using fine samples only near its surface.':hierarchicalField?(mixedCells?'Sample the surface adaptively, then coarsen supported flat patches.':'Check coarse blocks first; use fine cells only near the surface.'):mixedCells&&localShells?'Each separate solid gets its own grid, with larger cells on flat patches.':mixedCells?'Flat patches may use 2× cells; curved areas stay at the chosen density.':localShells?'One grid per solid (2–8 well-separated solids in one mesh).':auto?'Try 40, 24, then 16 cells. Keep the first grid that fits.':`Voxel ${plan.voxel.toPrecision(3)} local units. Box estimate ≈ ${plan.estimate} triangles.`;
      el('plan').textContent = `${job.parts.length} part(s) · ${plan.vertices} vertices · ${plan.triangles} triangles. ${grid}`;
      report('Preview checks the actual triangle count before applying.');
      el('preview').disabled = false;
      return {job,resolution,budget,method,detail:!sparse&&el('detail').checked,preserve:el('volume').checked,signMode,adaptiveDensity,localShells,mixedCells,hierarchicalField,parallel:sparse&&el('parallel').checked};
    } catch(error) { report(error.message,true); }
  }
  function fail(message) {
    stop();
    el('preview').disabled = false;
    report(message+' Original scene unchanged.',true);
  }
  el('open').onclick = () => {
    el('scope').value = 'one';
    el('method').value = 'standard';
    el('parallel').checked = false;
    el('sign-mode').value='winding';
    el('adaptive').checked=false;
    el('local-shells').checked=false;
    el('mixed-cells').checked=false;
    el('hierarchical').checked=false;
    dialog.showModal();
    prepare();
  };
  dialog.oninput = prepare;
  dialog.oncancel = stop;
  dialog.onclose = stop;
  el('cancel').onclick = () => { stop(); dialog.close(); };
  el('preview').onclick = () => {
    const request = prepare();
    if (!request) return;
    const {job,resolution,budget,preserve,detail,method,parallel,signMode,adaptiveDensity,localShells,mixedCells,hierarchicalField}=request;
    try {
      const task = new Worker(new URL('./remesh-worker.mjs',import.meta.url),{type:'module'});
      worker = task;
      el('preview').disabled = true;
      report('Building surface… Cancel to stop.');
      timer = setTimeout(() => { if(worker===task)fail('Timed out. Try a coarser grid.'); },method==='sparse'?30000:90000);
      task.onerror = () => { if (worker===task) fail('Worker failed. Try a smaller mesh.'); };
      task.addEventListener('messageerror', () => { if(worker===task)fail('Remesh worker data could not be read.'); });
      task.onmessage = ({data}) => {
        if (worker!==task) return;
        if (!data||typeof data!=='object')return fail('Remesh worker data could not be read.');
        if (data.error) return fail(data.error);
        if(Number.isInteger(data.signCancel)){
          signing.get(data.signCancel)?.terminate();signing.delete(data.signCancel);
          return;
        }
        if(data.signRequest){
          const {id,blocks,triangles,settings}=data.signRequest;
          const send=(reply,transfer=[])=>{if(worker===task)task.postMessage({signReply:{id,...reply}},transfer);};
          if(!parallel||signing.size>=2){send({error:'Parallel signing is unavailable.'});return;}
          let signer;
          try{
            signer=new Worker(new URL('./sparse-sign-worker.mjs',import.meta.url),{type:'module'});
            signing.set(id,signer);
            const done=(reply,transfer)=>{
              if(worker!==task||signing.get(id)!==signer)return;
              signing.delete(id);signer.terminate();send(reply,transfer);
            };
            signer.onmessage=({data:reply})=>done(reply,reply.blocks?.map(block=>block.values.buffer));
            signer.onerror=()=>done({error:'Sparse sign worker failed.'});
            signer.onmessageerror=()=>done({error:'Sparse sign worker data could not be read.'});
            signer.postMessage({blocks,triangles,settings},[triangles.buffer,...blocks.map(block=>block.values.buffer)]);
          }catch(error){
            if(signer){signing.delete(id);signer.terminate();}
            send({error:error.message});
          }
          return;
        }
        if(data.progress){
          const {stage,resolution,completed,total,shell,shellCount,visited,processedCells,totalCells}=data.progress;
          const label={sample:'Sampling triangles',sign:'Classifying sparse blocks',surface:'Building surface',attributes:'Projecting attributes'}[stage];
          const detail=Number.isInteger(visited)?visited.toLocaleString()+' blocks checked':
            Number.isInteger(processedCells)?processedCells.toLocaleString()+'/'+totalCells.toLocaleString()+' grid cells processed':completed+'/'+total;
          if(label)report(`${label} · ${resolution} cells · ${shell?`shell ${shell}/${shellCount} · `:''}${detail}`);
          return;
        }
        stop();
        pending = {job,result:data};
        el('preview').hidden = true;
        el('apply').hidden = false;
        const change = Math.round(10000*(data.volume/data.originalVolume-1))/100;
        const parallelLabel=data.signMode==='scanline'?' · Scanline signing'+(data.scanAxis?' ('+data.scanAxis.toUpperCase()+')':'')+(data.signingWorkers===2?' · 2 signing workers':data.parallelFallback?' · serial fallback':''):data.signingWorkers===2?' · 2 signing workers':data.parallelFallback?' · serial fallback':'';
        if(data.parallelFallbackReason)console.info('Sparse parallel signing:',data.parallelFallbackReason);
        const gridLabel=data.sharedShellCount?` · ${data.sharedShellCount} solids on one grid`:data.shellVoxels?` · ${data.shellVoxels.length} separate grids (voxel sizes: ${data.shellVoxels.map(v=>v.toPrecision(3)).join(', ')})`:'';
        const fieldLabel=data.hierarchicalStats?` · Hierarchical field: ${data.hierarchicalStats.samples} signed samples`+
          (data.hierarchicalStats.analyticSamples?` (${data.hierarchicalStats.analyticSamples} from certified planes)`:'')+
          (data.hierarchicalStats.compactedBlocks?` · ${data.hierarchicalStats.compactedBlocks} compact field blocks`:''):'';
        const mixedLabel=data.mixedCells?` · ${data.mixedCells.coarseCells} coarse cells · ${data.mixedCells.fineCells} fine cells`:'';
        const boundaryLabel=data.mixedCells?.protectedCells?' · '+data.mixedCells.protectedCells+' kept near attribute boundaries':'';
        const reduced=data.rawTriangles>data.indices.length/3?` · reduced from ${data.rawTriangles} triangles · sampled deviation ${data.sampleDeviation.toPrecision(2)} before volume scaling`:'';
        const uvRetry=data.poleUvFallback||data.wrappedUvFallback?' · Used regular surface cells to prevent flattened UVs.':data.uvBudgetRetried?' · Used a '+data.uvBudgetRetried+'-triangle target to avoid collapsed UVs.':'';
        const uvNotice=data.wrappedUvSeams
          ? ' · Wrapped UV seams detected. '+(data.wrappedUvCollapsedFaces>0
            ? `${data.wrappedUvCollapsedFaces} ${data.wrappedUvCollapsedFaces===1?'face has':'faces have'} flattened UVs and may smear the texture. ` : '')+(data.wrappedUvStretchFaces>0
            ? data.wrappedUvStretchFaces+' faces span over half a UV unit. ' : '')+(data.mixedCells
            ? 'Mixed cells can shift textures; compare with Mixed-size surface cells off.'
            : adaptiveDensity?'Detail reduction can shift the seam; check the texture before applying.'
              :'Check texture alignment before applying.')
          : '';
        const wasmLabel=data.boundary?' · '+data.boundary.transport.toUpperCase()+' input '+Math.ceil(data.boundary.inputBytes/1024)+' KiB · WASM source '+data.boundary.sourceEvalMs.toFixed(1)+' ms, remesh '+data.boundary.remeshEvalMs.toFixed(1)+' ms':'';
        report(`${method==='sparse'?'Sparse preview · '+data.resolution+' cells'+gridLabel+parallelLabel+fieldLabel+mixedLabel+boundaryLabel+' · ':''}Watertight · ${data.positions.length/3} vertices · ${data.indices.length/3} triangles${reduced} · ${data.closed?'open or overlapping parts closed into solids':`volume change ${change.toFixed(2)}%`}${uvRetry}${uvNotice}${wasmLabel}`);
      };
      // The preview snapshots own these arrays. Apply checks the live geometry versions,
      // while retaining the attribute snapshots to detect in-place paint and UV changes.
      const transfer=job.parts.flatMap(part=>[part.positions.buffer,part.indices.buffer]);
      task.postMessage({parts:job.parts,resolution,budget,preserve,detail,method,parallel,signMode,adaptiveDensity,localShells,mixedCells,hierarchicalField},transfer);
    } catch(error) { fail(error.message); }
  };
  el('apply').onclick = async () => {
    if (!pending) return;
    try {
      const job=pending;
      await protectScene();
      if(job!==pending) return;
      const count = pending.result.indices.length/3;
      getView().applyRemesh(pending.job,pending.result);
      dialog.close();
      notify(`Remeshed · ${count} triangles. Undo remesh restores the originals.`);
    } catch(error) { fail(error.message); }
  };
  el('undo').onclick = () => {
    const view = getView();
    try {
      if (view.editHistory.at(-1)?.kind === 'remesh' && view.stepHistory('undo','viewport')) notify('Original geometry restored.');
    } catch (error) { notify(error.message,true); }
  };
}
