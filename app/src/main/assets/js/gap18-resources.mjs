// Track only explicitly authored texture objects. Do not assume a replaced
// material or detached undo mesh owns its shared image/texture.
function textures(material,fn){
  for(const m of [material].flat())for(const v of Object.values(m??{}))if(v?.isTexture)fn(v);
}
function visit(root,fn){
  if(root?.traverse) root.traverse(o=>textures(o.material,fn));
}
function historyTextures(entry,fn){
  if(!entry)return;
  for(const m of [entry.material,entry.materials].flat())textures(m,fn);
  for(const o of [entry.mesh,entry.output,entry.previous])visit(o,fn);
  for(const source of entry.sources??[])visit(source.mesh,fn);
  for(const item of entry.items??[]){textures(item.material,fn);visit(item.mesh,fn);}
}
export class TextureLifetime {
  constructor(){this.known=new Set();}
  observe(root){visit(root,t=>this.known.add(t));}
  release(texture){this.known.delete(texture);texture.dispose();}
  collect(root,history=[],retained=[]){
    const reachable=new Set(),mark=t=>reachable.add(t);
    visit(root,mark);
    for(const entry of history)historyTextures(entry,mark);
    for(const material of retained)textures(material,mark);
    let retired=0;
    for(const t of this.known)if(!reachable.has(t)){this.release(t);retired++;}
    // Include maps produced by live editors in the next reconciliation.
    for(const t of reachable)this.known.add(t);
    return retired;
  }
  dispose(){for(const t of this.known)t.dispose();this.known.clear();}
}
