import {inspectR15,stud} from './r15.mjs';
import {ROBLOX_LIMITS} from './roblox-optimize.mjs';
import {isFabric,followsRig} from './wardrobe.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {clips} from './morph.mjs';
import {fbxSceneAttribute} from './fbx-scene-attributes.mjs';
import {fbxUvSets,fbxMaterialWarnings,fbxMaterialScalars,validateFbxScalarTexture,fbxTextureTransform} from './fbx-material-uv.mjs';

const finite=a=>a.every(Number.isFinite);
const maps=['map','normalMap','metalnessMap','roughnessMap','emissiveMap','aoMap'];
export function preflight(view,format,selected="",faceBones=false) {
  const studio=format==='roblox',fbx=format==='fbx',binary=format==='binaryfbx';
  const errors=[],warnings=[],rows=[],names=new Set();
  const root=view?.modelRoot;
  const bones=new Set();
  let triangles=0,targets=0,images=0;
  if(!root) return {errors:['Build a mesh first.'],warnings,rows};
  root.updateMatrixWorld(true);
  let sourceMetadata=false,camerasOrLights=false;
  root.traverse(o=>{
    if(o.userData.scultaOpaqueSource||o.userData.scultaSourceReference)sourceMetadata=true;
    if(o.isCamera||o.isLight)camerasOrLights=true;
    if(o.visible===false&&!o.userData.componentOverlay&&(o.isMesh||o.isGroup)) warnings.push((o.name||'Hidden object')+' is excluded from export.');
  });
  if(fbx&&camerasOrLights)warnings.push('Camera and light properties are not exported to FBX; retain GLB or source.');
  if(binary&&camerasOrLights)root.traverseVisible(o=>{
    if(!(o.isCamera||o.isLight))return;
    const label=o.name||o.type;
    try{
      const a=fbxSceneAttribute(o);
      if(!a)warnings.push(label+' — This camera or light type is not exported; retain GLB or source.');
      else for(const warning of a.warnings)warnings.push(label+' — '+warning);
    }catch(e){errors.push(label+' — '+e.message);}
  });
  if(sourceMetadata)warnings.push(fbx||binary?'Opaque source metadata is not retained in FBX; save GLB or Sculta project.':'Opaque source authoring metadata retained as extras, not executed or restored.');
  root.traverseVisible(m=>{
    if(!m.isMesh||(m.userData.componentOverlay&&!isFabric(m))) return;
    if(isFabric(m)){
      warnings.push(m.name+(fbx?' is written as still geometry in static FBX.':followsRig(m)?' is skinned to follow the skeleton in the file, without cloth sway.':' exports as a static drape.'));
    }
    const label=m.name||'Mesh '+(rows.length+1);
    const error=msg=>errors.push(label+' — '+msg);
    const warn=msg=>warnings.push(label+' — '+msg);
    if(m.isInstancedMesh) error('Convert instances to meshes before exporting.');
    if(!m.name||names.has(label)) warn('Use a unique mesh name.');
    names.add(label);
    const g=m.geometry,{position:p,normal,uv,skinWeight:w,skinIndex:j}=g.attributes;
    if(!p||p.itemSize!==3||!finite(p.array)) return error('Invalid positions.');
    const count=g.index?.count??p.count;
    const bad=!count||count%3||g.index?.array.some(i=>!Number.isInteger(i)||i<0||i>=p.count);
    if(bad) error('Invalid triangles or vertex indices.');
    const n=count/3;
    triangles+=n;
    if(studio&&n>ROBLOX_LIMITS.maxTrianglesPerMesh) error('Over 20,000 triangles. Split or simplify this mesh.');
    if(studio){g.computeBoundingBox();const size=g.boundingBox.clone().applyMatrix4(m.matrixWorld).getSize(new T.Vector3());if(Math.max(...size.toArray())/stud>ROBLOX_LIMITS.maxMeshDimensionStuds)error('Mesh dimension exceeds 2,048 studs. Reduce export scale.');}
    if(!finite(m.matrixWorld.elements)||!m.matrixWorld.determinant()) error('Invalid or zero scale.');
    else if(m.matrixWorld.determinant()<0) warn('Negative scale. Check face orientation.');
    if(!normal) warn('Missing normals.');
    else if(normal.count!==p.count||normal.itemSize!==3||!finite(normal.array)) error('Invalid normals.');
    else if(!fbx&&normal.array.some((v,i,a)=>i%3===0&&Math.abs(v*v+a[i+1]**2+a[i+2]**2-1)>.002)) warn('Check non-unit normals.');
    if(binary)try{fbxUvSets(g,Boolean(m.isSkinnedMesh&&m.userData.scultaAnimationId==='original-character-body'&&m.userData.scultaSkinAtlas===1));}catch(e){error(e.message);}
    if(fbx&&[g.attributes.uv1,g.attributes.uv2,g.attributes.uv3].some(Boolean))warn('Static FBX exports only the primary UV set; choose binary FBX or GLB.');
    if(!uv) warn('No UV coordinates.');
    else if(uv.count!==p.count||uv.itemSize!==2||!finite(uv.array)) error('Invalid UV coordinates.');
    else if(studio&&uv.array.some(x=>x<0||x>1)) warn('UVs outside the unit square.');
    if(studio&&!bad&&n<=20000) {
      // Weld coincident positions for this check only, including UV seams.
      const ids=new Map(),v=Array.from({length:p.count},(_,i)=>{
        const key=[p.getX(i),p.getY(i),p.getZ(i)].join(',');
        if(!ids.has(key)) ids.set(key,ids.size);
        return ids.get(key);
      });
      const edges=new Map();
      for(let i=0;i<count;i+=3) {
        const t=[0,1,2].map(k=>v[g.index?g.index.getX(i+k):i+k]);
        for(let k=0;k<3;k++) {
          const a=t[k],b=t[(k+1)%3],key=Math.min(a,b)+','+Math.max(a,b);
          edges.set(key,(edges.get(key)||0)+1);
        }
      }
      // Intended openings (eyes, mouth, hair cards) import fine; non-manifold edges are the real fault.
      const open=[...edges].filter(([,x])=>x===1).map(([k])=>k.split(',')),many=[...edges.values()].filter(x=>x>2).length;
      const up=new Map(),find=x=>{while(up.get(x)!==x)up.set(x,x=up.get(up.get(x)));return x;};
      for(const [a,b] of open){for(const x of [a,b])if(!up.has(x))up.set(x,x);up.set(find(a),find(b));}
      const loops=new Set([...up.keys()].map(find)).size;
      if(loops) warn(loops+' open boundary loop'+(loops>1?'s':'')+'. Fine for intended openings; close them for watertight use.');
      if(many) warn(many+' non-manifold edge'+(many>1?'s':'')+'. Separate or repair them.');
    }
    if(fbx&&g.attributes.color) warn('Vertex colors are omitted.');
    const materials=Array.isArray(m.material)?m.material:[m.material];
    if(fbx&&materials.length>1) warn('Only the first material is exported.');
    for(const mat of materials) {
      if(!mat||!finite([mat.opacity,mat.metalness??0,mat.roughness??0,...(mat.color?.toArray()||[])])) {error('Invalid material.');continue;}
      if(binary){
        try{fbxMaterialScalars(mat);}catch(e){error(e.message);}
        for(const message of fbxMaterialWarnings(mat))warn(message);
      }
      for(const slot of maps) if(mat[slot]) {
        images++;
        const tex=mat[slot];
        if(fbx) continue;
        if(binary&&slot==='aoMap'){
          warn(slot+' is omitted from FBX. Use GLB for PBR.');
          continue;
        }
        if(binary&&['metalnessMap','roughnessMap'].includes(slot))try{validateFbxScalarTexture(tex);}catch(e){error(e.message);}
        if(binary)try{fbxTextureTransform(tex);}catch(e){error(e.message);}
        if(!tex.image?.width||!tex.image?.height) error(slot+' image unavailable.');
        else if(studio&&Math.max(tex.image.width,tex.image.height)>ROBLOX_LIMITS.maxTextureSize)error(slot+' texture exceeds 2,048 pixels. Resize for Studio.');
        else if(studio&&Math.max(tex.image.width,tex.image.height)>1024) warn(slot+' texture exceeds 1,024 pixels. Roblox supports up to 1024x1024; resize before upload.');
        if(!g.attributes[tex.channel?'uv'+tex.channel:'uv']) error(slot+' needs a UV map. Unwrap first.');
      }
    }
    const morph=m.morphTargetInfluences||[];
    targets+=morph.length;
    if(morph.length!==(g.morphAttributes.position?.length||0)||!finite(morph)||
      g.morphAttributes.position?.some(a=>a.count!==p.count||a.itemSize!==3||!finite(a.array))) error('Shape target mismatch.');
    if(binary&&g.morphAttributes.normal?.length&&(!normal||g.morphAttributes.normal.length!==morph.length||g.morphAttributes.normal.some(a=>!a||a.count!==p.count||a.itemSize!==3||!finite(a.array))))error('Shape normal target mismatch.');
    if(m.isSkinnedMesh) {
      const skeleton=m.skeleton, joints=skeleton?.bones||[],set=new Set(joints);
      for(const joint of joints) bones.add(joint);
      if(!joints.length||set.size!==joints.length||skeleton.boneInverses.length!==joints.length||
        skeleton.boneInverses.some(b=>!finite(b.elements)||!b.determinant())) error('Invalid bind matrices.');
      const roots=joints.filter(b=>!set.has(b.parent));
      if(roots.length!==1||joints.some(b=>!root.getObjectById(b.id))) error('Disconnected skeleton.');
      if(joints.some(b=>!b.name)||new Set(joints.map(b=>b.name)).size!==joints.length) warn('Empty or duplicate bone names.');
      if(studio&&joints.some(b=>b.name&&b.name.length>100)) warn('Bone name exceeds Roblox 100-character EditableMesh limit.');
      if(studio&&roots.some(b=>b.position.length()>1e-5)) warn('Root pivot is off the origin.');
      if(studio&&joints.some(b=>b.scale.toArray().some(x=>Math.abs(x-1)>1e-5)||Math.abs(b.quaternion.w)<.99999)) warn('Check frozen joint transforms in bind pose.');
      if(studio&&(g.attributes.JOINTS_1||g.attributes.joints_1)) error('More than four influences per vertex. Reduce to four for Studio.');
      if(w?.count!==p.count||j?.count!==p.count||w.itemSize!==4||j.itemSize!==4) error('Need four skin slots per vertex.');
      else {
        let rootWeight=false;
        for(let i=0;i<p.count;i++) {
          let sum=0;
          for(let k=i*4;k<i*4+4;k++) {
            const id=j.getComponent(i,k%4),value=w.getComponent(i,k%4);
            if(!Number.isInteger(id)||!joints[id]||value<0) sum=NaN;
            if(value>0&&roots.includes(joints[id])) rootWeight=true;
            sum+=value;
          }
          if(!(Math.abs(sum-1)<.0001)) {error('Invalid bone indices or weights at vertex '+i);break;}
        }
        if(studio&&rootWeight) warn('Root has skin influence. Remove root weights for Studio.');
      }
    }
    rows.push(label+' · '+n+' triangles · '+p.count+' vertices');
  });
  if(!rows.length) errors.push('No visible mesh.');
  let animations=[];
  try {
    animations=clips(view);
    for(const a of animations) for(const t of a.tracks) {
      if(!finite(t.values)||!finite(t.times)||t.times.some((x,i)=>x<0||(i&&x<=t.times[i-1]))) errors.push('Invalid track in '+a.name);
    }
  } catch(e) { errors.push(e.message); }
  if(fbx) {
    if(bones.size||targets||animations.length) errors.push('Static FBX cannot retain rigs, shapes or animation. Choose GLB.');
    warnings.push('ASCII FBX · flat normals, first material, no texture images. Units are centimeters.');
  } else if(binary){
    if(targets) warnings.push(faceBones?'Expressions go onto bones below the head. Other shape keys are left out.':'FBX exports position blend shapes and authored normal deltas when present. Roblox support and external normal-delta interpretation vary.');
    if(selected&&!animations.some(a=>a.name===selected)) errors.push('Select an available clip.');
    warnings.push('Binary FBX 7.4 · meters before scaling. Animation sampled at 30 fps. Base color, normal, emissive, and baked roughness/metallic images are embedded. FBX material interpretation varies by importer.');
  } else warnings.push('GLB · Y up, meters. No unit conversion. Save a project for editable layers, masks, cages and rig controls.');
  if((studio||binary)&&root.getObjectByName('LowerTorso_Geo')){
    const avatar=inspectR15(root);
    warnings.push(...avatar.errors.map(message=>'R15 · '+message));
    warnings.push('R15 · '+avatar.parts+'/15 parts, '+avatar.attachments+'/19 markers, '+avatar.missing.length+' missing facial poses. Check cages and attachment conversion in Studio.');
  }
  if(studio) {
    if(selected&&animations.some(a=>a.name===selected)) warnings.push('Only '+selected+' will export.');
    else if(animations.length>1||selected) errors.push('Studio expects one animation. Select one clip below.');
    if(targets) warnings.push(faceBones?'Expressions go onto bones below the head. Other shape keys are left out.':'Roblox plays bones and ignores shape keys.');
    warnings.push('Studio import unverified. Check scale, rig and asset-specific avatar rules before publishing.');
  }
  const bounds=errors.length?null:new T.Box3().setFromObject(root).getSize(new T.Vector3());
  rows.unshift(triangles+' triangles · '+images+' texture slots · '+bones.size+' bones · '+targets+' shapes',
    bounds?'Size '+bounds.toArray().map(v=>Number(v.toPrecision(5))).join(' × ')+(fbx?' cm':' m'):'Fix errors to inspect dimensions.',
    'Clips: '+(animations.map(a=>a.name).join(', ')||'none'));
  return {errors,warnings,rows,animations};
}

export function verifyBytes(bytes,format) {
  const fail=()=>{throw Error('Invalid '+format.toUpperCase()+' output. File was not saved.');};
  if(format==='fbx') {
    const s=new TextDecoder().decode(bytes);
    if(!s.startsWith('; FBX 7.4')||!s.includes('Connections:')||!s.includes('PolygonVertexIndex:')) fail();
    return;
  }
  if(bytes.length<28) fail();
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u=i=>v.getUint32(i,true);
  if(u(0)!==0x46546c67||u(4)!==2||u(8)!==bytes.length||u(16)!==0x4e4f534a||20+u(12)>bytes.length) fail();
  const doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+u(12))));
  const bin=20+u(12);
  if(doc.asset?.version!=='2.0'||!doc.meshes?.length||bin+8>bytes.length||u(bin+4)!==0x004e4942||bin+8+u(bin)!==bytes.length) fail();
  for(const b of doc.bufferViews||[]) if((b.byteOffset||0)+b.byteLength>u(bin)) fail();
  for(const a of doc.animations||[]) for(const c of a.channels)
    if(!doc.nodes[c.target.node]||!a.samplers[c.sampler]) fail();
  return doc;
}
