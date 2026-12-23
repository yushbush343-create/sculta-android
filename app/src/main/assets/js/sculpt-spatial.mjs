// Mutable uniform grid over a fixed position buffer. Rebuild after topology changes.
export class SculptSpatialIndex {
  constructor(positions, cellSize) {
    if (!(positions instanceof Float32Array || positions instanceof Float64Array) || positions.length%3 || !Number.isFinite(cellSize) || cellSize<=0) throw new TypeError('Invalid spatial index inputs.');
    this.positions=positions; this.cellSize=cellSize; this.cells=new Map(); this.keys=[];
    for(let id=0;id<positions.length/3;id++) this.insert(id,this.keyFor(id));
  }
  keyFor(id) {
    const p=this.positions, i=id*3, size=this.cellSize;
    const x=Math.floor(p[i]/size), y=Math.floor(p[i+1]/size), z=Math.floor(p[i+2]/size);
    if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||!Number.isSafeInteger(z)) throw new RangeError('Invalid vertex cell.');
    return `${x}:${y}:${z}`;
  }
  insert(id,key) {
    let bucket=this.cells.get(key);
    if(!bucket) {bucket=new Set();this.cells.set(key,bucket);}
    bucket.add(id);this.keys[id]=key;
  }
  update(ids) {
    const changes=[];
    for(const id of new Set(ids)) {
      if(!Number.isInteger(id)||id<0||id>=this.positions.length/3) throw new RangeError('Invalid vertex ID.');
      changes.push([id,this.keyFor(id)]);
    }
    for(const [id,key] of changes) {
      const old=this.keys[id]; if(old===key) continue;
      if(old!==undefined) {const bucket=this.cells.get(old); bucket.delete(id); if(!bucket.size) this.cells.delete(old);}
      this.insert(id,key);
    }
  }
  query(center,radius) {
    if(!Array.isArray(center)||center.length!==3||!center.every(Number.isFinite)||!Number.isFinite(radius)||radius<=0) throw new RangeError('Invalid spatial query.');
    const lo=center.map(v=>Math.floor((v-radius)/this.cellSize)), hi=center.map(v=>Math.floor((v+radius)/this.cellSize));
    const result=[]; const p=this.positions;
    const visit=id=>{if(Math.hypot(p[id*3]-center[0],p[id*3+1]-center[1],p[id*3+2]-center[2])<radius) result.push(id);};
    const volume=hi.reduce((n,v,i)=>n*(v-lo[i]+1),1);
    if(!lo.concat(hi).every(Number.isSafeInteger)||volume>this.cells.size) {
      for(const bucket of this.cells.values()) for(const id of bucket) visit(id);
    } else {
      for(let x=lo[0];x<=hi[0];x++) for(let y=lo[1];y<=hi[1];y++) for(let z=lo[2];z<=hi[2];z++) for(const id of this.cells.get(`${x}:${y}:${z}`)??[]) visit(id);
    }
    return result.sort((a,b)=>a-b);
  }
}

// Single active attribute cache. Version changes invalidate external edits.
export class SculptSpatialCache {
  clear() { this.entry=null; }
  acquire(attribute,cellSize) {
    const e=this.entry;
    if(e && e.attribute===attribute && e.version===attribute.version && e.index.positions===attribute.array && cellSize>=e.index.cellSize/2 && cellSize<=e.index.cellSize*2) return e.index;
    const index=new SculptSpatialIndex(attribute.array,cellSize);
    this.entry={attribute,version:attribute.version,index}; return index;
  }
  refit(attribute,ids) {
    const e=this.entry;
    if(e?.attribute!==attribute || e.index.positions!==attribute.array || attribute.version!==e.version+1) return;
    try { e.index.update(ids); }
    catch(error) {
      if(!(error instanceof RangeError))throw error;
      // A finite edit can still exceed the index's integer cell range.
      this.clear(); return;
    }
    this.markCurrent(attribute,e.index);
  }
  markCurrent(attribute,index) {
    const e=this.entry;
    if(e?.attribute===attribute && e.index===index && index.positions===attribute.array && attribute.version===e.version+1) e.version=attribute.version;
  }
}
