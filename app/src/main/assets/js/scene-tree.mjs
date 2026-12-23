/** Linear, iterative depth-first list. Ignore editor-only overlay subtrees. */
export function collectSceneItems(root) {
  if(!root||typeof root!=='object'||!Array.isArray(root.children))return [];
  const stack=[],entries=[],seen=new Set(),included=new Set();
  for(let i=root.children.length-1;i>=0;i--)stack.push({node:root.children[i],depth:0,index:i,parent:null});
  while(stack.length){
    const entry=stack.pop(),node=entry.node;
    if(!node||typeof node!=='object'||node.userData?.componentOverlay||seen.has(node))continue;
    seen.add(node);entries.push(entry);
    const kids=node.children??[];
    for(let i=kids.length-1;i>=0;i--)stack.push({node:kids[i],depth:entry.depth+1,index:i,parent:entry});
  }
  for(let i=entries.length-1;i>=0;i--){
    const entry=entries[i],node=entry.node;
    if(node.isMesh||node.isSkinnedMesh||included.has(entry)){
      included.add(entry);if(entry.parent)included.add(entry.parent);
    }
  }
  let unnamed=0;const items=[];
  for(const entry of entries){
    if(!included.has(entry))continue;
    const node=entry.node,mesh=Boolean(node.isMesh||node.isSkinnedMesh);
    const actual=String(node.name??'').trim();
    const name=actual||(mesh?'Mesh '+(++unnamed):'Group');
    let id=node.uuid??node.id;
    if(id==null){
      // Fallback path computed only for fixture-like nodes without an identity.
      const indices=[];for(let p=entry;p;p=p.parent)indices.push(p.index);
      id=indices.reverse().join('.')+':'+name;
    }
    items.push({id:String(id),name,depth:entry.depth,type:mesh?'Mesh':'Group'});
  }
  return items;
}

/** Copy binary input into an exact-sized ArrayBuffer accepted by GLTFLoader. */
export function toArrayBuffer(value) {
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }
  throw new TypeError('Model data must be a Uint8Array or ArrayBuffer.');
}
