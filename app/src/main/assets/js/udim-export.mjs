import {BufferAttribute,CanvasTexture,Mesh,Group} from '../vendor/three/build/three.module.js';
import {GLTFExporter} from '../vendor/three/examples/jsm/exporters/GLTFExporter.js';
import {slot,sourceUV} from './udim.mjs';

// Never mutate the authored object or its GPU resources during conversion.
export function pageMesh(mesh,layout,id){
  const geometry=mesh.geometry.toNonIndexed();
  geometry.clearGroups();
  geometry.deleteAttribute('tangent');
  const ids=[];
  layout.faces.forEach((tile,index)=>{
    if(tile===id)ids.push(3*index,3*index+1,3*index+2);
  });
  geometry.setIndex(ids);
  geometry.setAttribute('uv',new BufferAttribute(Float32Array.from(layout.local),2));
  const page=new Mesh(geometry,mesh.material);
  mesh.updateWorldMatrix(true,false);
  page.matrixAutoUpdate=false;
  page.matrix.copy(mesh.matrixWorld);
  page.name='UDIM_'+id;
  return page;
}

export async function splitGLB(mesh,layout,size,atlases,surface){
  const group=new Group(),owned=[];
  try{
    for(const id of layout.tiles){
      const page=pageMesh(mesh,layout,id);
      const indexed=page.geometry;
      page.geometry=indexed.toNonIndexed();
      indexed.dispose();
      const material=mesh.material.clone();
      page.material=material;
      owned.push(material,page.geometry);
      const [x,y]=slot(layout,id,size);
      for(const [name,atlas] of atlases){
        const ctx=surface(size);
        ctx.drawImage(atlas.canvas,x,y,size,size,0,0,size,size);
        const texture=new CanvasTexture(ctx.canvas);
        owned.push(texture);
        texture.flipY=false;
        texture.colorSpace=material[name].colorSpace;
        material[name]=texture;
      }
      material.name=page.name;
      group.add(page);
    }
    return new Uint8Array(await new GLTFExporter().parseAsync(group,{binary:true,trs:false}));
  }finally{for(const resource of owned)resource.dispose();}
}

// OBJ is a UV interchange file. Accompany it with channel.<UDIM>.png maps.
export function tiledOBJ(mesh,layout){
  const p=mesh.geometry.attributes.position,idx=mesh.geometry.index;
  const raw=sourceUV(layout);
  const rows=['o Sculta_UDIM'];
  for(let i=0;i<p.count;i++)rows.push('v '+p.getX(i)+' '+p.getY(i)+' '+p.getZ(i));
  for(let i=0;i<raw.length;i+=2)rows.push('vt '+raw[i]+' '+(1-raw[i+1]));
  for(let i=0;i<idx.count;i+=3)
    rows.push('f '+[0,1,2].map(k=>(idx.getX(i+k)+1)+'/'+(i+k+1)).join(' '));
  return new TextEncoder().encode(rows.join('\n')+'\n');
}
