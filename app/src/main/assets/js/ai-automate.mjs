// Worker controls expose capability discovery and durable job management only.
// Connection secrets are configured manually; no MCP operation returns/sets a token.
const need=host=>{if(!host.jobs)throw Error('AI worker client is unavailable.');return host.jobs;};
const id={type:'string',minLength:1,maxLength:64,description:'Job ID in the active project.'};
const tool=(name,description,read,properties,required,run)=>({name:'ai_'+name,description,read,properties,required,run});
export const tools=[
  tool('worker_health','List configured AI worker capabilities and availability. No credentials returned.',true,{},[],async host=>need(host).health()),
  tool('job_list','List saved AI jobs for the current project.',true,{},[],async host=>need(host).list()),
  tool('job_status','Read progress and manifest for a current-project AI job.',true,{id},['id'],async(host,args)=>need(host).status(args.id)),
  tool('job_cancel','Request cancellation of the current-project AI job.',false,{id},['id'],async(host,args,granted)=>{granted();return need(host).cancel(args.id);}),
  tool('job_resume','Resume cancelled, interrupted or failed AI work from its durable saved request.',false,{id},['id'],async(host,args,granted)=>{granted();return need(host).resume(args.id);})
];

export function mount(root,host){
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;return node;};
  const row=(text,control)=>{const label=el('label',text+' ');label.append(control);root.append(label);return control;};
  const url=el('input');url.type='text';url.autocomplete='off';url.placeholder='https://worker.example';
  url.value=host.jobs?.configuration().url||'';
  row('Worker URL',url);
  const token=el('input');token.type='password';token.autocomplete='off';token.placeholder='Worker token';row('Token (not saved)',token);
  const consent=el('input');consent.type='checkbox';row('Allow files to be processed by this exact worker',consent);
  const hint=el('p','Use a private worker and its token. Credentials remain in memory; reconnect after reopening. Jobs continue on the worker, not inside Android. No asset is uploaded without consent.');
  root.append(hint);
  const state=el('p','Worker not connected.');state.setAttribute('role','status');state.setAttribute('aria-live','polite');root.append(state);
  const list=el('div');root.append(list);
  const show=e=>{state.textContent=String(e?.message||e).slice(0,500);};
  const button=(label,run,parent=root)=>{const b=el('button',label);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await run();}catch(e){show(e);}finally{b.disabled=false;}});parent.append(b);return b;};
  let viewVersion=0;
  async function refresh(){
    const version=++viewVersion,jobs=need(host),p=host.project();
    const [health,statuses]=await Promise.all([jobs.health(),jobs.list()]);
    if(version!==viewVersion||p!==host.project())return;
    state.textContent='Worker API v'+health.version+' · '+health.providers.filter(p=>p.available).length+' preflight-ready / '+health.providers.length+' providers. Not an inference qualification.';
    list.replaceChildren();
    for(const provider of health.providers){
      list.append(el('p',provider.id+' · '+(provider.available?'preflight-ready':provider.reason||'unavailable')+' · '+provider.license));
      if(provider.learned)list.append(el('p',provider.executionBoundary==='linux-namespace-required'?'Learned inference requires a successful isolated Linux namespace preflight. No native fallback.':'Learned inference is not independently verified.'));
      if(provider.available&&provider.learned)list.append(el('p','Weights are checked again when executing. A ready adapter does not establish inference quality.'));
      if(provider.declaredRequirements)list.append(el('p','Requirements: '+provider.declaredRequirements));
    }
    for(const failure of health.unavailableModules??[])list.append(el('p','Unavailable module: '+failure.module+' · '+failure.reason));
    for(const job of statuses){
      const card=el('div');
      card.append(el('p',job.id+' · '+job.state+' · '+Math.round(job.progress*100)+'% · '+job.message));
      if(job.error)card.append(el('p',job.error));
      if(['queued','running'].includes(job.state))button('Cancel',async()=>{await jobs.cancel(job.id);await refresh();},card);
      if(['failed','interrupted','cancelled'].includes(job.state))button('Resume',async()=>{await jobs.resume(job.id);await refresh();},card);
      list.append(card);
    }
  }
  button('Connect worker',async()=>{
    const jobs=need(host);
    jobs.configure({url:url.value.trim(),token:token.value,consent:consent.checked});
    token.value='';consent.checked=false;
    await refresh();
  });
  button('Refresh jobs',refresh);
  button('Disconnect',()=>{++viewVersion;need(host).disconnect();list.replaceChildren();token.value='';consent.checked=false;state.textContent='Worker disconnected. Remote jobs remain saved.';});
}
