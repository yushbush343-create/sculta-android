// Mutable uniform grid over a fixed position buffer. Rebuild after topology changes.
export class SculptSpatialIndex {
  constructor(positions, cellSize) {
    if (!(positions instanceof Float32Array || positions instanceof Float64Array) || positions.length%3 || !Number.isFinite(cellSize) || cellSize<=0) throw new TypeError('Invalid spatial index inputs.');
    this.positions=positions; this.cellSize=cellSize; this.cells=new Map(); this.keys=[];
    this.update(Array.from({length:positions.length/3},(_,i)=>i));
  }
  update(ids) {
    const changes=[];
    for(const id of new Set(ids)) {
      if(!Number.isInteger(id)||id<0||id>=this.positions.length/3) throw new RangeError('Invalid vertex ID.');
      const coords=Array.from(this.positions.subarray(id*3,id*3+3),v=>Math.floor(v/this.cellSize));
      if(!coords.every(Number.isSafeInteger)) throw new RangeError('Invalid vertex cell.');
      changes.push([id,coords.join(':')]);
    }
    for(const [id,key] of changes) {
      const old=this.keys[id]; if(old===key) continue;
      if(old!==undefined) {const bucket=this.cells.get(old); bucket.delete(id); if(!bucket.size) this.cells.delete(old);}
      if(!this.cells.has(key)) this.cells.set(key,new Set());
      this.cells.get(key).add(id); this.keys[id]=key;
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
