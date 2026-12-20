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

function bitCount(n){
 n-=n>>>1&0x55555555;
 n=(n&0x33333333)+(n>>>2&0x33333333);
 return ((n+(n>>>4)&0x0f0f0f0f)*0x01010101)>>>24;
}
function packedEntries(chunk,visit){
 let slot=0;
 for(let w=0;w<chunk.bits.length;w++){
  let bits=chunk.bits[w];
  while(bits){
   const bit=bits&-bits,index=w*32+31-Math.clz32(bit);
   visit(index,slot++);
   bits^=bit;
  }
 }
}
function denseValues(chunk){
 if(chunk.values)return chunk.values.slice();
 const values=new Float32Array(CELLS).fill(NaN);
 packedEntries(chunk,(index,slot)=>{values[index]=chunk.packed[slot];});
 return values;
}
function densify(chunk){
 if(chunk.values)return;
 chunk.values=denseValues(chunk);
 delete chunk.packed;delete chunk.bits;delete chunk.offsets;
}
function sampleValue(chunk,i){
 if(!chunk)return undefined;
 if(chunk.values)return chunk.values[i];
 const word=i>>>5,flag=1<<(i&31),bits=chunk.bits[word];
 return bits&flag?chunk.packed[chunk.offsets[word]+bitCount(bits&(flag-1))]:undefined;
}

// The hierarchical walk has a bounded lattice. Keep its crossing order in
// fixed-size chunks without retaining a JS array and three numbers per cell.
const CANDIDATE_CHUNK=512;
export class SparseCandidateCells {
 #chunks=[];
 #origin;
 #size;
 #length=0;
 constructor(origin,size){
  if(!Array.isArray(origin)||origin.length!==3||!Array.from(origin).every(gridCoordinate)||
     !Number.isInteger(size)||size<2||size>128||origin.some(v=>!gridCoordinate(v+size-1)))
   throw new RangeError('Invalid sparse candidate grid.');
  this.#origin=origin.slice();this.#size=size;
 }
 get length(){return this.#length;}
 get allocatedBytes(){return this.#chunks.length*CANDIDATE_CHUNK*Uint32Array.BYTES_PER_ELEMENT;}
 append(x,y,z){
  const size=this.#size;
  if(![x,y,z].every(i=>Number.isInteger(i)&&i>=0&&i<size))
   throw new RangeError('Sparse candidate cell is outside its grid.');
  if(this.#length>=size**3)throw new SparseCapacityError('Sparse candidate cell budget exceeded.');
  const slot=this.#length%CANDIDATE_CHUNK;
  if(!slot)this.#chunks.push(new Uint32Array(CANDIDATE_CHUNK));
  this.#chunks.at(-1)[slot]=x+size*(y+size*z);
  this.#length++;
 }
 *[Symbol.iterator](){
  const size=this.#size,[ox,oy,oz]=this.#origin;
  for(let i=0;i<this.#length;i++){
   const q=this.#chunks[Math.floor(i/CANDIDATE_CHUNK)][i%CANDIDATE_CHUNK];
   const z=Math.floor(q/(size*size)),y=Math.floor(q/size)%size;
   yield [ox+q%size,oy+y,oz+z];
  }
 }
}

// Reconstruction needs only membership for previously visited cells, not a
// distance or a string key per cell. Allocate 64 bytes per occupied 8³ block.
export class SparseCellVisits {
 #blocks=new Map();
 #count=0;
 #lastKey;
 #lastBlock;
 #limit;
 #limitMessage;
 constructor(limit,limitMessage){
  this.#limit=limit;this.#limitMessage=limitMessage;
 }
 get size(){return this.#count;}
 get stats(){
  return {cells:this.#count,blocks:this.#blocks.size,allocatedBytes:this.#blocks.size*CELLS/8};
 }
 mark(x,y,z){
  coordinateCheck(x,y,z);
  const cx=x>>3,cy=y>>3,cz=z>>3,base=131072,bias=65536;
  const within=v=>v>=-bias&&v<bias;
  const key=within(cx)&&within(cy)&&within(cz)?
   ((cx+bias)*base+cy+bias)*base+cz+bias:cx+':'+cy+':'+cz;
  const i=(x&7)+8*(y&7)+64*(z&7),word=i>>>5,flag=1<<(i&31);
  let block=key===this.#lastKey?this.#lastBlock:this.#blocks.get(key);
  if(block&&(block[word]&flag))return false;
  if(this.#count>=this.#limit)throw new SparseCapacityError(this.#limitMessage);
  if(!block){block=new Uint32Array(CELLS/32);this.#blocks.set(key,block);}
  this.#lastKey=key;this.#lastBlock=block;
  block[word]|=flag;this.#count++;
  return true;
 }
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
  let allocatedBytes=0;
  for(const c of this.#chunks.values())allocatedBytes+=c.values?.byteLength??c.packed.byteLength+c.bits.byteLength+c.offsets.byteLength;
  return {chunks:this.#chunks.size,samples:this.#size,allocatedBytes};
 }
 get(x,y,z){
  coordinateCheck(x,y,z);
  const {key,i}=address(x,y,z),value=sampleValue(this.#chunks.get(key),i);
  return Number.isNaN(value)?undefined:value;
 }
 // Most reconstruction cells are entirely inside one 8³ chunk. Keep the
 // standard corner order and preserve unknowns even in compacted chunks.
 readCell(x,y,z,out=new Array(8)){
  coordinateCheck(x,y,z);
  if(!Array.isArray(out)||out.length!==8)throw new TypeError('Use eight sparse cell sample slots.');
  if((x&7)===7||(y&7)===7||(z&7)===7){
   coordinateCheck(x+1,y+1,z+1);
   for(let n=0;n<8;n++)out[n]=this.get(x+(n&1),y+(n>>>1&1),z+(n>>>2));
   return out;
  }
  const {key,i}=address(x,y,z),chunk=this.#chunks.get(key);
  if(!chunk)return out.fill(undefined);
  for(let n=0;n<8;n++){
   const value=sampleValue(chunk,i+(n&1)+8*(n>>>1&1)+64*(n>>>2));
   out[n]=Number.isNaN(value)?undefined:value;
  }
  return out;
 }
 #put({key,cx,cy,cz,i},value){
  let chunk=this.#chunks.get(key);
  if(!chunk){
   const values=new Float32Array(CELLS).fill(NaN);
   chunk={cx,cy,cz,values,count:0};
   this.#chunks.set(key,chunk);
  }
  densify(chunk);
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
  const old=sampleValue(chunk,at.i),empty=old===undefined||Number.isNaN(old);
  if(!empty&&d>=old)return false;
  densify(chunk);
  if(empty){chunk.count++;this.#size++;}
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
  const old=sampleValue(chunk,i);
  if(old===undefined||Number.isNaN(old))return false;
  densify(chunk);chunk.values[i]=NaN;chunk.count--;this.#size--;
  if(!chunk.count)this.#chunks.delete(key);
  return true;
 }
 #validateBlockSigns({origin,side,values,count}={}){
  if(!Array.isArray(origin)||origin.length!==3||!origin.every(v=>gridCoordinate(v)&&v%SIDE===0)||
    side!==SIDE||!(values instanceof Float32Array)||values.length!==CELLS||shared(values))
   throw new TypeError('Invalid signed sparse block.');
  const {key}=address(...origin),chunk=this.#chunks.get(key);
  if(!chunk||count!==chunk.count)throw new Error('Signed sparse block has different sample occupancy.');
  for(let i=0;i<CELLS;i++){
   const before=sampleValue(chunk,i)??NaN,after=values[i];
   if(Number.isNaN(before)!==Number.isNaN(after))throw new Error('Signed sparse block changed sample occupancy.');
   if(!Number.isNaN(before)&&Math.abs(before)!==Math.abs(after))throw new Error('Signed sparse block changed a sample magnitude.');
  }
  return chunk;
 }
 #writeBlockSigns(chunk,values){
  if(chunk.values)chunk.values.set(values);
  else packedEntries(chunk,(index,slot)=>{chunk.packed[slot]=values[index];});
 }
 applyBlockSigns(block){
  this.#writeBlockSigns(this.#validateBlockSigns(block),block.values);
 }
 // Schedule by occupancy without allocating dense transfer buffers up front.
 *signJobs(){
  for(const chunk of this.#orderedChunks()){
   const {cx,cy,cz,count}=chunk,origin=[cx*SIDE,cy*SIDE,cz*SIDE];
   yield {origin,count,snapshot:()=>({origin,count,side:SIDE,values:denseValues(chunk)})};
  }
 }
 // Keep only one bit per sample until every worker packet has passed validation.
 beginSignBatch(){
  const pending=new Map();
  return {
   stage:block=>{
    const chunk=this.#validateBlockSigns(block);
    if(pending.has(chunk))throw Error('Duplicate signed sparse block.');
    const bits=new Uint32Array(CELLS/32);
    for(let i=0;i<CELLS;i++){
     const value=block.values[i];
     if(value<0||Object.is(value,-0))bits[i>>>5]|=1<<(i&31);
    }
    pending.set(chunk,bits);
   },
   commit:()=>{
    if(pending.size!==this.#chunks.size)throw Error('Incomplete sparse sign batch.');
    for(const [chunk,bits] of pending){
     const values=chunk.values??chunk.packed;
     const write=(i,slot)=>{
      const magnitude=Math.abs(values[slot]);
      values[slot]=bits[i>>>5]&(1<<(i&31))?-magnitude:magnitude;
     };
     if(chunk.values){for(let i=0;i<CELLS;i++)write(i,i);}
     else packedEntries(chunk,write);
    }
    pending.clear();
   }
  };
 }
 applyBatchSigns(blocks){
  const pending=new Map();
  for(const block of blocks){
   const chunk=this.#validateBlockSigns(block);
   if(pending.has(chunk))throw new Error('Duplicate signed sparse block.');
   pending.set(chunk,block.values);
  }
  for(const [chunk,values] of pending)this.#writeBlockSigns(chunk,values);
 }
 #orderedChunks(){
  return [...this.#chunks.values()].sort((a,b)=>a.cz-b.cz||a.cy-b.cy||a.cx-b.cx);
 }
 compactSparseBlocks(){
  let count=0;
  for(const chunk of this.#chunks.values()){
   if(!chunk.values||chunk.count>CELLS/2)continue;
   const bits=new Uint32Array(CELLS/32),offsets=new Uint16Array(bits.length),packed=new Float32Array(chunk.count);
   let slot=0;
   for(let w=0;w<bits.length;w++){
    offsets[w]=slot;
    for(let b=0;b<32;b++){
     const value=chunk.values[32*w+b];
     if(Number.isNaN(value))continue;
     bits[w]|=1<<b;packed[slot++]=value;
    }
   }
   chunk.bits=bits;chunk.offsets=offsets;chunk.packed=packed;
   delete chunk.values;count++;
  }
  return count;
 }
 // A complete ray tile shares both chunk coordinates perpendicular to the ray.
 hasMultipleRayTiles(axis){
  if(!Number.isInteger(axis)||axis<0||axis>2)throw new RangeError('Invalid sparse ray axis.');
  const a=(axis+1)%3,b=(axis+2)%3,keys=['cx','cy','cz'];
  let first;
  for(const chunk of this.#chunks.values()){
   if(!first)first=chunk;
   else if(chunk[keys[a]]!==first[keys[a]]||chunk[keys[b]]!==first[keys[b]])return true;
  }
  return false;
 }
 // Default snapshots are independently owned (needed for worker transfer).
 // A serial consumer may supply one scratch block; it is valid until next().
 *chunks({scratch}={}){
  if(scratch!==undefined&&(!(scratch instanceof Float32Array)||scratch.length!==CELLS||shared(scratch)))
   throw new TypeError('Chunk scratch must be one private Float32 block.');
  for(const chunk of this.#orderedChunks()){
   const {cx,cy,cz,count}=chunk;
   let values=scratch;
   if(!values)values=denseValues(chunk);
   else if(chunk.values)values.set(chunk.values);
   else{
    values.fill(NaN);
    packedEntries(chunk,(index,slot)=>{values[index]=chunk.packed[slot];});
   }
   yield {origin:[cx*SIDE,cy*SIDE,cz*SIDE],side:SIDE,count,values};
  }
 }
 *samples(){
  for(const chunk of this.#orderedChunks()){
   const {cx,cy,cz,values}=chunk;
   const at=(i,d)=>[cx*SIDE+i%SIDE,cy*SIDE+Math.floor(i/SIDE)%SIDE,cz*SIDE+Math.floor(i/(SIDE*SIDE)),d];
   if(values)for(let i=0;i<CELLS;i++){
    if(!Number.isNaN(values[i]))yield at(i,values[i]);
   }
   else{
    let slot=0;
    for(let w=0;w<chunk.bits.length;w++){
     let bits=chunk.bits[w];
     while(bits){
      const bit=bits&-bits;
      yield at(w*32+31-Math.clz32(bit),chunk.packed[slot++]);
      bits^=bit;
     }
    }
   }
  }
 }
}
