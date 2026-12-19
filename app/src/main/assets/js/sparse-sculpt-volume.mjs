// Phase 9 reference narrow-band storage. Unwritten samples are unknown, not
// outside. Distances are Float32 values in voxel units; reconstruction is separate.
const SIDE=8, CELLS=SIDE**3, MAX_CHUNKS=4096, MAX_BATCH=65536;

export class SparseCapacityError extends RangeError {}

function gridCoordinate(v){
 return Number.isInteger(v)&&v>=-2147483648&&v<=2147483647;
}
function coordinateCheck(x,y,z){
 if(!gridCoordinate(x)||!gridCoordinate(y)||!gridCoordinate(z))
  throw new RangeError('Sparse volume needs signed 32-bit integer grid coordinates.');
}
function address(x,y,z){
 const cx=Math.floor(x/SIDE),cy=Math.floor(y/SIDE),cz=Math.floor(z/SIDE);
 return {cx,cy,cz,key:cx+':'+cy+':'+cz,i:(x-cx*SIDE)+SIDE*((y-cy*SIDE)+SIDE*(z-cz*SIDE))};
}
function distanceCheck(distance){
 if(!Number.isFinite(distance)||!Number.isFinite(Math.fround(distance)))
  throw new RangeError('Sparse volume needs a finite Float32 distance.');
}
function shared(array){
 return typeof SharedArrayBuffer!=='undefined'&&array.buffer instanceof SharedArrayBuffer;
}

export class SparseSculptVolume {
 #chunks=new Map();
 #size=0;
 #limit;
 constructor({maxChunks=512}={}){
  if(!Number.isInteger(maxChunks)||maxChunks<1||maxChunks>MAX_CHUNKS)
   throw new RangeError('Sparse volume chunk budget must be 1 to '+MAX_CHUNKS+'.');
  this.#limit=maxChunks;
 }
 get stats(){
  return {chunks:this.#chunks.size,samples:this.#size,allocatedBytes:this.#chunks.size*CELLS*4};
 }
 get(x,y,z){
  coordinateCheck(x,y,z);
  const {key,i}=address(x,y,z),value=this.#chunks.get(key)?.values[i];
  return Number.isNaN(value)?undefined:value;
 }
 #put({key,cx,cy,cz,i},value){
  let chunk=this.#chunks.get(key);
  if(!chunk){
   const values=new Float32Array(CELLS).fill(NaN);
   chunk={cx,cy,cz,values,count:0};
   this.#chunks.set(key,chunk);
  }
  if(Number.isNaN(chunk.values[i])){chunk.count++;this.#size++;}
  chunk.values[i]=value;
 }
 set(x,y,z,value){
  coordinateCheck(x,y,z);distanceCheck(value);
  const at=address(x,y,z);
  if(!this.#chunks.has(at.key)&&this.#chunks.size>=this.#limit)throw new SparseCapacityError('Sparse volume chunk budget exceeded.');
  this.#put(at,value);
 }
 setMin(x,y,z,value){
  coordinateCheck(x,y,z);distanceCheck(value);
  const at=address(x,y,z),chunk=this.#chunks.get(at.key),d=Math.fround(value);
  if(!chunk){
   if(this.#chunks.size>=this.#limit)throw new SparseCapacityError('Sparse volume chunk budget exceeded.');
   this.#put(at,d);return true;
  }
  const old=chunk.values[at.i];
  if(!Number.isNaN(old)&&d>=old)return false;
  if(Number.isNaN(old)){chunk.count++;this.#size++;}
  chunk.values[at.i]=d;
  return true;
 }
 writeBatch(xyz,distances){
  if(!(xyz instanceof Int32Array)||!(distances instanceof Float32Array)||xyz.length!==3*distances.length||
    distances.length>MAX_BATCH||shared(xyz)||shared(distances))
   throw new TypeError('Sparse volume batch needs packed XYZ and Float32 distances (up to '+MAX_BATCH+' samples).');
  // The two-pass write limits temporary allocation to new chunk keys and never
  // partially changes earlier samples on invalid input or budget failure.
  const pending=new Set();
  for(let i=0;i<distances.length;i++){
   distanceCheck(distances[i]);
   const {key}=address(xyz[3*i],xyz[3*i+1],xyz[3*i+2]);
   if(this.#chunks.has(key))continue;
   pending.add(key);
   if(this.#chunks.size+pending.size>this.#limit)throw new SparseCapacityError('Sparse volume chunk budget exceeded.');
  }
  for(let i=0;i<distances.length;i++)
   this.#put(address(xyz[3*i],xyz[3*i+1],xyz[3*i+2]),distances[i]);
 }
 clear(x,y,z){
  coordinateCheck(x,y,z);
  const {key,i}=address(x,y,z),chunk=this.#chunks.get(key);
  if(!chunk||Number.isNaN(chunk.values[i]))return false;
  chunk.values[i]=NaN;chunk.count--;this.#size--;
  if(!chunk.count)this.#chunks.delete(key);
  return true;
 }
 applyBlockSigns({origin,side,values,count}={}){
  if(!Array.isArray(origin)||origin.length!==3||!origin.every(v=>gridCoordinate(v)&&v%SIDE===0)||
    side!==SIDE||!(values instanceof Float32Array)||values.length!==CELLS||shared(values))
   throw new TypeError('Invalid signed sparse block.');
  const {key}=address(...origin),chunk=this.#chunks.get(key);
  if(!chunk||count!==chunk.count)throw new Error('Signed sparse block has different sample occupancy.');
  for(let i=0;i<CELLS;i++){
   const before=chunk.values[i],after=values[i];
   if(Number.isNaN(before)!==Number.isNaN(after))throw new Error('Signed sparse block changed sample occupancy.');
   if(!Number.isNaN(before)&&Math.abs(before)!==Math.abs(after))throw new Error('Signed sparse block changed a sample magnitude.');
  }
  chunk.values.set(values);
 }
 #orderedChunks(){
  return [...this.#chunks.values()].sort((a,b)=>a.cz-b.cz||a.cy-b.cy||a.cx-b.cx);
 }
 *chunks(){
  for(const {cx,cy,cz,values,count} of this.#orderedChunks())
   yield {origin:[cx*SIDE,cy*SIDE,cz*SIDE],side:SIDE,count,values:values.slice()};
 }
 *samples(){
  for(const {cx,cy,cz,values} of this.#orderedChunks())for(let i=0;i<CELLS;i++){
   if(!Number.isNaN(values[i]))yield [cx*SIDE+i%SIDE,cy*SIDE+Math.floor(i/SIDE)%SIDE,cz*SIDE+Math.floor(i/(SIDE*SIDE)),values[i]];
  }
 }
}
