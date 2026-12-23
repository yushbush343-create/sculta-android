// Shared boundary contracts for local project/interchange/job/extension features.
// These helpers do not change the legacy project model or grant any permissions.
export const CONTRACT_VERSION=1;
const reserved=new Set(['__proto__','constructor','prototype']);
const encoder=new TextEncoder();
const DEFAULT_LIMITS=Object.freeze({maxDepth:64,maxNodes:200_000,maxBytes:25*1024*1024});

export function assertStableId(value){
  if(typeof value!=='string'||value.length===0||value.length>128||value!==value.trim()||/[\x00-\x1f\x7f]/.test(value)||reserved.has(value))
    throw new TypeError('Invalid stable ID.');
  return value;
}

export function validateAssetReference(value){
  const record=validateJsonData(value,{maxDepth:1,maxNodes:8,maxBytes:1024});
  if(!record||Array.isArray(record)||typeof record!=='object')throw new TypeError('Asset reference must be a record.');
  const {id,sha256,byteLength,mediaType}=record;
  assertStableId(id);
  if(typeof sha256!=='string'||!(/^[a-f0-9]{64}$/).test(sha256))throw new TypeError('Asset SHA-256 must be canonical lowercase hex.');
  if(!Number.isSafeInteger(byteLength)||byteLength<0)throw new RangeError('Invalid asset byte length.');
  if(typeof mediaType!=='string'||mediaType.length>128||!(/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i).test(mediaType))throw new TypeError('Invalid asset media type.');
  return {id,sha256,byteLength,mediaType};
}

/** Return an isolated JSON-compatible clone; validate before invoking serialization.
 * Object getters, custom prototypes and symbols are not executed/copied. This boundary
 * is for inert parsed data, not arbitrary live Proxy objects in privileged JS.
 */
export function validateJsonData(value,options={}){
  const {maxDepth,maxNodes,maxBytes}={...DEFAULT_LIMITS,...options};
  if(!Number.isSafeInteger(maxDepth)||maxDepth<0||maxDepth>128||!Number.isSafeInteger(maxNodes)||maxNodes<1||!Number.isSafeInteger(maxBytes)||maxBytes<0)
    throw new RangeError('Invalid JSON limits.');
  const ancestors=new Set();
  let nodes=0,bytes=0;
  const charge=n=>{bytes+=n;if(bytes>maxBytes)throw new RangeError('JSON bytes exceed limit.');};
  const chargeString=s=>{
    // Each UTF-16 unit needs at least one byte, so reject huge strings before encoding.
    if(s.length>maxBytes-bytes)throw new RangeError('JSON bytes exceed limit.');
    charge(encoder.encode(JSON.stringify(s)).byteLength);
  };
  function visit(input,depth){
    if(depth>maxDepth)throw new RangeError('JSON depth exceeds limit.');
    if(++nodes>maxNodes)throw new RangeError('JSON nodes exceed limit.');
    if(input===null||typeof input==='boolean'){charge(input===null||input===true?4:5);return input;}
    if(typeof input==='string'){chargeString(input);return input;}
    if(typeof input==='number'&&Number.isFinite(input)){charge(JSON.stringify(input).length);return Object.is(input,-0)?0:input;}
    if(typeof input!=='object'||input===null)throw new TypeError('Unsupported JSON data.');
    if(ancestors.has(input))throw new TypeError('JSON cycle.');
    const array=Array.isArray(input),proto=Object.getPrototypeOf(input);
    if(array?proto!==Array.prototype:proto!==Object.prototype&&proto!==null)throw new TypeError('Unsupported JSON prototype.');
    const keys=Reflect.ownKeys(input),out=array?[]:{};
    if(keys.length>(maxNodes-nodes)+(array?1:0))throw new RangeError('JSON nodes exceed limit.');
    charge(2);ancestors.add(input);
    try{
      if(array){
        if(input.length!==keys.length-1)throw new TypeError('JSON array must be dense and contain no extra keys.');
        for(let i=0;i<input.length;i++){
          const entry=Object.getOwnPropertyDescriptor(input,String(i));
          if(!entry?.enumerable||!Object.hasOwn(entry,'value'))throw new TypeError('Invalid JSON array entry.');
          if(i)charge(1);
          out.push(visit(entry.value,depth+1));
        }
      }else{
        let count=0;
        for(const key of keys){
          const entry=Object.getOwnPropertyDescriptor(input,key);
          if(typeof key!=='string'||reserved.has(key)||!entry?.enumerable||!Object.hasOwn(entry,'value'))throw new TypeError('Invalid JSON record property.');
          if(count++)charge(1);chargeString(key);charge(1);
          out[key]=visit(entry.value,depth+1);
        }
      }
      return out;
    }finally{ancestors.delete(input);}
  }
  return visit(value,0);
}

/** Capture an opaque ticket at task start; invalidate on scene/selection replacement.
 * Cancellation is independent from scene revision: both must still be current.
 */
export function createRevisionGate(){
  let active=Object.freeze({});
  return Object.freeze({
    capture:()=>active,
    invalidate:()=>{active=Object.freeze({});},
    isCurrent:(ticket,signal)=>ticket===active&&!signal?.aborted,
  });
}
