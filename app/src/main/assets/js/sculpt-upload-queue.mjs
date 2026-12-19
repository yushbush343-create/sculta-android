// Offer small buffer updates only around the renderer call. If an attribute
// was not actually drawn, or another edit advanced its version, let Three
// upload the whole buffer instead of losing a pending write.
export class SculptUploadQueue {
  #observed=new WeakMap();
  #pending=new Map();

  mark(attribute,vertices){
    if(!attribute||attribute.isInterleavedBufferAttribute||![1,3].includes(attribute.itemSize)||
       !(attribute.array instanceof Float32Array)||attribute.count<4096||
       typeof attribute.onUpload!=='function'||typeof attribute.addUpdateRange!=='function')return;
    let state=this.#observed.get(attribute);
    if(!state){
      state={};
      this.#observed.set(attribute,state);
      const original=attribute.onUploadCallback;
      attribute.onUpload(function(){
        state.array=this.array;state.version=this.version;
        original?.call(this);
      });
    }
    const previous=this.#pending.get(attribute);
    const version=attribute.version,array=attribute.array;
    const recent=previous?.version===version-1&&previous.array===array;
    const entry=recent?previous:{dirty:new Set(),full:state.version!==version-1||state.array!==array};
    entry.version=version;entry.array=array;
    const limit=Math.min(attribute.count/4,4096);
    if(!entry.full)for(const v of vertices){
      if(!Number.isInteger(v)||v<0||v>=attribute.count){entry.full=true;break;}
      entry.dirty.add(v);
      if(entry.dirty.size>limit){entry.full=true;break;}
    }
    this.#pending.set(attribute,entry);
  }

  begin(){
    if(!this.#pending.size)return;
    const installed=[];
    for(const [attribute,entry] of this.#pending){
      if(entry.full||!entry.dirty.size||entry.array!==attribute.array||entry.version!==attribute.version||
         attribute.updateRanges.length)continue;
      const runs=[];
      for(const id of [...entry.dirty].sort((a,b)=>a-b)){
        const width=attribute.itemSize,start=width*id,last=runs.at(-1);
        if(last&&last.start+last.count===start)last.count+=width;
        else runs.push({start,count:width});
        if(runs.length>48)break;
      }
      if(runs.length>48)continue;
      for(const {start,count} of runs)attribute.addUpdateRange(start,count);
      installed.push([attribute,new Set(attribute.updateRanges)]);
    }
    this.#pending.clear();
    if(installed.length)return ()=>{
      // Three clears consumed ranges itself. Remove ours when an attribute
      // wasn't drawn, without dropping any ranges owned by another operation.
      for(const [attribute,ours] of installed)for(let i=attribute.updateRanges.length-1;i>=0;i--)
        if(ours.has(attribute.updateRanges[i]))attribute.updateRanges.splice(i,1);
    };
  }
}
