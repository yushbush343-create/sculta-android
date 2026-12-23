import * as T from '../vendor/three/build/three.module.js';
import {atlas,withUV,bakeColors,bakeDetail} from './atlas.mjs';
import {overlaps} from './uv.mjs';
import {levelsFor} from './multires.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {regions} from './regions.mjs';
import {isFabric} from './wardrobe.mjs';

const canvas=size=>{const c=document.createElement('canvas');c.width=c.height=size;return c;};
const otherMaps=['normalMap','roughnessMap','metalnessMap','emissiveMap','aoMap'];

// Why a part cannot be unwrapped here, or null.
function blocker(view,mesh){
  const m=mesh.material;
  if(!mesh.geometry.index||mesh.isInstancedMesh||Array.isArray(m)) return 'needs one material and indexed triangles';
  if(mesh.morphTargetInfluences?.length) return 'has shape keys; use the character skin atlas option';
  if(otherMaps.some(k=>m[k])) return 'has PBR maps tied to its current UVs';
  if(m.map&&(m.transparent||m.alphaTest)) return 'has a see-through map tied to its current UVs';
  if(view.modifierStacks.get(mesh.uuid)?.length||levelsFor.has(mesh)||layersFor.has(mesh)||regions.has(mesh.geometry)||mesh.userData.scultaMask?.some?.(Boolean))
    return 'has modifiers, sculpt levels, layers, masks or face sets; bake them first';
  return null;
}
function choose(view,target){
  if(!view?.modelRoot) throw Error('Build or open a scene first.');
  if(view.componentMode!=='object'||view.sculptMode||view.paint||view.weights||view.retopo||view.animationPlaying)
    throw Error('Stop playback and finish editing in Object mode first.');
  const all=[];
  if(target==='selected'){
    if(!view.selectedObject?.isMesh) throw Error('Select a mesh first.');
    all.push(view.selectedObject);
  }else view.modelRoot.traverseVisible(m=>{
    // Attachment markers are guides, not surface.
    if(m.isMesh&&!m.userData.componentOverlay&&!isFabric(m)&&!m.name.endsWith('_Att')) all.push(m);
  });
  const skipped=all.map(m=>[m,blocker(view,m)]).filter(([,why])=>why);
  const meshes=all.filter(m=>!skipped.some(([s])=>s===m));
  if(!meshes.length) throw Error(skipped.length?(skipped[0][0].name||'Mesh')+' '+skipped[0][1]+'.':'No mesh to unwrap.');
  return {meshes,skipped:skipped.map(([m,why])=>(m.name||'Mesh')+' '+why)};
}

function pixels(texture,size){
  const image=texture?.image;
  if(!image?.width) return undefined;
  const c=document.createElement('canvas');
  c.width=size??image.width;c.height=size??image.height;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingQuality='high';ctx.drawImage(image,0,0,c.width,c.height);
  return ctx.getImageData(0,0,c.width,c.height);
}

export function quickUnwrap(view,{target='all',size=1024}={}){
  const {meshes,skipped}=choose(view,target),{uvs,islands,coverage}=atlas(meshes);
  const olds=new Map();
  const items=meshes.map((mesh,i)=>{
    const map=mesh.material.map;
    if(map&&!mesh.geometry.attributes.uv) throw Error((mesh.name||'Mesh')+' has a texture but no UVs. Remove the texture first.');
    if(map&&!olds.has(map)) olds.set(map,pixels(map));
    return {mesh,uv:uvs[i],old:olds.get(map)};
  });
  const image=canvas(size);
  image.getContext('2d').putImageData(new ImageData(bakeColors(items,size),size),0,0);
  const texture=new T.CanvasTexture(image);
  texture.name='Atlas';texture.flipY=false;texture.colorSpace=T.SRGBColorSpace;
  const materials=new Map();
  view.swapSurfaces(meshes.map((mesh,i)=>{
    const geometry=withUV(mesh.geometry,uvs[i]);
    // The texture now carries the color. Leaving vertex colors would multiply it twice on import.
    geometry.deleteAttribute('color');
    if(!materials.has(mesh.material)){
      const m=mesh.material.clone();
      m.map=texture;m.vertexColors=false;m.color?.set(0xffffff);
      materials.set(mesh.material,m);
    }
    return {mesh,geometry,material:materials.get(mesh.material)};
  }));
  return {parts:meshes.length,islands,coverage:Math.round(coverage*100),size,skipped};
}

const corner=({geometry:{index,attributes:{uv}}})=>Float32Array.from({length:index.count*2},(_,i)=>i&1?uv.getY(index.getX(i>>1)):uv.getX(index.getX(i>>1)));
// Parts drawn on this mesh's map, or just the mesh.
function sharing(view,mesh){
  const map=mesh.material.map,parts=[];
  if(map) view.modelRoot.traverse(m=>{if(m.isMesh&&m.material.map===map&&m.geometry.index&&m.geometry.attributes.uv)parts.push(m);});
  return parts.length?parts:[mesh];
}

// Bake relief onto the selected skin through the UVs it already has, on top of relief it already shows. Shape keys and weights are untouched.
export function addDetail(view,{style,strength,seed,size=1024}){
  const mesh=view?.selectedObject;
  if(!mesh?.isMesh) throw Error('Select the skin first.');
  if(view.componentMode!=='object'||view.sculptMode||view.paint||view.weights||view.retopo||view.animationPlaying)
    throw Error('Stop playback and finish editing in Object mode first.');
  const name=mesh.name||'Mesh',{uv}=mesh.geometry.attributes;
  if(Array.isArray(mesh.material)||!mesh.geometry.index) throw Error(name+' needs one material and indexed triangles.');
  if(!uv) throw Error(name+' has no UVs yet. Unwrap it first.');
  const parts=sharing(view,mesh);
  if(parts.some(m=>corner(m).some(c=>!(c>=0&&c<=1)))) throw Error('Some UVs sit outside the map. Unwrap '+name+' again.');
  const map=mesh.material.map,old=map&&pixels(map),items=parts.map(m=>({mesh:m,uv:corner(m),old})),color=bakeColors(items,size);
  const normal=bakeDetail([items[parts.indexOf(mesh)]],size,{style,strength,seed},color,pixels(mesh.material.normalMap,size)?.data);
  const texture=(data,space,label,like)=>{
    const c=canvas(size);
    c.getContext('2d').putImageData(new ImageData(data,size),0,0);
    const t=new T.CanvasTexture(c);
    t.flipY=false;t.colorSpace=space;t.name=label;
    if(like?.userData.mimeType) t.userData.mimeType=like.userData.mimeType;
    return t;
  };
  const base=texture(color,T.SRGBColorSpace,'Atlas',map),bumps=texture(normal,T.NoColorSpace,'Detail normal');
  view.swapSurfaces(parts.map(m=>{
    const material=m.material.clone(),geometry=m.geometry.clone();
    material.map=base;material.vertexColors=false;material.color?.set(0xffffff);
    geometry.deleteAttribute('color');
    // The map's V runs down, so three's derived tangents need the green channel flipped, as its glTF loader does.
    if(m===mesh){material.normalMap=bumps;material.normalScale.set(1,-1);}
    return {mesh:m,geometry,material};
  }));
  return {name,style,size,parts:parts.length};
}

export function bindUvTools(getView,checkpoint,notify){
  const el=key=>document.getElementById('atlas-'+key),report=text=>el('report').textContent=text;
  const checker=new T.MeshStandardMaterial({roughness:.8});
  function grid(){
    const c=canvas(256),ctx=c.getContext('2d');
    for(let i=0;i<256;i++){
      const x=i%16,y=i>>4;
      ctx.fillStyle=(x+y)%2?`hsl(${(x>>2)*90+(y>>2)*22} 55% 62%)`:'#22282b';
      ctx.fillRect(x*16,y*16,16,16);
    }
    const t=new T.CanvasTexture(c);
    t.colorSpace=T.SRGBColorSpace;t.flipY=false;t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(2,2);
    return t;
  }
  function group(){
    const view=getView(),mesh=view?.selectedObject;
    if(!mesh?.isMesh) throw Error('Select a mesh first.');
    if(!mesh.geometry.attributes.uv||!mesh.geometry.index) throw Error((mesh.name||'Mesh')+' has no UVs yet. Unwrap it first.');
    return {map:mesh.material.map,parts:sharing(view,mesh)};
  }
  function layout(size,parts,background){
    const c=canvas(size),ctx=c.getContext('2d');
    if(background) ctx.drawImage(background,0,0,size,size);
    ctx.lineWidth=size/1024;
    ctx.strokeStyle=background?'#74e7c8':'#ffffff';
    ctx.beginPath();
    for(const {geometry:{index,attributes:{uv}}} of parts) for(let i=0;i<index.count;i+=3){
      [0,1,2,0].forEach((k,n)=>{const v=index.getX(i+k);ctx[n?'lineTo':'moveTo'](uv.getX(v)*size,uv.getY(v)*size);});
    }
    ctx.stroke();
    return c;
  }
  const corners=parts=>parts.flatMap(({geometry:{index,attributes:{uv}}})=>Array.from(index.array).flatMap(v=>[uv.getX(v),uv.getY(v)]));
  function preview(){
    const {map,parts}=group(),c=el('map');
    c.hidden=false;
    c.getContext('2d').clearRect(0,0,512,512);
    c.getContext('2d').drawImage(layout(512,parts,map?.image),0,0);
  }
  const save=(name,c)=>window.NativeBridge.saveExport(name,'image/png',c.toDataURL().split(',')[1]);
  const actions={
    async unwrap(target){
      report('Unwrapping…');
      await new Promise(done=>setTimeout(done,50));
      const view=getView(),started=performance.now(),r=quickUnwrap(view,{target,size:+el('size').value});
      if(target==='all'&&!view.selectedObject?.material?.map) view.selectObject(view.sceneItems.find(i=>i.type==='Mesh'&&view.modelRoot.getObjectByProperty('uuid',i.id)?.material.map)?.id);
      preview();checkpoint();
      report(r.parts+(r.parts>1?' parts':' part')+' on one '+r.size+' px map · '+r.islands+' islands · '+r.coverage+'% used · '+
        ((performance.now()-started)/1000).toFixed(1)+' s'+(r.skipped.length?'\nSkipped · '+r.skipped.join('; '):''));
    },
    check(){
      const {parts}=group(),uv=corners(parts);
      preview();
      report(uv.some(v=>!(v>=0&&v<=1))?'Some UVs sit outside the map.':'Overlapping triangle pairs · '+overlaps(uv)+(parts.length>1?' across '+parts.length+' parts':''));
    },
    async detail(){
      report('Baking detail…');
      await new Promise(done=>setTimeout(done,50));
      const r=addDetail(getView(),{style:el('style').value,strength:+el('strength').value,seed:+el('seed').value,size:+el('size').value});
      preview();checkpoint();
      report(r.name+' has '+r.style+' · color and normal maps at '+r.size+' px');
    },
    template(){const {parts}=group();save('uv-layout.png',layout(+el('size').value,parts));},
    texture(){
      const {map}=group();
      if(!map?.image) throw Error('This mesh has no texture yet. Unwrap it first.');
      const c=document.createElement('canvas');
      c.width=map.image.width;c.height=map.image.height;
      c.getContext('2d').drawImage(map.image,0,0);
      save('base-color.png',c);
    },
    load(){
      group();
      document.getElementById('material-slot').value='map';
      window.NativeBridge.chooseTexture();
    }
  };
  document.getElementById('uv-tools').onclick=async event=>{
    const [name,arg]=(event.target.dataset.atlas??'').split(':');
    if(!actions[name]) return;
    event.target.disabled=true;
    try{await actions[name](arg);}
    catch(error){report(error.message);notify(error.message,true);}
    finally{event.target.disabled=false;}
  };
  el('strength').oninput=()=>{el('strength').nextElementSibling.value=el('strength').value+'%';};
  el('checker').onchange=()=>{
    checker.map??=grid();
    const view=getView();
    if(view) view.uvChecker=el('checker').checked?checker:null;
  };
}
