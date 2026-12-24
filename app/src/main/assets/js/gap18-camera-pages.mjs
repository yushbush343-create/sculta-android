// A spatial manifest is enough to schedule one nearest real disk page. The
// current page remains authored and resident while the asynchronous read runs.
const validBounds=b=>Array.isArray(b)&&b.length===6&&b.every(Number.isFinite)&&b.slice(0,3).every((v,i)=>v<=b[i+3]);
const distance=(b,p)=>Math.hypot(...p.map((v,i)=>Math.max(b[i]-v,0,v-b[i+3])));
export function nearestArchivePage(manifest,target,current=-1,{hysteresis=.2,minImprovement=.01}={}){
 if(!Array.isArray(target)||target.length!==3||!target.every(Number.isFinite)||!manifest?.pages?.length||!manifest.pages.every(p=>validBounds(p.bounds)))throw Error('Archive lacks spatial bounds; create a new spatial archive before camera following.');
 const ds=manifest.pages.map(p=>distance(p.bounds,target));let best=0;for(let i=1;i<ds.length;i++)if(ds[i]<ds[best])best=i;
 if(current>=0&&current<ds.length&&ds[current]-ds[best]<=Math.max(minImprovement,ds[current]*hysteresis))return current;return best;
}
export class CameraPageFollower{
 constructor({manifest,current,target,pinned,load,onStatus=()=>{}}={}){Object.assign(this,{manifest,current,target,pinned,load,onStatus});this.pending=null;this.disposed=false;this.reschedule=false;}
 cancel(){this.pending?.controller.abort();}
 async tick(){
  if(this.disposed)return;const manifest=this.manifest(),current=this.current();
  if(!manifest||current<0||this.pinned()){this.cancel();return;}
  let next;try{next=nearestArchivePage(manifest,this.target(),current);}catch(e){this.onStatus(e.message);return;}
  if(this.pending){if(next!==this.pending.index||manifest.id!==this.pending.id||manifest.version!==this.pending.version){this.reschedule=true;this.cancel();}return;}
  if(next===current)return;const controller=new AbortController(),job={controller,index:next,id:manifest.id,version:manifest.version};this.pending=job;
  const validate=()=>!controller.signal.aborted&&!this.disposed&&!this.pinned()&&this.manifest()?.id===job.id&&this.manifest()?.version===job.version&&nearestArchivePage(this.manifest(),this.target(),this.current())===next;
  try{this.onStatus(`Loading camera page ${next+1}…`);await this.load(next,{signal:controller.signal,validate});this.onStatus(`Camera page ${next+1}/${manifest.pages.length} resident. Select or edit to pin this page.`);}
  catch(e){if(!controller.signal.aborted&&e?.name!=='AbortError')this.onStatus(e.message);}
  finally{if(this.pending===job)this.pending=null;if(this.reschedule&&!this.disposed){this.reschedule=false;queueMicrotask(()=>void this.tick());}}
 }
 dispose(){this.disposed=true;this.cancel();}
}
