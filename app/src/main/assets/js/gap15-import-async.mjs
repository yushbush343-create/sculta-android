import {validateImport} from './gap15-interchange.mjs';
const MAX_INPUT=25*1024*1024,MAX_SYNC_FALLBACK=1024*1024;
const abortError=()=>new DOMException('Import cancelled.','AbortError');
const factory=typeof Worker==='function'?()=>new Worker(new URL('./gap15-import-worker.mjs',import.meta.url),{type:'module'}):null;
let serial=0;
const errorText=(error)=>String(error?.message??error).slice(0,512);

export function validateImportAsync(input,name,{signal,onProgress=()=>{},workerFactory=factory}={}){
  if(signal?.aborted)return Promise.reject(abortError());
  if(!(input instanceof ArrayBuffer)&&!ArrayBuffer.isView(input))return Promise.reject(TypeError('Import requires binary bytes.'));
  const source=input instanceof ArrayBuffer?new Uint8Array(input):new Uint8Array(input.buffer,input.byteOffset,input.byteLength);
  if(!source.byteLength||source.byteLength>MAX_INPUT)return Promise.reject(RangeError('Import byte budget exceeded.'));
  if(typeof name!=='string'||name.length>1024)return Promise.reject(TypeError('Invalid import filename.'));
  const id=++serial,length=source.byteLength,extension=name.toLowerCase().split('.').pop();
  // One bounded private copy is also the stable snapshot against caller mutation.
  const bytes=source.slice(),allowFallback=bytes.length<=MAX_SYNC_FALLBACK;
  return new Promise((resolve,reject)=>{
    let worker=null,done=false,last=-1,timer,timeout;
    const notify=(percent,stage,backend)=>{if(percent<=last)return;last=percent;try{onProgress({percent,stage,backend});}catch{/* UI observers cannot alter validation */}};
    const disposeWorker=()=>{if(!worker)return;worker.onmessage=null;worker.onerror=null;worker.onmessageerror=null;worker.terminate();worker=null;};
    const finish=(error,report,backend)=>{if(done)return;done=true;clearTimeout(timer);clearTimeout(timeout);disposeWorker();signal?.removeEventListener('abort',abort);if(error)reject(error);else if(signal?.aborted)reject(abortError());else{notify(100,'validated',backend);resolve(report);}};
    const abort=()=>finish(abortError());
    function validReport(report){
      return report&&typeof report==='object'&&report.format===extension&&['native','desktop-bridge'].includes(report.mode)
        &&(report.bytes===length||(extension==='usdz'&&Number.isInteger(report.totalBytes)&&report.totalBytes<=length));
    }
    const fallback=()=>{
      disposeWorker();
      if(!allowFallback)return finish(Error('A worker is required to validate this large import safely.'));
      // A second private copy is needed only for bounded small files because the
      // worker transport owns/detaches the first. Keep the original snapshot
      // available in smallFallback below.
      timer=setTimeout(()=>{
        if(done)return;
        try{const report=validateImport(smallFallback,name,{onProgress:(n,s)=>notify(n,s,'cpu-small')});finish(null,report,'cpu-small');}
        catch(error){finish(error);}
      },0);
    };
    const smallFallback=allowFallback?bytes.slice():null;
    signal?.addEventListener('abort',abort,{once:true});
    notify(0,'queued',workerFactory?'worker':'cpu-small');
    if(signal?.aborted){abort();return;}
    // Timer also handles broken worker transports that never send a response.
    timeout=setTimeout(()=>finish(Error('Import validation timed out.')),120000);
    if(!workerFactory){fallback();return;}
    try{
      worker=workerFactory();
      worker.onmessage=event=>{
        if(done||event.data?.id!==id)return;
        const data=event.data;
        if(Number.isInteger(data.progress)&&data.progress>0&&data.progress<100&&typeof data.stage==='string')notify(data.progress,data.stage.slice(0,80),'worker');
        else if(typeof data.error==='string')finish(Error(data.error.slice(0,512)));
        else if(data.report){if(validReport(data.report))finish(null,data.report,'worker');else finish(Error('Invalid import worker response.'));}
        else finish(Error('Invalid import worker response.'));
      };
      worker.onerror=worker.onmessageerror=fallback;
      worker.postMessage({id,bytes,name},[bytes.buffer]);
    }catch(error){fallback();}
  });
}
export class ImportPreflight{
  constructor(options={}){this.options=options;this.controller=null;}
  cancel(){this.controller?.abort();this.controller=null;}
  async check(bytes,name,options={}){
    this.cancel();const controller=this.controller=new AbortController();
    const signal=options.signal,abort=()=>controller.abort();
    if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
    try{
      const report=await validateImportAsync(bytes,name,{...this.options,...options,signal:controller.signal});
      if(this.controller!==controller||controller.signal.aborted)throw abortError();
      return report;
    }finally{signal?.removeEventListener('abort',abort);if(this.controller===controller)this.controller=null;}
  }
}
