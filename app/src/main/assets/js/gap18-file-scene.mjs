// Durable, explicitly scoped static scene archive. One real editable page is
// resident at a time; no placeholders masquerade as authored geometry. Full
// reconstruction is explicit and bounded. IndexedDB pages are Blob payloads;
// only the small immutable manifest is read for enumeration.
import {sha256} from './gap16-storage.mjs';
import {sceneMetadataFor,restoreSceneMetadata} from './gap16-scene.mjs';
import {organization} from './outliner.mjs';
import {pageTextureSlots,capturePageTextures,restorePageTexture,checkPageTexture,textureStamp} from './gap18-page-textures.mjs';
const FORMAT='sculta-static-pages-1',MAGIC=0x31504753,MAX_PAGE=8*1024*1024,MAX_ARCHIVE=128*1024*1024,MAX_MESHES=30000,MAX_PAGES=2048;
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const uuid=()=>globalThis.crypto.randomUUID();
const finite=a=>a.every(Number.isFinite);
const abort=signal=>{if(signal?.aborted)throw new DOMException('Scene archive operation aborted.','AbortError');};
const nameCheck=v=>{if(typeof v!=='string'||!v.trim()||v.length>120||/[\u0000-\u001f\u007f]/.test(v))throw Error('Invalid archive or mesh name.');return v;};
const clone=v=>v&&structuredClone(v);
const arrays={Float32Array,Uint16Array,Uint32Array,Uint8Array};
const width={position:3,normal:3,tangent:4,uv:2,uv1:2,uv2:2,uv3:2,color:3};
function staticMesh(T,o){
 const g=o.geometry,m=o.material,p=g?.attributes?.position;
 if(!o.isMesh||o.isSkinnedMesh||o.isInstancedMesh||o.children.some(c=>!c.userData?.componentOverlay)||!g?.index||!p||p.itemSize!==3||!(p.array instanceof Float32Array)||p.normalized||p.count<3||p.count>200000||
    Object.values(g.morphAttributes??{}).some(v=>v.length)||Object.getOwnPropertyNames(o.userData??{}).some(k=>!['name','scultaAnimationId'].includes(k))||!m?.isMeshStandardMaterial||m.isMeshPhysicalMaterial||
    Object.entries(m).some(([k,v])=>v?.isTexture&&!pageTextureSlots.includes(k))||m.onBeforeCompile!==m.constructor.prototype.onBeforeCompile||o.onBeforeRender!==o.constructor.prototype.onBeforeRender||o.onAfterRender!==o.constructor.prototype.onAfterRender||
    m.blending!==T.NormalBlending||m.depthTest!==true||m.depthWrite!==true||m.alphaTest||m.clippingPlanes?.length||m.vertexColors&&!g.attributes.color||m.transparent||m.opacity!==1||
    m.flatShading||m.wireframe||m.forceSinglePass||m.shadowSide!==null||!m.visible||m.polygonOffset||m.dithering||m.alphaHash||m.alphaToCoverage||m.stencilWrite||m.fog!==true||m.toneMapped!==true||m.colorWrite!==true||m.premultipliedAlpha||o.layers.mask!==1||!o.frustumCulled||
    !finite([...o.position.toArray(),...o.quaternion.toArray(),...o.scale.toArray()])||o.scale.toArray().some(v=>!v)||!o.matrixAutoUpdate)
   throw Error('Unsupported static archive mesh; use independent indexed mesh leaves with basic opaque standard materials and no authoring metadata.');
 if(g.groups.some(x=>!Number.isSafeInteger(x.start)||!Number.isSafeInteger(x.count)||!Number.isSafeInteger(x.materialIndex)||x.materialIndex<0||x.start<0||x.count<0||x.start+x.count>g.index.count)||g.drawRange.start!==0||g.drawRange.count<g.index.count)throw Error('Unsupported partial geometry or material groups.');
 if(!(g.index.array instanceof Uint16Array||g.index.array instanceof Uint32Array)||g.index.itemSize!==1||g.index.normalized||g.index.count<3||g.index.count%3||g.index.array.some(i=>i>=p.count))throw Error('Invalid archive index.');
 for(const [key,a] of Object.entries(g.attributes))if(!Object.hasOwn(width,key)||a.itemSize!==width[key]&&!(key==='color'&&a.itemSize===4)||a.isInterleavedBufferAttribute||!Object.hasOwn(arrays,a.array.constructor.name)||a.count!==p.count||!finite(a.array))throw Error('Unsupported mesh attribute '+key+'.');
 for(const slot of pageTextureSlots)if(m[slot])checkPageTexture(T,m[slot]);
 if(m.roughnessMap&&m.metalnessMap&&(m.roughnessMap.channel!==m.metalnessMap.channel||!m.roughnessMap.matrix.equals(m.metalnessMap.matrix)))throw Error('Unsupported mismatched metallic/roughness UV transforms.');
 const props={color:m.color.toArray(),normalScale:m.normalScale.toArray(),aoMapIntensity:m.aoMapIntensity,metalness:m.metalness,roughness:m.roughness,emissive:m.emissive.toArray(),emissiveIntensity:m.emissiveIntensity,side:m.side,vertexColors:m.vertexColors,name:m.name||''};
 if(!finite([...props.color,...props.emissive,...props.normalScale,props.aoMapIntensity,props.metalness,props.roughness,props.emissiveIntensity])||props.metalness<0||props.metalness>1||props.roughness<0||props.roughness>1||props.emissiveIntensity<0||!['number'].includes(typeof props.side)||![T.FrontSide,T.BackSide,T.DoubleSide].includes(props.side))throw Error('Invalid archive material.');
 return {g,m,props};
}
function groupCheck(o){if(!o?.isGroup||o.children.length<1||o.userData?.componentOverlay||Object.getOwnPropertyNames(o.userData??{}).some(k=>k!=='name')||!o.matrixAutoUpdate||!finite([...o.position.toArray(),...o.quaternion.toArray(),...o.scale.toArray()])||o.scale.toArray().some(v=>!v)||o.layers.mask!==1)throw Error('Unsupported nested archive group.');}
function hierarchyRows(objects){const list=[],stack=objects.map(o=>[o,null,0]).reverse();while(stack.length){const [o,parent,depth]=stack.pop();if(depth>32||list.length>=1024)throw Error('Scene page exceeds hierarchy byte budget.');const index=list.length;list.push({o,parent});if(o.isGroup){groupCheck(o);for(let i=o.children.length-1;i>=0;i--)stack.push([o.children[i],index,depth+1]);}}return list;}
function nodeFields(o){const metadata=sceneMetadataFor(o),org=organization.get(o);if(metadata?.links?.length||metadata?.linkedProject||metadata?.linkedAsset)throw Error('Unsupported linked archive scene metadata.');return {name:nameCheck(o.name||'Mesh'),metadata,organization:org,position:o.position.toArray(),quaternion:o.quaternion.toArray(),scale:o.scale.toArray(),visible:o.visible,castShadow:o.castShadow,receiveShadow:o.receiveShadow,renderOrder:o.renderOrder};}
export function packStaticPage(T,objects,{maxBytes=MAX_PAGE,textures=new Map()}={}){
 if(!Array.isArray(objects)||!objects.length||objects.length>512)throw Error('Invalid archive page object count.');
 const geos=[],mats=[],meshes=[],textureRows=[],nodes=[],buffers=[],geomMap=new Map(),matMap=new Map(),texMap=new Map(),pixelMap=new Map();let length=0;
 const attr=a=>{const array=a.array,offset=length;length+=array.byteLength;const padding=(4-length%4)%4;length+=padding;
  if(length>maxBytes)throw Error('Scene page exceeds byte budget.');buffers.push({offset,array});return {offset,length:array.length,type:array.constructor.name,size:a.itemSize,normalized:a.normalized};};
 for(const {o,parent} of hierarchyRows(objects)){
  if(o.isGroup){nodes.push({kind:'group',parent,...nodeFields(o)});continue;}
  const {g,m,props}=staticMesh(T,o);let gi=geomMap.get(g),mi=matMap.get(m);
  if(gi===undefined){gi=geos.length;geomMap.set(g,gi);geos.push({index:attr(g.index),attributes:Object.fromEntries(Object.entries(g.attributes).map(([k,a])=>[k,attr(a)])),groups:g.groups.map(x=>({...x}))});}
  if(mi===undefined){mi=mats.length;matMap.set(m,mi);const maps={};for(const slot of pageTextureSlots){const t=m[slot];if(!t)continue;let ti=texMap.get(t);if(ti===undefined){const captured=textures.get(t);if(!captured)throw Error('Page image textures require asynchronous archive capture.');ti=textureRows.length;texMap.set(t,ti);let payload=pixelMap.get(captured.data);if(payload===undefined){payload=textureRows.length;pixelMap.set(captured.data,payload);textureRows.push({...captured.meta,payload:attr({array:captured.data,itemSize:1,normalized:false})});}else textureRows.push({...captured.meta,sharedPayload:payload});}maps[slot]=ti;}mats.push({...props,maps});}
  const row={...nodeFields(o),geometry:gi,material:mi};nodes.push({kind:'mesh',parent,mesh:meshes.length});meshes.push(row);
 }
 if(!meshes.length||meshes.length>512)throw Error('Scene page exceeds mesh byte budget.');
 const json=encoder.encode(JSON.stringify({geos,mats,meshes,nodes,textures:textureRows})),header=8+json.length+(4-json.length%4)%4,total=header+length;
 if(total>maxBytes)throw Error('Scene page exceeds byte budget.');const bytes=new Uint8Array(total),v=new DataView(bytes.buffer);v.setUint32(0,MAGIC,true);v.setUint32(4,json.length,true);bytes.set(json,8);
 for(const {offset,array} of buffers)bytes.set(new Uint8Array(array.buffer,array.byteOffset,array.byteLength),header+offset);
 return {bytes,meshes:meshes.length,geometryBytes:length};
}
export function unpackStaticPage(T,bytes,{maxBytes=MAX_PAGE}={}){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength<10||bytes.byteLength>maxBytes)throw Error('Invalid scene page size.');
 const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),n=data.getUint32(4,true),header=8+n+(4-n%4)%4;
 if(data.getUint32(0,true)!==MAGIC||n<2||n>1024*1024||header>bytes.length)throw Error('Invalid archive page header.');
 const {geos,mats,meshes,nodes,textures=[]}=JSON.parse(decoder.decode(bytes.subarray(8,8+n)));
 if(![geos,mats,meshes].every(a=>Array.isArray(a)&&a.length>0&&a.length<=512))throw Error('Invalid archive page rows.');
 const seen=[];function attribute(a){const Type=Object.hasOwn(arrays,a?.type)&&arrays[a.type];if(!Type||!Number.isSafeInteger(a.offset)||a.offset<0||a.offset%4||!Number.isSafeInteger(a.length)||a.length<=0||!Number.isSafeInteger(a.size)||a.size<1||a.size>4||a.length%a.size||typeof a.normalized!=='boolean')throw Error('Invalid page attribute.');
  const start=header+a.offset,end=start+a.length*Type.BYTES_PER_ELEMENT;if(end>bytes.length||seen.some(([s,e])=>start<e&&end>s))throw Error('Invalid or overlapping page payload.');seen.push([start,end]);
  const v=new Type(bytes.slice(start,end).buffer);if(!finite(v))throw Error('Nonfinite page value.');return new T.BufferAttribute(v,a.size,a.normalized);}
 const root=new T.Group(),geometry=[],materials=[],maps=[],decodedMeshes=[],metadataIds=new Set();
 function restoreMeta(o,row){if(row.metadata){if(row.metadata.links?.length||row.metadata.linkedProject||row.metadata.linkedAsset||metadataIds.has(row.metadata.id))throw Error('Invalid archive scene metadata.');metadataIds.add(row.metadata.id);o.userData.scultaSceneManagement=row.metadata;restoreSceneMetadata(o,true);}const org=row.organization;if(org){if(typeof org!=='object'||Object.keys(org).some(k=>!['group','locked'].includes(k))||typeof org.group!=='string'&&org.group!==undefined||typeof org.locked!=='boolean'&&org.locked!==undefined)throw Error('Invalid page organization.');organization.set(o,org);}}
 try{
  for(const g of geos){const next=new T.BufferGeometry();geometry.push(next);next.setIndex(attribute(g.index));
   if(!g.attributes||!g.attributes.position||Object.keys(g.attributes).some(k=>!Object.hasOwn(width,k)))throw Error('Invalid page attributes.');for(const [k,a] of Object.entries(g.attributes))next.setAttribute(k,attribute(a));
   if(!Array.isArray(g.groups)||g.groups.length>512)throw Error('Invalid page groups.');for(const x of g.groups)next.addGroup(x.start,x.count,x.materialIndex);
   next.computeBoundingBox();next.computeBoundingSphere();}
  if(!Array.isArray(textures)||textures.length>64)throw Error('Invalid archive texture table.');const pixels=[];for(let i=0;i<textures.length;i++){const row=textures[i];let data;if(row.sharedPayload!==undefined){if(!Number.isSafeInteger(row.sharedPayload)||row.sharedPayload<0||row.sharedPayload>=i||!pixels[row.sharedPayload])throw Error('Invalid shared page texture payload.');data=pixels[row.sharedPayload];}else data=attribute(row.payload).array;pixels.push(data);maps.push(restorePageTexture(T,row,data));}
  for(const m of mats){const next=new T.MeshStandardMaterial();materials.push(next);if(typeof m?.name!=='string'||m.name.length>120||!Array.isArray(m.color)||m.color.length!==3||!Array.isArray(m.emissive)||m.emissive.length!==3||!finite([...m.color,...m.emissive])||typeof m.vertexColors!=='boolean')throw Error('Invalid page material.');
   next.color.fromArray(m.color);next.emissive.fromArray(m.emissive);for(const k of ['metalness','roughness','emissiveIntensity','side','vertexColors','name'])next[k]=m[k];if(m.normalScale)next.normalScale.fromArray(m.normalScale);if(m.aoMapIntensity!==undefined)next.aoMapIntensity=m.aoMapIntensity;if(m.maps)for(const [slot,i] of Object.entries(m.maps)){if(!pageTextureSlots.includes(slot)||!Number.isSafeInteger(i)||!maps[i])throw Error('Invalid archive texture reference.');next[slot]=maps[i];}}
  for(const m of meshes){if(!geometry[m.geometry]||!materials[m.material]||!Number.isSafeInteger(m.geometry)||!Number.isSafeInteger(m.material)||![m.position,m.quaternion,m.scale].every(Array.isArray)||m.position.length!==3||m.quaternion.length!==4||m.scale.length!==3||!finite([...m.position,...m.quaternion,...m.scale])||!['visible','castShadow','receiveShadow'].every(k=>typeof m[k]==='boolean')||!Number.isFinite(m.renderOrder))throw Error('Invalid page mesh.');
   const o=new T.Mesh(geometry[m.geometry],materials[m.material]);o.name=nameCheck(m.name);o.position.fromArray(m.position);o.quaternion.fromArray(m.quaternion);o.scale.fromArray(m.scale);o.visible=m.visible;o.castShadow=m.castShadow;o.receiveShadow=m.receiveShadow;o.renderOrder=m.renderOrder;staticMesh(T,o);restoreMeta(o,m);decodedMeshes.push(o);}
  if(nodes!==undefined){if(!Array.isArray(nodes)||!nodes.length||nodes.length>1024)throw Error('Invalid archive hierarchy table.');const built=[],used=new Set();for(let i=0;i<nodes.length;i++){const n=nodes[i];if(n.parent!==null&&(!Number.isSafeInteger(n.parent)||n.parent<0||n.parent>=i||!built[n.parent]?.isGroup))throw Error('Invalid archive parent.');let o;
    if(n.kind==='mesh'){if(!Number.isSafeInteger(n.mesh)||!decodedMeshes[n.mesh]||used.has(n.mesh))throw Error('Invalid archive mesh hierarchy reference.');used.add(n.mesh);o=decodedMeshes[n.mesh];}
    else if(n.kind==='group'){o=new T.Group();o.name=nameCheck(n.name);if(![n.position,n.quaternion,n.scale].every(Array.isArray)||n.position.length!==3||n.quaternion.length!==4||n.scale.length!==3||!finite([...n.position,...n.quaternion,...n.scale])||Math.abs(n.quaternion.reduce((r,v)=>r+v*v,0)-1)>.002||n.scale.some(v=>!v)||typeof n.visible!=='boolean')throw Error('Invalid archive group transform.');o.position.fromArray(n.position);o.quaternion.fromArray(n.quaternion);o.scale.fromArray(n.scale);o.visible=n.visible;o.castShadow=n.castShadow===true;o.receiveShadow=n.receiveShadow===true;o.renderOrder=n.renderOrder??0;restoreMeta(o,n);}
    else throw Error('Invalid archive hierarchy kind.');built.push(o);(n.parent===null?root:built[n.parent]).add(o);
   }if(used.size!==decodedMeshes.length)throw Error('Unreferenced hierarchy mesh.');for(const o of built)if(o.isGroup)groupCheck(o);
  }else root.add(...decodedMeshes);
  if(new Set(meshes.map(m=>m.geometry)).size!==geometry.length||new Set(meshes.map(m=>m.material)).size!==materials.length)throw Error('Unreferenced archive resources.');return root;
 }catch(e){geometry.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());maps.forEach(t=>t.dispose());throw e;}
}
function sceneChildren(root){if(!root?.isGroup||root.children.length<1||root.children.length>MAX_MESHES||!root.matrixAutoUpdate||root.position.lengthSq()||!root.quaternion.toArray().every((v,i)=>v===[0,0,0,1][i])||!root.scale.equals({x:1,y:1,z:1})||!root.visible||Object.keys(root.userData??{}).some(k=>k!=='name'))throw Error('Archive requires a static scene with identity root; bake transformed root first.');return root.children;}
function disposeTree(root){const g=new Set(),m=new Set(),maps=new Set();root.traverse(o=>{if(o.geometry)g.add(o.geometry);if(o.material){m.add(o.material);for(const t of Object.values(o.material))if(t?.isTexture)maps.add(t);}});g.forEach(v=>v.dispose());m.forEach(v=>v.dispose());maps.forEach(t=>t.dispose());}
function meshStamp(o){const g=o.geometry,m=o.material;return JSON.stringify([o.name,o.visible,o.castShadow,o.receiveShadow,o.renderOrder,o.position.toArray(),o.quaternion.toArray(),o.scale.toArray(),o.userData,sceneMetadataFor(o),organization.get(o),g?.groups,g?.drawRange,m?.color?.toArray(),m?.metalness,m?.roughness,m?.emissive?.toArray(),m?.emissiveIntensity,m?.side,m?.vertexColors,m?.name,Object.values(m??{}).filter(v=>v?.isTexture).map(textureStamp)]);}
export function staticSceneStamp(root){
 const objects=hierarchyRows(sceneChildren(root));return {root,objects:objects.map(({o,parent})=>({o,parent,g:o.geometry,m:o.material,stamp:meshStamp(o),attributes:Object.entries(o.geometry?.attributes??{}).map(([k,a])=>[k,a,a.version]),index:o.geometry?.index,indexVersion:o.geometry?.index?.version}))};
}
export function assertStaticSceneStamp(root,stamp){const rows=hierarchyRows(sceneChildren(root));if(root!==stamp.root||rows.length!==stamp.objects.length||stamp.objects.some((s,i)=>{const {o,parent}=rows[i],g=o.geometry;return o!==s.o||parent!==s.parent||g!==s.g||o.material!==s.m||meshStamp(o)!==s.stamp||g?.index!==s.index||g?.index?.version!==s.indexVersion||Object.keys(g?.attributes??{}).length!==s.attributes.length||s.attributes.some(([k,a,v])=>g.attributes[k]!==a||a.version!==v);} ))throw Error('Scene changed during storage; archive operation discarded.');}
function spatialBounds(T,objects){const box=new T.Box3();for(const o of objects){o.updateWorldMatrix(true,true);o.traverse(mesh=>{if(!mesh.isMesh)return;const p=mesh.geometry?.attributes?.position;if(!p||p.itemSize!==3)throw Error('Archive spatial bounds require real indexed mesh positions.');const b=new T.Box3().setFromBufferAttribute(p).applyMatrix4(mesh.matrixWorld);if(b.isEmpty()||!finite([...b.min.toArray(),...b.max.toArray()]))throw Error('Invalid spatial archive bounds.');box.union(b);});}return [...box.min.toArray(),...box.max.toArray()];}
const meshCount=root=>{let n=0;root.traverse(o=>{if(o.isMesh)n++;});return n;};
async function spatialOrder(T,objects,pageMeshes,{signal,current}){
 const records=[];for(let i=0;i<objects.length;i++){abort(signal);const o=objects[i],a=spatialBounds(T,[o]);records.push({o,i,center:a.slice(0,3).map((x,j)=>(x+a[j+3])/2)});if((i+1)%64===0){await new Promise(r=>setTimeout(r,0));current();}}
 // Recursive longest-axis median partition with split points aligned to page
 // capacities. Clusters of distant districts are not blended by row order.
 function split(list){if(list.length<=pageMeshes)return list;
   const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(const r of list)for(let j=0;j<3;j++){min[j]=Math.min(min[j],r.center[j]);max[j]=Math.max(max[j],r.center[j]);}
   let axis=0;for(let j=1;j<3;j++)if(max[j]-min[j]>max[axis]-min[axis])axis=j;
   list.sort((a,b)=>a.center[axis]-b.center[axis]||a.i-b.i);
   const at=Math.min(list.length-1,Math.max(pageMeshes,Math.floor(list.length/pageMeshes/2)*pageMeshes));
   return split(list.slice(0,at)).concat(split(list.slice(at)));
 }
 return split(records).map(r=>r.o);
}
const validBounds=b=>Array.isArray(b)&&b.length===6&&finite(b)&&b.slice(0,3).every((v,i)=>v<=b[i+3]);
const totalBytes=pages=>pages.reduce((n,p)=>n+p.bytes,0);
function validManifest(m){if(!m||m.format!==FORMAT||typeof m.id!=='string'||!m.id||typeof m.label!=='string'||!Number.isSafeInteger(m.version)||m.version<1||!Array.isArray(m.pages)||!m.pages.length||m.pages.length>MAX_PAGES||m.pages.some(p=>typeof p.key!=='string'||!Number.isSafeInteger(p.bytes)||p.bytes<=0||p.bytes>MAX_PAGE||!Number.isSafeInteger(p.meshes)||p.meshes<1||p.meshes>512||!/^[a-f0-9]{64}$/.test(p.hash)||p.bounds!==undefined&&!validBounds(p.bounds))||m.pages.reduce((n,p)=>n+p.meshes,0)>MAX_MESHES||totalBytes(m.pages)>MAX_ARCHIVE)throw Error('Invalid scene archive manifest.');return m;}
export class MemorySceneArchiveBackend{
 constructor(){this.manifests=new Map();this.pages=new Map();this.staged=new Map();this.reads=0;}
 async manifest(id){return clone(this.manifests.get(id));}async list(){return [...this.manifests.values()].map(clone);}
 async begin(stage){this.staged.set(stage,[]);}async write(stage,key,bytes){const s=this.staged.get(stage);if(!s)throw Error('Invalid staging operation.');s.push(key);this.pages.set(key,bytes.slice());}
 async publish(stage,m,expected,retired=[]){if((this.manifests.get(m.id)?.version??0)!==expected)throw Error('Archive version conflict.');if(!this.staged.has(stage))throw Error('Invalid staging operation.');const count=this.manifests.size+(expected===0?1:0),sum=totalBytes(m.pages)+[...this.manifests.values()].filter(x=>x.id!==m.id).reduce((n,x)=>n+totalBytes(x.pages),0);if(count>16||sum>MAX_ARCHIVE)throw Error('Local archive storage budget exceeded.');this.manifests.set(m.id,clone(m));for(const key of retired)this.pages.delete(key);this.staged.delete(stage);}
 async discard(stage){for(const k of this.staged.get(stage)??[])this.pages.delete(k);this.staged.delete(stage);}
 async read(key){this.reads++;return this.pages.get(key)?.slice();}
 async remove(id,version){const m=this.manifests.get(id);if(m?.version!==version)throw Error('Archive version conflict.');for(const {key} of m.pages)this.pages.delete(key);this.manifests.delete(id);}
}
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??Error('Scene storage transaction aborted.'));tx.onerror=()=>reject(tx.error??Error('Scene storage transaction failed.'));});
const LEASE=5*60*1000;
export class IndexedSceneArchiveBackend{
 constructor(idb=globalThis.indexedDB,name='sculta-file-scene-1'){
  this.ready=new Promise((resolve,reject)=>{if(!idb)return reject(Error('IndexedDB unavailable.'));const r=idb.open(name,1);r.onupgradeneeded=()=>{for(const key of ['manifest','page','stage'])r.result.createObjectStore(key);};r.onsuccess=()=>{r.result.onversionchange=()=>r.result.close();resolve(r.result);};r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Scene archive store blocked.'));});
 }
 async manifest(id){const db=await this.ready;return request(db.transaction('manifest').objectStore('manifest').get(id));}
 async list(){const db=await this.ready;return request(db.transaction('manifest').objectStore('manifest').getAll());}
 async begin(stage){const db=await this.ready,tx=db.transaction('stage','readwrite'),complete=done(tx);tx.objectStore('stage').add({keys:[],expires:Date.now()+LEASE},stage);await complete;}
 async write(stage,key,bytes){const db=await this.ready,tx=db.transaction(['stage','page'],'readwrite'),complete=done(tx),s=tx.objectStore('stage'),r=s.get(stage);let invalid=false;r.onsuccess=()=>{const v=r.result;if(!v||v.expires<=Date.now()||v.keys.length>=MAX_PAGES){invalid=true;tx.abort();return;}tx.objectStore('page').add(new Blob([bytes]),key);s.put({keys:[...v.keys,key],expires:Date.now()+LEASE},stage);};try{await complete;}catch(e){throw invalid?Error('Archive staging lease expired.'):e;}}
 async publish(stage,m,expected,retired=[]){const db=await this.ready,tx=db.transaction(['stage','page','manifest'],'readwrite'),complete=done(tx),s=tx.objectStore('stage'),ms=tx.objectStore('manifest'),prior=ms.get(m.id),archives=ms.getAll(),journal=s.get(stage);let invalid=false,quota=false;
  journal.onsuccess=()=>{if((prior.result?.version??0)!==expected||!journal.result||journal.result.expires<=Date.now()){invalid=true;tx.abort();return;}const others=archives.result.filter(x=>x.id!==m.id);if(others.length>=16||totalBytes(m.pages)+others.reduce((n,x)=>n+totalBytes(x.pages),0)>MAX_ARCHIVE){quota=true;tx.abort();return;}ms.put(m,m.id);s.delete(stage);for(const k of retired)tx.objectStore('page').delete(k);};try{await complete;}catch(e){throw quota?Error('Local archive storage budget exceeded.'):invalid?Error('Archive version conflict or expired stage.'):e;}}
 async discard(stage){const db=await this.ready,tx=db.transaction(['stage','page'],'readwrite'),complete=done(tx),s=tx.objectStore('stage'),r=s.get(stage);r.onsuccess=()=>{for(const k of r.result?.keys??[])tx.objectStore('page').delete(k);s.delete(stage);};await complete;}
 async read(key){const db=await this.ready,blob=await request(db.transaction('page').objectStore('page').get(key));if(!(blob instanceof Blob)||blob.size>MAX_PAGE)throw Error('Missing or oversized archive page.');return new Uint8Array(await blob.arrayBuffer());}
 async reclaim(){const db=await this.ready,tx=db.transaction(['stage','page'],'readwrite'),complete=done(tx),r=tx.objectStore('stage').openCursor();r.onsuccess=()=>{const c=r.result;if(!c)return;if(c.value.expires<=Date.now()){for(const k of c.value.keys)tx.objectStore('page').delete(k);c.delete();}c.continue();};await complete;}
 async remove(id,version){const db=await this.ready,tx=db.transaction(['manifest','page'],'readwrite'),complete=done(tx),s=tx.objectStore('manifest'),r=s.get(id);let conflict=false;r.onsuccess=()=>{const m=r.result;if(m?.version!==version){conflict=true;tx.abort();return;}for(const {key} of m.pages)tx.objectStore('page').delete(key);s.delete(id);};try{await complete;}catch(e){throw conflict?Error('Archive version conflict.'):e;}}
 async close(){(await this.ready).close();}
}
export class FileSceneArchive{
 constructor(T,backend,{pageMeshes=32,maxPageBytes=MAX_PAGE,maxArchiveBytes=MAX_ARCHIVE}={}){
  if(!Number.isSafeInteger(pageMeshes)||pageMeshes<1||pageMeshes>512||!Number.isSafeInteger(maxPageBytes)||maxPageBytes<1024||maxPageBytes>MAX_PAGE||!Number.isSafeInteger(maxArchiveBytes)||maxArchiveBytes<maxPageBytes||maxArchiveBytes>MAX_ARCHIVE)throw Error('Invalid archive budget.');Object.assign(this,{T,backend,pageMeshes,maxPageBytes,maxArchiveBytes});}
 async list(){return this.backend.list();}
 async create(root,label,{signal,onProgress=()=>{},current=()=>{},spatial=false}={}){
  const source=sceneChildren(root).slice(),objects=spatial?await spatialOrder(this.T,source,this.pageMeshes,{signal,current}):source,id=uuid(),stage=uuid(),manifest={format:FORMAT,id,label:nameCheck(label),rootName:root.name?nameCheck(root.name):'',version:1,pages:[]};let published=false;abort(signal);
  await this.backend.reclaim?.();if((await this.backend.list()).length>=16)throw Error('Local scene archive count limit reached; remove an old archive first.');await this.backend.begin(stage);
  try{for(let i=0;i<objects.length;){abort(signal);current();let n=Math.min(this.pageMeshes,objects.length-i),packed;
   // Back off page grouping when large meshes do not fit the byte ceiling.
   for(;;){try{const group=objects.slice(i,i+n),textures=await capturePageTextures(this.T,group,{signal,maxBytes:this.maxPageBytes});packed=packStaticPage(this.T,group,{maxBytes:this.maxPageBytes,textures});break;}catch(e){if(n===1||!String(e.message).includes('byte budget'))throw e;n=Math.max(1,Math.floor(n/2));}}
   const {bytes,meshes}=packed,key=uuid(),hash=await sha256(bytes);abort(signal);current();const p={key,hash,bytes:bytes.length,meshes,bounds:spatialBounds(this.T,objects.slice(i,i+n))};manifest.pages.push(p);
   if(manifest.pages.length>MAX_PAGES||totalBytes(manifest.pages)>this.maxArchiveBytes)throw Error('Scene archive exceeds storage budget.');await this.backend.write(stage,key,bytes);i+=n;onProgress({objects:i,total:objects.length,pages:manifest.pages.length});}
   abort(signal);current();await this.backend.publish(stage,manifest,0);published=true;return clone(manifest);
  }finally{if(!published)await this.backend.discard(stage);}
 }
 async readPage(m,index,{signal}={}){abort(signal);const p=m.pages[index];if(!p||!Number.isSafeInteger(index))throw Error('Invalid archive page number.');const bytes=await this.backend.read(p.key);abort(signal);if(!bytes||bytes.length!==p.bytes||await sha256(bytes)!==p.hash)throw Error('Archive page hash mismatch.');abort(signal);const root=unpackStaticPage(this.T,bytes,{maxBytes:this.maxPageBytes});if(meshCount(root)!==p.meshes||p.bounds&&!spatialBounds(this.T,root.children).every((v,i)=>Math.abs(v-p.bounds[i])<=1e-6*Math.max(1,Math.abs(v)))){disposeTree(root);throw Error('Archive mesh count or spatial bounds mismatch.');}return {root,bytes:bytes.length};}
 async load(id,index,{signal}={}){const manifest=validManifest(await this.backend.manifest(id));const out=await this.readPage(manifest,index,{signal});if((await this.backend.manifest(id))?.version!==manifest.version||signal?.aborted){disposeTree(out.root);abort(signal);throw Error('Archive version conflict.');}return {...out,manifest,index};}
 async commitPage(id,index,root,expected,{signal,current=()=>{}}={}){
  abort(signal);const old=validManifest(await this.backend.manifest(id));if(old.version!==expected||!old.pages[index])throw Error('Archive version conflict.');const objects=sceneChildren(root),textures=await capturePageTextures(this.T,objects,{signal,maxBytes:this.maxPageBytes}),packed=packStaticPage(this.T,objects,{maxBytes:this.maxPageBytes,textures}),key=uuid(),stage=uuid(),hash=await sha256(packed.bytes);abort(signal);current();
  const m={...old,version:old.version+1,pages:old.pages.slice()};m.pages[index]={key,hash,bytes:packed.bytes.length,meshes:packed.meshes,bounds:spatialBounds(this.T,root.children)};if(m.pages.reduce((n,p)=>n+p.meshes,0)>MAX_MESHES||totalBytes(m.pages)>this.maxArchiveBytes)throw Error('Scene archive exceeds storage budget.');let published=false;
  await this.backend.begin(stage);try{await this.backend.write(stage,key,packed.bytes);abort(signal);current();await this.backend.publish(stage,m,expected,[old.pages[index].key]);published=true;return clone(m);}finally{if(!published)await this.backend.discard(stage);}
 }
 async materialize(id,{signal,maxResidentBytes=24*1024*1024,onProgress=()=>{}}={}){
  const manifest=validManifest(await this.backend.manifest(id));if(!Number.isSafeInteger(maxResidentBytes)||maxResidentBytes<1||maxResidentBytes>24*1024*1024||totalBytes(manifest.pages)>maxResidentBytes)throw Error('Full scene exceeds reconstruction byte budget; keep editing individual pages.');const root=new this.T.Group(),seenIds=new Set();root.name=manifest.rootName??'';
  try{for(let i=0;i<manifest.pages.length;i++){const page=await this.readPage(manifest,i,{signal});try{page.root.traverse(o=>{const id=sceneMetadataFor(o)?.id;if(id){if(seenIds.has(id))throw Error('Duplicate stable archive scene ID.');seenIds.add(id);}});}catch(e){disposeTree(page.root);throw e;}root.add(...page.root.children.slice());onProgress({pages:i+1,total:manifest.pages.length});}abort(signal);if((await this.backend.manifest(id))?.version!==manifest.version)throw Error('Archive version conflict.');return {root,manifest};}catch(e){disposeTree(root);throw e;}
 }
 async remove(id,version){await this.backend.remove(id,version);}
}
