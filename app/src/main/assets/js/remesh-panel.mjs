import {planRemesh} from './remesh-core.mjs';

export function bindRemeshPanel(getView, notify, protectScene) {
  const el = key => document.getElementById('remesh-'+key);
  const dialog = el('dialog'),standardWarning=el('warning').textContent;
  let worker, timer, pending;
  function stop() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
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
    el('warning').textContent=sparse
      ? 'Experimental: use one closed mesh. Masks, face sets, vertex colors and UV0 base textures are projected and may shift. Other material maps and weights are not retained. Thin features can disappear.'
      : standardWarning;
    try {
      const view = getView();
      if(sparse&&el('scope').value==='all')throw Error('Sparse preview supports one closed mesh. Use Standard for fusion.');
      const density=el('density');
      density.querySelector('option[value="auto"]').disabled=!sparse;
      if(!sparse&&density.value==='auto')density.value='24';
      const auto=sparse&&density.value==='auto',resolution=auto?'auto':Number(density.value);
      const budget = el('budget').valueAsNumber;
      const job = view.captureRemesh(el('scope').value === 'all',{vertexColors:sparse,baseTexture:sparse});
      const plan = planRemesh(job.parts,auto?16:resolution,budget,{estimateScanlines:!sparse});
      el('name').textContent = view.selectedObject.name || 'Selected mesh';
      const grid=auto?'Try 40, 24, then 16 cells. Keep the first grid that fits.':`Voxel ${plan.voxel.toPrecision(3)} local units. Box estimate ≈ ${plan.estimate} triangles.`;
      el('plan').textContent = `${job.parts.length} part(s) · ${plan.vertices} vertices · ${plan.triangles} triangles. ${grid}`;
      report('Preview checks the actual triangle count before applying.');
      el('preview').disabled = false;
      return {job,resolution,budget,method,preserve:el('volume').checked};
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
    const {job,resolution,budget,preserve,method} = request;
    try {
      const task = new Worker(new URL('./remesh-worker.mjs',import.meta.url),{type:'module'});
      worker = task;
      el('preview').disabled = true;
      report('Building surface… Cancel to stop.');
      timer = setTimeout(() => fail('Timed out. Try a coarser grid.'),30000);
      task.onerror = () => { if (worker===task) fail('Worker failed. Try a smaller mesh.'); };
      task.onmessage = ({data}) => {
        if (worker!==task) return;
        if (data.error) return fail(data.error);
        if(data.progress){
          const {stage,resolution,completed,total}=data.progress;
          const label={sample:'Sampling triangles',sign:'Classifying sparse blocks',surface:'Building surface',attributes:'Projecting attributes'}[stage];
          if(label)report(`${label} · ${resolution} cells · ${completed}/${total}`);
          return;
        }
        stop();
        pending = {job,result:data};
        el('preview').hidden = true;
        el('apply').hidden = false;
        const change = Math.round(10000*(data.volume/data.originalVolume-1))/100;
        report(`${method==='sparse'?'Sparse preview · '+data.resolution+' cells · ':''}Watertight · ${data.positions.length/3} vertices · ${data.indices.length/3} triangles · volume change ${change.toFixed(2)}%`);
      };
      task.postMessage({parts:job.parts,resolution,budget,preserve,method});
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
