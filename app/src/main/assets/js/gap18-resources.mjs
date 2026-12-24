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
  constructor(){this.known=new Set();this.importedImages=new Set();}
  // Only a successful self-contained GLB parser load transfers bitmap
  // ownership. Material/texture clones can share Source or ImageBitmap;
  // never close based on one texture's GPU dispose event.
  registerImported(root,associations){
    const register=t=>{
      this.known.add(t);
      if(typeof ImageBitmap!=='undefined'&&t.image instanceof ImageBitmap)this.importedImages.add(t.image);
    };
    visit(root,register);
    for(const [object] of associations??[])if(object.isTexture)register(object);
  }
  retireImages(reachable){
    const images=new Set([...reachable].map(t=>t.image));
    for(const image of this.importedImages)if(!images.has(image)){this.importedImages.delete(image);image.close();}
  }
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
    this.retireImages(reachable);
    return retired;
  }
  dispose(){for(const t of this.known)t.dispose();this.known.clear();this.retireImages(this.known);}
}
