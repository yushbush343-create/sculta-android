import {collectSkinInfluences} from './skin-influences.mjs';
import {skinCorners} from './character-skin-uv.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {node as n,int,encode} from './fbx-wire.mjs';
import {fbxSceneAttribute} from './fbx-scene-attributes.mjs';
import {fbxUvSets,fbxMaterialScalars,validateFbxScalarTexture,bakeFbxScalarPixels,fbxTextureTransform} from './fbx-material-uv.mjs';
import {base64ToBytes} from './core.mjs';
import {isFabric,skinOutfits} from './wardrobe.mjs';

const field=(k,...a)=>n(k,a);
const props=(...a)=>n('Properties70',[],a);
const prop=(key,type,...a)=>field('P',key,type,'','A',...a);
const vector=(key,v)=>prop(key,key,...v);
const ticks=t=>BigInt(Math.round(t*46186158000));
const matrix=m=>new Float64Array(m.elements);
const clean=s=>s.replace(/[\x00-\x1f]/g,'').trim().slice(0,60);
function transform(key,v){
  if(key!=='quaternion') return Array.from(v);
  return new T.Euler().setFromQuaternion(new T.Quaternion().fromArray(v).normalize(),'ZYX')
    .toArray().slice(0,3).map(T.MathUtils.radToDeg);
}
// Two sets of angles give the same turn. This takes the one that lies closer to the key before, so the curve between them does not spin.
function nearest(before,e){
  const [a,b]=[e,[e[0]+180,180-e[1],e[2]+180]].map(v=>v.map((x,i)=>x+360*Math.round((before[i]-x)/360))),far=v=>v.reduce((s,x,i)=>s+Math.abs(x-before[i]),0);
  return far(b)<far(a)?b:a;
}
const angles=e=>new T.Quaternion().setFromEuler(new T.Euler(...e.map(T.MathUtils.degToRad),'ZYX'));
const channels={position:'Lcl Translation',quaternion:'Lcl Rotation',scale:'Lcl Scaling'};
function model(obj){
  return [field('Version',int(232)),props(...Object.entries(channels).map(([k,name])=>
    vector(name,transform(k,obj[k].toArray())))),field('Culling','CullingOff')];
}

function geometry(g,materialCount,corners,uvSets){
  const {position,normal,color}=g.attributes;
  const count=g.index?.count??position.count;
  if(count%3||count>1500000) throw Error('FBX needs a smaller triangulated mesh.');
  const index=i=>g.index?g.index.getX(i):i;
  const data=[field('GeometryVersion',int(124)),
    field('Vertices',Float64Array.from({length:position.count*3},(_,i)=>position.getComponent(Math.floor(i/3),i%3))),
    field('PolygonVertexIndex',Int32Array.from({length:count},(_,i)=>i%3===2?~index(i):index(i)))];
  const layerSets=new Map();
  function layer(type,mapping,reference,index,label,...values){
    const name='LayerElement'+type;
    data.push(n(name,[int(index)],[field('Version',int(101)),field('Name',label),
      field('MappingInformationType',mapping),field('ReferenceInformationType',reference),...values]));
    if(!layerSets.has(index))layerSets.set(index,[field('Version',int(100))]);
    layerSets.get(index).push(n('LayerElement',[],[field('Type',name),field('TypedIndex',int(index))]));
  }
  for(const [attr,width,type,key] of [[normal,3,'Normal','Normals'],[color,4,'Color','Colors']]){
    if(!attr) continue;
    const a=new Float64Array(attr.count*width);
    for(let i=0;i<a.length;i++) a[i]=i%width<attr.itemSize?attr.getComponent(Math.floor(i/width),i%width):1;
    layer(type,'ByVertice','Direct',0,type,field(key,a));
  }
  if(corners){
    layer('UV','ByPolygonVertex','IndexToDirect',0,'UV',field('UV',Float64Array.from(corners)),
      field('UVIndex',Int32Array.from({length:count},(_,i)=>i)));
  }
  for(const {attribute,index,name} of uvSets){
    const a=Float64Array.from({length:attribute.count*2},(_,i)=>attribute.getComponent(Math.floor(i/2),i%2));
    layer('UV','ByVertice','Direct',index,name,field('UV',a));
  }
  const slots=new Int32Array(count/3);
  if(materialCount>1) for(const group of g.groups){
    if(group.materialIndex>=materialCount) throw Error('Missing FBX material slot.');
    slots.fill(group.materialIndex,group.start/3,(group.start+group.count)/3);
  }
  layer('Material','ByPolygon','IndexToDirect',0,'Material',field('Materials',slots));
  return [...data,...Array.from(layerSets,([index,entries])=>n('Layer',[int(index)],entries))];
}

function png(texture,scalar){
  if(scalar)validateFbxScalarTexture(texture);
  const img=texture.image,canvas=document.createElement('canvas');
  if(!img?.width||!img.height||img.width*img.height>4194304) throw Error('Use a texture up to 4 megapixels.');
  canvas.width=img.width;canvas.height=img.height;
  const ctx=canvas.getContext('2d');
  if(!texture.flipY){ctx.translate(0,img.height);ctx.scale(1,-1);}
  if(img.data){
    if(img.data.BYTES_PER_ELEMENT!==1||img.data.length!==img.width*img.height*4) throw Error('FBX needs RGBA8 textures.');
    const source=document.createElement('canvas');
    source.width=img.width;source.height=img.height;
    const pixels=scalar?bakeFbxScalarPixels(img.data,scalar.channel,scalar.factor):new Uint8ClampedArray(img.data);
    source.getContext('2d').putImageData(new ImageData(pixels,img.width,img.height),0,0);
    ctx.drawImage(source,0,0);
  }else {
    ctx.drawImage(img,0,0);
    if(scalar){
      const pixels=bakeFbxScalarPixels(ctx.getImageData(0,0,img.width,img.height).data,scalar.channel,scalar.factor);
      ctx.putImageData(new ImageData(pixels,img.width,img.height),0,0);
    }
  }
  return base64ToBytes(canvas.toDataURL('image/png').split(',')[1]);
}

// Animation keys in one file, three curves each. The encoder's 25 MiB limit is the hard one;
// a 60-bone, 60 s take needs about 325,000.
export const FBX_SAMPLES=500000;
export function binaryFbx(root,clips,options){
  const restore=skinOutfits(root);
  try{return writeFbx(root,clips,options);}finally{restore();}
}
function writeFbx(root,clips,{axis='Y',scale=1,selected='',rename=''}={}){
  if(!['Y','Z'].includes(axis)||!Number.isFinite(scale)||scale<.001||scale>1000) throw Error('Invalid FBX axis or scale.');
  const chosen=clips.filter(a=>!selected||a.name===selected);
  if(selected&&chosen.length!==1) throw Error('Choose a unique animation clip.');
  if(rename.trim()&&chosen.length!==1) throw Error('Select one clip before renaming it.');
  const objects=[],links=[],ids=new Map(),materials=new Map(),textures=new Map(),shapeChannels=new Map();
  let serial=1000n,remaining=25*1024*1024;
  function budget(bytes){
    remaining-=bytes;
    if(remaining<0) throw Error('FBX exceeds 25 MiB. Reduce textures or geometry.');
  }
  function add(type,name,sub,children=[],cls=type){
    const id=serial++;
    objects.push(n(type,[id,clean(name)+'\0\x01'+cls,sub],children));
    return id;
  }
  function link(child,parent,property){
    if(child==null||parent==null) throw Error('Missing FBX target. Check hidden bones.');
    links.push(property?field('C','OP',child,parent,property):field('C','OO',child,parent));
  }
  const z=axis==='Z',basis=new T.Object3D();
  basis.rotation.x=z?Math.PI/2:0;
  basis.scale.setScalar(scale);basis.updateMatrix();
  const base=add('Model','Sculta','Null',model(basis));
  link(base,0n);
  root.updateWorldMatrix(true,true);
  root.traverseVisible(obj=>{
    if(obj.userData.componentOverlay&&!isFabric(obj)||obj!==root&&!ids.has(obj.parent)) return;
    const attribute=fbxSceneAttribute(obj,scale);
    const kind=obj.isSkinnedMesh&&obj.children.some(c=>c.isBone)?'Null':obj.isBone?'LimbNode':obj.isMesh?'Mesh':'Null';
    // Keep original TRS and animation on an unmodified parent. Its camera/light
    // child encodes only FBX's different look axis; ordinary children remain
    // in the original local coordinate system.
    const label=obj.name||attribute?.kind||kind;
    const id=add('Model',attribute?label.slice(0,45)+' Transform':label,kind,model(obj));
    ids.set(obj,id);
    link(id,obj===root?base:ids.get(obj.parent));
    if(obj.isBone) link(add('NodeAttribute',obj.name,kind,[field('TypeFlags','Skeleton')]),id);
    if(attribute){
      const orientation=new T.Object3D();orientation.quaternion.copy(attribute.rotation);
      const device=add('Model',label,attribute.kind,model(orientation));
      link(device,id);
      link(add('NodeAttribute',label,attribute.kind,attribute.fields),device);
    }
  });

  function material(mat){
    if(materials.has(mat)) return materials.get(mat);
    const id=add('Material',mat.name||'Surface','',[field('Version',int(102)),field('ShadingModel','phong'),
      props(prop('DiffuseColor','Color',...(mat.color?.toArray()??[1,1,1])),
        ...Object.entries(fbxMaterialScalars(mat)).map(([key,value])=>prop(key,'Number',value)),
        ...(mat.emissive?.getHex()?[prop('EmissiveColor','Color',...mat.emissive.toArray()),prop('EmissiveFactor','Number',mat.emissiveIntensity)]:[]))]);
    materials.set(mat,id);
    for(const [slot,target,scalar] of [['map','DiffuseColor'],['normalMap','NormalMap'],['emissiveMap','EmissiveColor'],
      ['metalnessMap','ReflectionFactor',{channel:2,factor:mat.metalness??0}],['roughnessMap','ShininessExponent',{channel:1,factor:mat.roughness??.5}]]){
      const tex=mat[slot];
      if(!tex) continue;
      const mapping=fbxTextureTransform(tex);
      if(!textures.has(tex)) textures.set(tex,new Map());
      const entries=textures.get(tex),key=scalar?`scalar:${scalar.channel}:${scalar.factor}`:'color';
      if(!entries.has(key)){
        const file='Sculta-'+serial+'.png';
        const image=png(tex,scalar);
        budget(image.length);
        const video=add('Video',file,'Clip',[field('Type','Clip'),field('Filename',file),field('RelativeFilename',file),field('Content',image)]);
        const tid=add('Texture',file,'TextureVideoClip',[field('Type','TextureVideoClip'),field('Version',int(202)),
          field('FileName',file),field('RelativeFilename',file),props(
            prop('UVSet','KString','UV'),field('P','WrapModeU','enum','','',int(mapping.wrap)),field('P','WrapModeV','enum','','',int(mapping.wrap)),
            prop('Translation','Vector3D',...mapping.translation),prop('Rotation','Vector3D',...mapping.rotation),prop('Scaling','Vector3D',...mapping.scale))]);
        link(video,tid);entries.set(key,tid);
      }
      link(entries.get(key),id,target);
    }
    return id;
  }

  function shapes(obj,geo){
    const {geometry:g,morphTargetInfluences:weights,morphTargetDictionary:dictionary}=obj;
    const targets=g.morphAttributes.position;
    if(!targets?.length) return;
    const base=g.attributes.position,normals=g.morphAttributes.normal,baseNormal=g.attributes.normal;
    if(normals?.length&&(!baseNormal||normals.length!==targets.length||normals.some(a=>!a||a.itemSize!==3||a.count!==base.count)))throw Error('Invalid FBX shape normal targets.');
    if(targets.length!==weights?.length||targets.some(a=>a.itemSize!==3||a.count!==base.count)||
      !weights.every(w=>Number.isFinite(Math.fround(w*100)))) throw Error('Invalid FBX shape targets.');
    const labels=Object.keys(dictionary??{}),names=new Set();
    let blend;
    const result=targets.map((target,i)=>{
      const indexes=[],vertices=[],normalDeltas=[],normalTarget=normals?.[i];
      for(let j=0;j<target.count;j++){
        const x=target.getX(j)-(g.morphTargetsRelative?0:base.getX(j));
        const y=target.getY(j)-(g.morphTargetsRelative?0:base.getY(j));
        const z=target.getZ(j)-(g.morphTargetsRelative?0:base.getZ(j));
        if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)) throw Error('Invalid FBX shape deltas.');
        const dx=normalTarget?normalTarget.getX(j)-(g.morphTargetsRelative?0:baseNormal.getX(j)):0,dy=normalTarget?normalTarget.getY(j)-(g.morphTargetsRelative?0:baseNormal.getY(j)):0,dz=normalTarget?normalTarget.getZ(j)-(g.morphTargetsRelative?0:baseNormal.getZ(j)):0;
        if(![dx,dy,dz].every(Number.isFinite))throw Error('Invalid FBX shape normal deltas.');
        if(x||y||z||dx||dy||dz) {
          budget(normalTarget?52:28);
          indexes.push(j);vertices.push(x,y,z);if(normalTarget)normalDeltas.push(dx,dy,dz);
        }
      }
      // Fitted face layers share weight slots even when a shape doesn't move that part.
      // Do not emit redundant zero shapes or curves.
      if(!indexes.length) return null;
      if(!blend){
        blend=add('Deformer',obj.name||'Shapes','BlendShape',[field('Version',int(100))]);
        link(blend,geo);
      }
      const label=clean(target.name||labels.find(name=>dictionary[name]===i)||'Shape '+(i+1))||'Shape '+(i+1);
      let name=label,suffix=1;
      while(names.has(name)) name=label.slice(0,48)+' '+(++suffix);
      names.add(name);
      const weight=weights[i]*100;
      const channel=add('Deformer',name,'BlendShapeChannel',[field('Version',int(100)),
        field('DeformPercent',weight),field('FullWeights',new Float64Array([100]))],'SubDeformer');
      const shape=add('Geometry',name,'Shape',[field('Version',int(100)),field('Indexes',new Int32Array(indexes)),
        field('Vertices',new Float64Array(vertices)),...(normalTarget?[field('Normals',new Float64Array(normalDeltas))]:[])]);
      link(channel,blend);link(shape,channel);
      return channel;
    });
    shapeChannels.set(obj,result);
  }

  for(const [obj,parent] of ids){
    if(!obj.isMesh) continue;
    const id=obj.isSkinnedMesh&&obj.children.some(c=>c.isBone)?add('Model',obj.name||'Surface','Mesh',model(new T.Object3D())):parent;
    if(id!==parent) link(id,parent);
    if(obj.isInstancedMesh) throw Error('Convert instances to meshes before FBX export.');
    const g=obj.geometry;
    const attrs=g.attributes;
    const corners=skinCorners(obj),uvSets=fbxUvSets(g,!!corners);
    const components=3+(attrs.normal?3:0)+uvSets.length*2+(attrs.color?4:0);
    budget(attrs.position.count*components*8+(g.index?.count??attrs.position.count)*4);
    if(corners)budget(corners.length*10);
    const geo=add('Geometry',obj.name||'Mesh','Mesh',geometry(g,[obj.material].flat().length,corners,uvSets));
    link(geo,id);
    shapes(obj,geo);
    for(const mat of [obj.material].flat()) link(material(mat),id);
    if(!obj.isSkinnedMesh) continue;
    const skin=add('Deformer','Skin','Skin',[field('Version',int(101))]);
    link(skin,geo);
    const {skinIndex,skinWeight}=g.attributes;
    const {bones,boneInverses}=obj.skeleton;
    if(!bones?.length||boneInverses?.length!==bones.length) throw Error('Invalid FBX skin skeleton.');
    if(!skinIndex||!skinWeight||skinIndex.itemSize!==4||skinWeight.itemSize!==4||
      skinIndex.count!==attrs.position.count||skinWeight.count!==attrs.position.count)
      throw Error('FBX skinning requires exactly four skinIndex/skinWeight slots per vertex.');
    const poseNode=(node,m)=>n('PoseNode',[],[field('Node',node),field('Matrix',matrix(m))]);
    const bind=basis.matrix.clone().multiply(obj.bindMatrix);
    const pose=[poseNode(id,bind)];
    if(obj.children.some(child=>child.isBone)) pose.push(poseNode(parent,bind));
    const extra=g.attributes.JOINTS_1||g.attributes.WEIGHTS_1||g.attributes.joints_1||g.attributes.weights_1;
    const groups=extra?collectSkinInfluences(g,bones.length):bones.map(()=>({vertices:[],weights:[]}));
    if(!extra)for(let i=0;i<skinIndex.count;i++){
      let sum=0;
      for(let j=0;j<4;j++){
        const w=skinWeight.getComponent(i,j);
        const bi=skinIndex.getComponent(i,j);
        if(!Number.isFinite(w)||w<0) throw Error('Invalid or negative FBX skin weight at vertex '+i+'.');
        if(w>0){
          if(!Number.isInteger(bi)||bi<0||bi>=bones.length) throw Error('Out-of-range FBX bone index '+bi+' at vertex '+i+'.');
          const group=groups[bi];
          group.vertices.push(i);group.weights.push(w);
          sum+=w;
        }
      }
      if(sum<=0) throw Error('Unassigned FBX skin vertex '+i+'.');
      if(Math.abs(sum-1)>1e-3) throw Error('Unnormalized FBX skin weights at vertex '+i+'.');
    }
    bones.forEach((bone,k)=>{
      const {vertices,weights}=groups[k];
      const inverse=boneInverses[k];
      const world=basis.matrix.clone().multiply(inverse.clone().invert());
      pose.push(poseNode(ids.get(bone),world));
      budget(vertices.length*12);
      const cluster=add('Deformer',bone.name,'Cluster',[field('Version',int(100)),
        field('Indexes',new Int32Array(vertices)),field('Weights',new Float64Array(weights)),
        field('Transform',matrix(inverse.clone().multiply(obj.bindMatrix))),
        field('TransformAssociateModel',matrix(basis.matrix.clone().multiply(obj.bindMatrix))),
        field('TransformLink',matrix(world))],'SubDeformer');
      link(cluster,skin);link(ids.get(bone),cluster);
    });
    add('Pose','BindPose','BindPose',[field('Type','BindPose'),field('Version',int(100)),
      field('NbPoseNodes',int(pose.length)),...pose]);
  }

  const names=new Set();
  let samples=0;
  for(const clip of chosen){
    const name=clean(chosen.length===1&&rename.trim()?rename:clip.name)||'Take';
    if(names.has(name)) throw Error('Duplicate clip name. Rename a clip first.');
    names.add(name);
    const stack=add('AnimationStack',name,'',[props(prop('LocalStart','KTime',0n),prop('LocalStop','KTime',ticks(clip.duration)),
      prop('ReferenceStart','KTime',0n),prop('ReferenceStop','KTime',ticks(clip.duration)))],'AnimStack');
    const layer=add('AnimationLayer',name,'',[props()],'AnimLayer');
    link(layer,stack);
    for(const track of clip.tracks){
      const {nodeName,propertyName:key,propertyIndex}=T.PropertyBinding.parseTrackName(track.name);
      const obj=T.PropertyBinding.findNode(root,nodeName);
      const morph=key==='morphTargetInfluences',channel=channels[key];
      if((!morph&&!channel)||!ids.has(obj)) throw Error('Unsupported FBX track '+track.name+'. Use GLB.');
      const interp=track.createInterpolant();
      let slots;
      if(morph){
        const targets=shapeChannels.get(obj);
        if(!targets) throw Error('Missing FBX shape targets.');
        if(propertyIndex!==undefined){
          const index=obj.morphTargetDictionary?.[propertyIndex]??Number(propertyIndex);
          if(!Number.isInteger(index)||index<0||index>=targets.length||interp.resultBuffer.length!==1)
            throw Error('Invalid FBX shape animation track.');
          slots=[targets[index]];
        }else{
          if(interp.resultBuffer.length!==targets.length) throw Error('Invalid FBX shape animation track.');
          slots=targets;
        }
        if(!slots.some(Boolean)) continue;
      }
      const end=track.times.at(-1);
      const steps=Math.ceil(end*30),count=morph?slots.filter(Boolean).length:1;
      if(!Number.isFinite(steps)||samples+steps*count>FBX_SAMPLES) throw Error('Shorten the animation or export one clip.');
      const byTick=new Map();
      // Authored keys are Float32. Use the same precision for frame samples,
      // then collapse any times that quantize to the same integer FBX tick.
      for(let i=0;i<steps;i++){
        const time=Math.fround(i/30);
        byTick.set(ticks(time),time);
      }
      for(const time of track.times) byTick.set(ticks(time),time);
      // Blender and others read every key as linear. A hold key 1 ms before each change keeps a stepped track stepped.
      if(track.getInterpolation()===T.InterpolateDiscrete) for(let i=1;i<track.times.length;i++){
        const time=Math.fround(track.times[i]-.001);
        if(time>track.times[i-1]) byTick.set(ticks(time),time);
      }
      const entries=[...byTick].sort((a,b)=>a[1]-b[1]).map(([tick,time])=>({tick,time,value:transform(key,interp.evaluate(time))}));
      if(key==='quaternion'&&track.getInterpolation()!==T.InterpolateDiscrete){
        const q=new T.Quaternion();
        for(let i=1;i<entries.length;i++){
          const a=entries[i-1],b=entries[i];b.value=nearest(a.value,b.value);
          // Near the pole 30 keys a second are too few for angles. Halve the step where the curve would leave the real turn.
          const time=(a.time+b.time)/2;if(b.time-a.time<1/1000) continue;
          if(angles(a.value.map((v,c)=>(v+b.value[c])/2)).angleTo(q.fromArray(interp.evaluate(time)).normalize())>.005){entries.splice(i,0,{tick:ticks(time),time,value:transform(key,q.toArray())});i--;}
        }
      }
      samples+=entries.length*count;
      if(samples>FBX_SAMPLES) throw Error('Shorten the animation or export one clip.');
      const values=entries.map(e=>e.value);
      const keyTime=BigInt64Array.from(entries,e=>e.tick);
      const makeNode=(name,propsByChannel,parent,property)=>{
        const node=add('AnimationCurveNode',name,'',[props(...propsByChannel)],'AnimCurveNode');
        link(node,layer);link(node,parent,property);
        return node;
      };
      const makeCurve=(node,i,property,factor=1)=>{
        const data=Float32Array.from(values,v=>v[i]*factor);
        if(!data.every(Number.isFinite)) throw Error('Invalid FBX animation values.');
        const curve=add('AnimationCurve','','',[field('Default',data[0]),field('KeyVer',int(4008)),
          field('KeyTime',keyTime),field('KeyValueFloat',data),
          field('KeyAttrFlags',new Int32Array([track.getInterpolation()===T.InterpolateDiscrete?2:4])),
          field('KeyAttrDataFloat',new Float32Array(4)),field('KeyAttrRefCount',new Int32Array([data.length]))],'AnimCurve');
        link(curve,node,property);
      };
      if(morph){
        slots.forEach((id,i)=>{
          if(id===null) return;
          const property='d|DeformPercent';
          const node=makeNode('DeformPercent',[prop(property,'Number',values[0][i]*100)],id,'DeformPercent');
          makeCurve(node,i,property,100);
        });
      }else{
        const node=makeNode(channel[4],Array.from('XYZ',a=>prop('d|'+a,'Number',0)),ids.get(obj),channel);
        for(let i=0;i<3;i++) makeCurve(node,i,'d|'+'XYZ'[i]);
      }
    }
  }
  const axes={UpAxis:z?2:1,UpAxisSign:1,FrontAxis:z?1:2,FrontAxisSign:z?-1:1,CoordAxis:0,CoordAxisSign:1};
  const types=new Map();
  for(const o of objects) types.set(o.name,(types.get(o.name)||0)+1);
  return encode([
    n('FBXHeaderExtension',[],[field('FBXHeaderVersion',int(1003)),field('FBXVersion',int(7400)),field('Creator','Sculta')]),
    n('GlobalSettings',[],[field('Version',int(1000)),props(...Object.entries(axes).map(([k,v])=>field('P',k,'int','Integer','',int(v))),
      prop('UnitScaleFactor','Number',100),prop('OriginalUnitScaleFactor','Number',100),field('P','TimeMode','enum','','',int(6)))]),
    n('Documents',[],[field('Count',int(1)),n('Document',[1n,'Scene','Scene'],[props(),field('RootNode',0n)])]),
    n('Definitions',[],[field('Version',int(100)),field('Count',int(objects.length)),
      ...Array.from(types,([type,count])=>n('ObjectType',[type],[field('Count',int(count))]))]),
    n('Objects',[],objects),n('Connections',[],links)
  ]);
}
