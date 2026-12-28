// Snapshot current Three.js world-space mesh data without modifying the editor.
import * as T from '../vendor/three/build/three.module.js';
const array=v=>v.toArray(), color=(c,f=[1,1,1])=>c?.isColor?array(c):f;
const MAX_TRIANGLES=250000, MAX_TEXTURE_BYTES=64*1024*1024;
const overrideRanges={transmission:[0,1],ior:[1.00001,3],roughness:[0,1],metalness:[0,1],subsurface:[0,1],subsurfaceRadius:[0,1000]};
export function validatePathtraceMaterial(value){
 if(!value||Object.getPrototypeOf(value)!==Object.prototype)throw Error('Invalid pathtrace material override');
 const result={};for(const [k,v] of Object.entries(value)){
  if(k==='subsurfaceColor'||k==='absorption'){const max=k==='absorption'?1000:1;if(!Array.isArray(v)||v.length!==3||v.some(x=>!Number.isFinite(x)||x<0||x>max))throw Error('Invalid '+k);result[k]=v.slice();continue}
  const range=Object.hasOwn(overrideRanges,k)&&overrideRanges[k];if(!range||!Number.isFinite(v)||v<range[0]||v>range[1])throw Error('Invalid '+k+' pathtrace material override');result[k]=v;
 }return result;
}
export function setPathtraceMaterialOverride(material,changes){
 if(!material?.isMaterial)throw Error('Invalid material target');
 if(changes===null){delete material.userData.pathtraceMaterial;return null}
 const value=validatePathtraceMaterial({...material.userData.pathtraceMaterial,...validatePathtraceMaterial(changes)});material.userData.pathtraceMaterial=value;return value;
}
export function snapshotTraceScene(scene,camera,{root=null,includeFloor=null,transparentBackground=false,maxTriangles=MAX_TRIANGLES}={}){
 if(!scene||!camera||!Number.isInteger(maxTriangles)||maxTriangles<1||maxTriangles>MAX_TRIANGLES)throw Error('Invalid snapshot options');
 scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);
 const triangles=[],materials=[],lights=[],matIds=new Map(),textureCache=new Map(),warnings=[];let bytes=0,objectId=0;
 function texture(t){
 if(!t)return null;if(textureCache.has(t))return textureCache.get(t);
 const image=t.image??t.source?.data;let {width,height}=image??{};width=width||image?.naturalWidth;height=height||image?.naturalHeight;
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)throw Error('Texture image unavailable for path tracing');
 let data,channels=4;
 if(image.data&&(image.data instanceof Uint8Array||image.data instanceof Uint8ClampedArray||image.data instanceof Float32Array||image.data instanceof Uint16Array)){channels=image.data.length/(width*height);if(![1,2,3,4].includes(channels))throw Error('Unsupported texture channels');data=image.data instanceof Uint16Array&&t.type===T.HalfFloatType?Float32Array.from(image.data,x=>T.DataUtils.fromHalfFloat(x)):image.data.slice();}
 else{if(typeof document==='undefined')throw Error('Texture requires browser canvas extraction');const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);data=ctx.getImageData(0,0,width,height).data}
 bytes+=data.byteLength;if(bytes>MAX_TEXTURE_BYTES)throw Error('Path tracing texture budget exceeded');
 t.updateMatrix?.();const result={width,height,channels,data,colorSpace:t.colorSpace,wrapS:t.wrapS,wrapT:t.wrapT,flipY:t.flipY,matrix:t.matrix?.elements?.slice()};textureCache.set(t,result);return result;
 }
 function material(m){
 if(matIds.has(m))return matIds.get(m);
 if(!m||m.visible===false)return -1;const out={baseColor:color(m.color),roughness:m.roughness??.65,metalness:m.metalness??0,emission:color(m.emissive,[0,0,0]).map(v=>v*(m.emissiveIntensity??1)),transmission:m.transmission??0,ior:m.ior??1.5,opacity:m.opacity??1,alphaTest:m.alphaTest??0,normalScale:m.normalScale?.toArray(),absorption:m.attenuationColor&&Number.isFinite(m.attenuationDistance)&&m.attenuationDistance>0?color(m.attenuationColor).map(v=>-Math.log(Math.max(1e-6,v))/m.attenuationDistance):[0,0,0]};
 const sss=m.userData?.pathtraceSubsurface;if(sss){out.subsurface=sss.amount??0;out.subsurfaceColor=sss.color??[1,.5,.35];out.subsurfaceRadius=sss.radius??0;}
 if(m.userData?.pathtraceMaterial){Object.assign(out,validatePathtraceMaterial(m.userData.pathtraceMaterial));if(out.transmission>0){out.opacity=1;out.alphaTest=0;}}
 if(m.isMeshBasicMaterial)out.emission=out.baseColor.slice();
 for(const k of ['map','roughnessMap','metalnessMap','normalMap','emissiveMap','alphaMap'])if(m[k])out[k]=texture(m[k]);
 if(m.transparent&&out.transmission===0&&m.userData?.pathtraceGlass===true){out.transmission=1;out.opacity=1;}
 const id=materials.length;materials.push(out);matIds.set(m,id);return id;
 }
 function visible(o){for(let v=o;v;v=v.parent)if(v.visible===false||v.userData?.componentOverlay)return false;return true}
 // A hidden object keeps its number, so an ID mask stays on its object when another one hides mid-film.
 function hidden(o){for(let v=o;v;v=v.parent)if(v.userData?.componentOverlay)return false;return !visible(o)}
 function mesh(o){
 if(!o.isMesh||!o.geometry?.attributes?.position)return;if(hidden(o))objectId+=o.isInstancedMesh?o.count:1;if(!visible(o))return;
 const geom=o.geometry,pos=geom.attributes.position,normal=geom.attributes.normal,uv=geom.attributes.uv,col=geom.attributes.color,index=geom.index;
 const limit=index?.count??pos.count,drawStart=geom.drawRange?.start??0,drawEnd=Math.min(limit,drawStart+(geom.drawRange?.count??limit));
 const groups=Array.isArray(o.material)?geom.groups:[{start:0,count:limit,materialIndex:0}];if(!groups.length)return;
 const instances=o.isInstancedMesh?o.count:1;
 if(o.isSkinnedMesh)o.skeleton.update();
 const p=new T.Vector3(),n=new T.Vector3(),normalMatrix=new T.Matrix3(),world=new T.Matrix4(),instance=new T.Matrix4(),ic=new T.Color();
 if(o.isSkinnedMesh||o.morphTargetInfluences?.some(x=>x!==0))warnings.push('Posed geometry exported with geometric normals (deformed normals reconstructed).');
 for(let inst=0;inst<instances;inst++){
 world.copy(o.matrixWorld);if(o.isInstancedMesh){o.getMatrixAt(inst,instance);world.multiply(instance)}normalMatrix.getNormalMatrix(world);const id=++objectId,mirrored=world.determinant()<0;
 for(const group of groups){const mat=Array.isArray(o.material)?o.material[group.materialIndex]:o.material,mi=material(mat);if(mi<0)continue;
 const start=Math.max(group.start,drawStart),end=Math.min(group.start+group.count,drawEnd);
 for(let i=start;i+2<end;i+=3){const indices=[i,i+(mirrored?2:1),i+(mirrored?1:2)].map(k=>index?index.getX(k):k),positions=[],normals=[],uvs=[],colors=[];
 for(const vi of indices){o.getVertexPosition(vi,p);p.applyMatrix4(world);positions.push(...array(p));
 if(normal&&!o.isSkinnedMesh&&!o.morphTargetInfluences?.some(x=>x!==0)){n.fromBufferAttribute(normal,vi).applyNormalMatrix(normalMatrix);normals.push(...array(n))}
 if(uv)uvs.push(uv.getX(vi),uv.getY(vi));
 if((col&&mat.vertexColors)||o.instanceColor){const c=col&&mat.vertexColors?[col.getX(vi),col.getY(vi),col.getZ(vi)]:[1,1,1];if(o.instanceColor){o.getColorAt(inst,ic);c[0]*=ic.r;c[1]*=ic.g;c[2]*=ic.b}colors.push(...c)}
 }
 const a=new T.Vector3(...positions.slice(0,3)),b=new T.Vector3(...positions.slice(3,6)),c=new T.Vector3(...positions.slice(6,9));if(b.sub(a).cross(c.sub(a)).lengthSq()<4e-32)continue;
 if(triangles.length>=maxTriangles)throw Error('Path trace triangle budget exceeded');
 triangles.push({positions,material:mi,objectId:id,...(normals.length?{normals}:{}),...(uvs.length?{uv:uvs}:{}),...(colors.length?{colors}:{}),name:o.name||'Mesh'});
 }}
 }}
 const meshes=root??scene;meshes.traverse(mesh);if(includeFloor&&includeFloor!==meshes)mesh(includeFloor);
 let env=color(scene.background,[0,0,0]).map(v=>v*.15);const environmentMap=scene.environment?.mapping===T.EquirectangularReflectionMapping?texture(scene.environment):null; if(scene.environment&&!environmentMap)warnings.push('Only equirectangular environment maps supported in CPU path tracing.');
 scene.traverse(o=>{if(o.isRectAreaLight&&hidden(o))objectId++;if(!o.isLight||!visible(o))return;const c=color(o.color).map(v=>v*o.intensity);
 if(o.isDirectionalLight){const from=o.getWorldPosition(new T.Vector3()),to=o.target.getWorldPosition(new T.Vector3());lights.push({type:'directional',direction:array(from.sub(to).normalize()),color:c})}
 else if(o.isSpotLight){const from=o.getWorldPosition(new T.Vector3()),to=o.target.getWorldPosition(new T.Vector3());lights.push({type:'spot',position:array(from),direction:array(to.sub(from).normalize()),angle:o.angle,penumbra:o.penumbra,color:c})}else if(o.isPointLight)lights.push({type:'point',position:array(o.getWorldPosition(new T.Vector3())),color:c});
 else if(o.isAmbientLight||o.isHemisphereLight)env=env.map((v,i)=>v+c[i]*.15);
 else if(o.isRectAreaLight){const p=o.getWorldPosition(new T.Vector3()),q=o.getWorldQuaternion(new T.Quaternion()),u=new T.Vector3(1,0,0).applyQuaternion(q).multiplyScalar(o.width/2),v=new T.Vector3(0,1,0).applyQuaternion(q).multiplyScalar(o.height/2);
 const verts=[p.clone().sub(u).sub(v),p.clone().add(u).sub(v),p.clone().add(u).add(v),p.clone().sub(u).add(v)];const mi=materials.length;materials.push({baseColor:[0,0,0],emission:c,roughness:1,metalness:0});const id=++objectId;for(const ix of [[0,1,2],[0,2,3]]){if(triangles.length>=maxTriangles)throw Error('Path trace triangle budget exceeded');triangles.push({positions:ix.flatMap(i=>array(verts[i])),material:mi,objectId:id})}
 }});
 if(!materials.length)materials.push({baseColor:[.8,.8,.8]});
 const position=array(camera.getWorldPosition(new T.Vector3())),forward=array(camera.getWorldDirection(new T.Vector3())),up=array(new T.Vector3(0,1,0).applyQuaternion(camera.getWorldQuaternion(new T.Quaternion())));
 return {triangles,materials,lights,environment:env,environmentMap,environmentIntensity:scene.environmentIntensity??1,environmentRotation:scene.environmentRotation?.y??0,camera:{position,forward,up,fov:camera.getEffectiveFOV?.()??camera.fov??45,orthographic:!!camera.isOrthographicCamera,orthoWidth:camera.isOrthographicCamera?(camera.right-camera.left)/camera.zoom:undefined,orthoHeight:camera.isOrthographicCamera?(camera.top-camera.bottom)/camera.zoom:undefined},transparentBackground,warnings};
}
