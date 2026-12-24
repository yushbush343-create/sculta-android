// Complete editable SCP5 assemblies, with embedded GLB 2.0 validation.
// Do not call the Three loader, fetch external resources, or evaluate scripts here.
import {parseProject,packProject,unpackProject,FILE_LIMIT} from './project-core.mjs';
import {base64ToBytes} from './core.mjs';
import {carryExtras} from './assembly-extras.mjs';
const MAGIC=0x46546c67,JSON_CHUNK=0x4e4f534a,BIN_CHUNK=0x004e4942;
const LIMIT=Object.freeze({nodes:20000,depth:128,items:100000,images:256,pixels:4096*4096,triangles:2000000,vertices:2000000,extrasDepth:64});
const extensions=new Set(['KHR_materials_unlit','KHR_texture_transform','KHR_materials_clearcoat','KHR_materials_transmission','KHR_materials_volume','KHR_materials_ior','KHR_materials_specular','KHR_materials_sheen','KHR_materials_emissive_strength','KHR_materials_iridescence','KHR_materials_anisotropy','KHR_materials_dispersion','KHR_lights_punctual','KHR_mesh_quantization','EXT_mesh_gpu_instancing','EXT_materials_bump']);
const components={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4},sizes={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16};
const check=(c,m)=>{if(!c)throw Error('Assembly: '+m)};
const list=(doc,key,limit=LIMIT.items)=>{const v=doc[key]??[];check(Array.isArray(v)&&v.length<=limit,key+' exceeds limit');return v};
const int=(n,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const idx=(n,a,label)=>{check(int(n,0,a.length-1),label+' has invalid index');return a[n]};
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const vec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
function asBytes(value){check(value instanceof ArrayBuffer||value instanceof Uint8Array,'expected binary bytes');return value instanceof Uint8Array?value:new Uint8Array(value)}
function checkJson(root){let total=0;const visit=(x,d)=>{check(d<=LIMIT.extrasDepth&&++total<=2000000,'JSON complexity limit exceeded');if(x===null||typeof x==='boolean'||typeof x==='string')return;if(typeof x==='number'){check(Number.isFinite(x),'nonfinite JSON number');return}if(Array.isArray(x)){for(const v of x)visit(v,d+1);return}check(plain(x),'invalid JSON object');for(const [k,v] of Object.entries(x)){check(!['__proto__','constructor','prototype'].includes(k),'unsafe JSON key');visit(v,d+1)}};visit(root,0)}
function readDoc(input){
 const bytes=asBytes(input);check(bytes.length>=20&&bytes.length<=FILE_LIMIT,'invalid GLB length');const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);check(v.getUint32(0,true)===MAGIC&&v.getUint32(4,true)===2&&v.getUint32(8,true)===bytes.length,'invalid GLB header');
 const n=v.getUint32(12,true);check(n>0&&n%4===0&&v.getUint32(16,true)===JSON_CHUNK&&20+n<=bytes.length,'invalid GLB JSON chunk');
 let document;try{document=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(20,20+n)))}catch{throw Error('Assembly: invalid GLB JSON')};checkJson(document);check(plain(document)&&document.asset?.version==='2.0','GLB 2.0 is required');
 let bin=new Uint8Array(0);const off=20+n;if(off<bytes.length){check(off+8<=bytes.length,'truncated GLB BIN chunk');const size=v.getUint32(off,true);check(size%4===0&&v.getUint32(off+4,true)===BIN_CHUNK&&off+8+size===bytes.length,'invalid GLB BIN chunk');bin=bytes.subarray(off+8)}
 return {document,bin};
}
function elementBytes(type,component){const scalar=components[component];if(!scalar||!sizes[type])return 0;if(type.startsWith('MAT')&&scalar<4){const side=Number(type.at(-1));return side*Math.ceil(side*scalar/4)*4}return scalar*sizes[type]}
function accessorsFor(doc,bin){
 const buffers=list(doc,'buffers',1),views=list(doc,'bufferViews'),accessors=list(doc,'accessors');
 if(buffers.length){const b=buffers[0];check(plain(b)&&b.uri===undefined&&int(b.byteLength,0,bin.length)&&bin.length-b.byteLength<=3,'invalid or external GLB buffer')}
 else check(!bin.length&&!views.length,'missing GLB buffer');
 for(const v of views){check(plain(v)&&v.buffer===0&&int(v.byteOffset??0)&&int(v.byteLength,1)&&v.byteLength+(v.byteOffset??0)<=buffers[0].byteLength,'invalid buffer view range');if(v.byteStride!==undefined)check(int(v.byteStride,4,252)&&v.byteStride%4===0,'invalid buffer view stride')}
 function range(viewId,offset,count,size,stride,label){const v=idx(viewId,views,label);check(int(offset)&&int(count,1,LIMIT.vertices)&&size>0&&stride>=size&&offset+(count-1)*stride+size<=v.byteLength,label+' exceeds buffer view');return v}
 for(const a of accessors){
 check(plain(a)&&int(a.count,1,LIMIT.vertices)&&components[a.componentType]&&sizes[a.type],'invalid accessor');const size=elementBytes(a.type,a.componentType),align=components[a.componentType];check(int(a.byteOffset??0)&&(a.byteOffset??0)%align===0,'unaligned accessor');
 if(a.bufferView!==undefined){const v=idx(a.bufferView,views,'accessor');check(((v.byteOffset??0)+(a.byteOffset??0))%align===0,'unaligned buffer view');range(a.bufferView,a.byteOffset??0,a.count,size,v.byteStride??size,'accessor')}
 else check(a.byteOffset===undefined||a.byteOffset===0,'invalid implicit zero accessor');
 if(a.min!==undefined||a.max!==undefined){check(vec(a.min,sizes[a.type])&&vec(a.max,sizes[a.type])&&a.min.every((x,i)=>x<=a.max[i]),'invalid accessor bounds')}
 if(a.sparse){const s=a.sparse;check(plain(s)&&int(s.count,1,a.count)&&[5121,5123,5125].includes(s.indices?.componentType),'invalid sparse accessor');const k=components[s.indices.componentType];const iv=range(s.indices.bufferView,s.indices.byteOffset??0,s.count,k,k,'sparse indices');range(s.values.bufferView,s.values.byteOffset??0,s.count,size,size,'sparse values');const d=new DataView(bin.buffer,bin.byteOffset,bin.byteLength),off=(iv.byteOffset??0)+(s.indices.byteOffset??0);let last=-1;for(let i=0;i<s.count;i++){const p=off+i*k,val=k===1?d.getUint8(p):k===2?d.getUint16(p,true):d.getUint32(p,true);check(val>last&&val<a.count,'invalid sparse index');last=val}}
 }
 const reader=new DataView(bin.buffer,bin.byteOffset,bin.byteLength),sparseCache=new WeakMap();
 function readNumber(offset,component){switch(component){case 5120:return reader.getInt8(offset);case 5121:return reader.getUint8(offset);case 5122:return reader.getInt16(offset,true);case 5123:return reader.getUint16(offset,true);case 5125:return reader.getUint32(offset,true);case 5126:return reader.getFloat32(offset,true);default:throw Error('Assembly: unsupported component')}}
 function lookupSparse(a){if(!a.sparse)return null;if(sparseCache.has(a))return sparseCache.get(a);const s=a.sparse,iv=views[s.indices.bufferView],start=(iv.byteOffset??0)+(s.indices.byteOffset??0),size=components[s.indices.componentType],indices=new Map();for(let k=0;k<s.count;k++)indices.set(readNumber(start+k*size,s.indices.componentType),k);sparseCache.set(a,indices);return indices}
 function read(a,i,j=0){const component=a.componentType,scalar=components[component],size=elementBytes(a.type,component),sparse=lookupSparse(a)?.get(i);let offset;
 const columnOffset=a.type.startsWith('MAT')&&scalar<4?Math.floor(j/Number(a.type.at(-1)))*Math.ceil(Number(a.type.at(-1))*scalar/4)*4+(j%Number(a.type.at(-1)))*scalar:j*scalar;
 if(sparse!==undefined){const bv=views[a.sparse.values.bufferView];offset=(bv.byteOffset??0)+(a.sparse.values.byteOffset??0)+sparse*size+columnOffset}
 else if(a.bufferView!==undefined){const bv=views[a.bufferView];offset=(bv.byteOffset??0)+(a.byteOffset??0)+i*(bv.byteStride??size)+columnOffset}
 else return 0;
 return readNumber(offset,component)
 }
 const inspected=new Set();let work=0;
 function inspectFinite(a){if(a.componentType!==5126||inspected.has(a))return;inspected.add(a);work+=a.count*sizes[a.type];check(work<=32000000,'accessor sample budget exceeded');for(let i=0;i<a.count;i++)for(let j=0;j<sizes[a.type];j++)check(Number.isFinite(read(a,i,j)),'nonfinite binary accessor value')}
 for(const a of accessors)inspectFinite(a);
 return {views,accessors,read};
}
function imageBounds(bytes,mime){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let width,height;
 if(mime==='image/png'){check(bytes.length>=24&&v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a&&v.getUint32(12)===0x49484452,'invalid PNG header');width=v.getUint32(16);height=v.getUint32(20)}
 else if(mime==='image/jpeg'){check(bytes.length>=4&&bytes[0]===255&&bytes[1]===216,'invalid JPEG header');for(let p=2;p+4<=bytes.length;){if(bytes[p++]!==255)break;while(bytes[p]===255)p++;const m=bytes[p++];if(m===0xda||m===0xd9)break;if(m===0x01||(m>=0xd0&&m<=0xd7))continue;const len=v.getUint16(p);check(len>=2&&p+len<=bytes.length,'invalid JPEG segment');if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(m)){check(len>=7,'invalid JPEG dimensions');height=v.getUint16(p+3);width=v.getUint16(p+5);break}p+=len}}
 else throw Error('Assembly: unsupported texture image; use embedded PNG or JPEG');
 check(int(width,1,8192)&&int(height,1,8192)&&width*height<=LIMIT.pixels,'texture exceeds decoded pixel budget');return {width,height}
}
export function inspectGlb(input){
 const {document:doc,bin}=readDoc(input),{views,accessors,read}=accessorsFor(doc,bin);
 for(const k of ['extensionsRequired','extensionsUsed'])for(const name of list(doc,k,64))check(extensions.has(name),'unsupported GLB extension '+name);
 const images=list(doc,'images',LIMIT.images);let imagePixels=0;
 for(const image of images){check(plain(image)&&image.uri===undefined&&image.bufferView!==undefined,'textures must be embedded with no external URI');const bv=idx(image.bufferView,views,'image');const from=bv.byteOffset??0,{width,height}=imageBounds(bin.subarray(from,from+bv.byteLength),image.mimeType);imagePixels+=width*height;check(imagePixels<=64*1024*1024,'total decoded texture budget exceeded')}
 const samplers=list(doc,'samplers'),textures=list(doc,'textures'),materials=list(doc,'materials');
 for(const t of textures){idx(t.source,images,'texture source');if(t.sampler!==undefined)idx(t.sampler,samplers,'sampler')}
 const texInfo=(v,label)=>{if(v!==undefined){check(plain(v),'invalid '+label);idx(v.index,textures,label);check(v.texCoord===undefined||int(v.texCoord,0,7),'invalid texture UV set')}};
 const inspectMat=(o,d=0)=>{check(d<=16,'material nesting exceeds limit');if(!plain(o))return;for(const [k,v] of Object.entries(o)){if(k==='extras')continue;if(/Texture$/.test(k))texInfo(v,k);else if(plain(v))inspectMat(v,d+1)}};
 for(const m of materials)inspectMat(m);
 const meshes=list(doc,'meshes'),nodes=list(doc,'nodes',LIMIT.nodes),skins=list(doc,'skins',512),animations=list(doc,'animations',512),sceneList=list(doc,'scenes',64);
 let primitives=0,triangles=0,vertices=0,morphs=0;
 for(const mesh of meshes){check(plain(mesh)&&Array.isArray(mesh.primitives)&&mesh.primitives.length>0&&mesh.primitives.length<=256,'invalid mesh primitives');
 for(const p of mesh.primitives){check(plain(p)&&plain(p.attributes),'invalid primitive attributes');const pos=idx(p.attributes.POSITION,accessors,'position');check(pos.type==='VEC3','invalid position accessor');const count=pos.count;vertices+=count;
 for(const [name,id] of Object.entries(p.attributes)){const a=idx(id,accessors,'attribute '+name);check(a.count===count,'inconsistent attribute count')}
 let indices=count;if(p.indices!==undefined){const a=idx(p.indices,accessors,'indices');check(a.type==='SCALAR'&&[5121,5123,5125].includes(a.componentType),'invalid indices accessor');indices=a.count;for(let i=0;i<a.count;i++)check(read(a,i)<count,'geometry index exceeds vertex count')}
 if(p.material!==undefined)idx(p.material,materials,'material');const mode=p.mode??4;check(int(mode,0,6),'invalid primitive mode');if(mode===4){check(indices%3===0,'incomplete triangles');triangles+=indices/3}else if(mode===5||mode===6)triangles+=Math.max(0,indices-2);
 check(p.targets===undefined||Array.isArray(p.targets)&&p.targets.length<=256,'invalid morph targets');for(const target of p.targets??[]){check(plain(target),'invalid morph target');for(const [name,id] of Object.entries(target)){const a=idx(id,accessors,'morph '+name);check(a.count===count,'morph vertex count mismatch')}morphs++}
 primitives++;check(vertices<=LIMIT.vertices&&triangles<=LIMIT.triangles&&primitives<=LIMIT.items,'geometry budget exceeded')
 }}
 const parents=Array(nodes.length).fill(null),ids=new Set(),hierarchy=[];
 nodes.forEach((n,i)=>{check(plain(n),'invalid node');if(n.mesh!==undefined)idx(n.mesh,meshes,'mesh');if(n.skin!==undefined)idx(n.skin,skins,'skin');if(n.camera!==undefined)idx(n.camera,list(doc,'cameras'),'camera');
 for(const [name,size] of [['matrix',16],['translation',3],['rotation',4],['scale',3]])if(n[name]!==undefined)check(vec(n[name],size),'invalid '+name);
 check(n.matrix===undefined||!['translation','rotation','scale'].some(k=>n[k]!==undefined),'mixed node matrix and TRS');
 if(n.children!==undefined){check(Array.isArray(n.children),'invalid children');for(const child of n.children){idx(child,nodes,'child');check(child!==i&&parents[child]===null,'duplicate parent or cycle');parents[child]=i}}
 const id=n.extras?.scultaAnimationId;if(id!==undefined){check(typeof id==='string'&&id.length<=128&&id.length>0&&!ids.has(id),'duplicate or invalid stable animation ID');ids.add(id)}
 });
 const depthMemo=new Map(),active=new Set();function depth(i){if(depthMemo.has(i))return depthMemo.get(i);check(!active.has(i)&&active.size<LIMIT.depth,'cyclic or excessively nested hierarchy');active.add(i);const d=parents[i]===null?1:depth(parents[i])+1;active.delete(i);check(d<=LIMIT.depth,'hierarchy depth exceeded');depthMemo.set(i,d);return d}
 let maxDepth=0;nodes.forEach((n,i)=>{maxDepth=Math.max(maxDepth,depth(i));hierarchy.push({index:i,parent:parents[i],name:String(n.name??'').slice(0,120),...(n.mesh!==undefined?{mesh:n.mesh}:{}),...(n.skin!==undefined?{skin:n.skin}:{}),...(n.extras?.scultaAnimationId?{id:n.extras.scultaAnimationId}:{})})});
 check(sceneList.length>0,'missing scene');if(doc.scene!==undefined)idx(doc.scene,sceneList,'active scene');for(const s of sceneList){check(plain(s)&&Array.isArray(s.nodes??[])&&new Set(s.nodes??[]).size===(s.nodes??[]).length,'invalid scene roots');for(const i of s.nodes??[]){idx(i,nodes,'scene root');check(parents[i]===null,'scene root has a parent')}}
 let joints=0;for(const skin of skins){check(Array.isArray(skin.joints)&&skin.joints.length>0&&skin.joints.length<=1024&&new Set(skin.joints).size===skin.joints.length,'invalid skeleton joints');for(const j of skin.joints)idx(j,nodes,'joint');if(skin.skeleton!==undefined)idx(skin.skeleton,nodes,'skeleton');if(skin.inverseBindMatrices!==undefined){const a=idx(skin.inverseBindMatrices,accessors,'inverse binds');check(a.type==='MAT4'&&a.componentType===5126&&a.count>=skin.joints.length,'invalid inverse bind accessor')}joints+=skin.joints.length}
 let channels=0;for(const a of animations){check(Array.isArray(a.samplers)&&Array.isArray(a.channels)&&a.channels.length<=10000,'invalid animation');for(const s of a.samplers){const t=idx(s.input,accessors,'animation times');check(t.type==='SCALAR'&&t.componentType===5126,'invalid time accessor');let last=-1;for(let i=0;i<t.count;i++){const time=read(t,i);check(time>=0&&time>last,'invalid animation time ordering');last=time}idx(s.output,accessors,'animation output');check(['LINEAR','STEP','CUBICSPLINE'].includes(s.interpolation??'LINEAR'),'invalid interpolation')}
 for(const c of a.channels){const sampler=idx(c.sampler,a.samplers,'animation sampler'),node=idx(c.target?.node,nodes,'animation target');check(['translation','rotation','scale','weights'].includes(c.target.path),'unsupported animation target');const input=accessors[sampler.input],out=accessors[sampler.output],factor=sampler.interpolation==='CUBICSPLINE'?3:1;const path=c.target.path;if(path==='weights'){check(node.mesh!==undefined,'weight target needs mesh');const count=meshes[node.mesh].primitives[0].targets?.length??0;check(count>0&&out.type==='SCALAR'&&out.count===input.count*factor*count,'animation morph output count mismatch')}else check(out.type===(path==='rotation'?'VEC4':'VEC3')&&out.count===input.count*factor,'animation output count/type mismatch');channels++}check(channels<=100000,'animation channel budget exceeded')}
 check(primitives>0,'assembly contains no geometry');
 return {document:doc,bin,summary:{nodes:nodes.length,depth:maxDepth,hierarchy,meshes:meshes.length,primitives,triangles,vertices,materials:materials.length,textures:textures.length,images:images.length,skins:skins.length,joints,morphTargets:morphs,clips:animations.length,channels}};
}
function withProject(project,summary){
 const ids=new Set(summary.hierarchy.filter(n=>n.id!==undefined).map(n=>n.id));for(const t of project.animationTracks??[])check(ids.has(t.objectId),'missing saved animation target '+t.objectId);for(const r of project.rigs??[])check(ids.has(r.meshObjectId),'missing saved rig target '+r.meshObjectId);
 return {...summary,projectName:project.name,rigs:(project.rigs??[]).length,editableTracks:(project.animationTracks??[]).length,rigTracks:(project.rigs??[]).reduce((a,r)=>a+r.tracks.length,0),animationTime:project.animationTime};
}
export function captureAssembly(project,sceneBytes){
 const p=parseProject(project);const scene=asBytes(sceneBytes??(p.sceneSnapshot&&base64ToBytes(p.sceneSnapshot.data))).slice();const glb=inspectGlb(scene),summary=withProject(p,glb.summary);return {bytes:packProject({...p,sceneSnapshot:null},scene),summary};
}
export function inspectAssembly(input){
 const bytes=asBytes(input);const unpacked=unpackProject(bytes),project=unpacked.project;const scene=unpacked.bytes??(project.sceneSnapshot&&base64ToBytes(project.sceneSnapshot.data));check(scene instanceof Uint8Array,'complete scene snapshot missing');const glb=inspectGlb(scene);return {project,scene,document:glb.document,summary:withProject(project,glb.summary)};
}
function encodeGlb(doc,bin){
 const json=new TextEncoder().encode(JSON.stringify(doc)),n=(json.length+3)&~3,b=(bin.length+3)&~3,size=20+n+(b?8+b:0);check(size<=FILE_LIMIT,'GLB too large');const out=new Uint8Array(size),v=new DataView(out.buffer);v.setUint32(0,MAGIC,true);v.setUint32(4,2,true);v.setUint32(8,size,true);v.setUint32(12,n,true);v.setUint32(16,JSON_CHUNK,true);out.fill(32,20,20+n);out.set(json,20);if(b){v.setUint32(20+n,b,true);v.setUint32(24+n,BIN_CHUNK,true);out.set(bin,28+n)}return out
}
// Whole-scene make-unique identity remap. Native body role IDs remain intact,
// because existing original-character tools use them as semantic markers.
// This is not a live in-scene multi-assembly insertion API. Bone IDs are rig-local.
export function namespaceAssembly(input,instanceId){
 check(typeof instanceId==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(instanceId),'invalid instance identity');const {project,scene}=inspectAssembly(input);const {document,bin}=readDoc(scene),map=new Map();
 for(const node of document.nodes??[]){const old=node.extras?.scultaAnimationId;if(old){const id=old==='original-character-body'?old:instanceId+':'+old;check(id.length<=128,'instance identity too long');map.set(old,id);node.extras.scultaAnimationId=id}}
 // Gap 16 scene IDs must be unique too, or a second copy of the same asset is refused.
 const sceneIds=new Map();
 for(const node of document.nodes??[]){const meta=node.extras?.scultaSceneManagement;if(meta){const id=instanceId+':'+meta.id;check(id.length<=128,'instance identity too long');sceneIds.set(meta.id,id);meta.id=id}}
 for(const node of document.nodes??[]){const meta=node.extras?.scultaSceneManagement;if(meta?.links)meta.links=meta.links.map(link=>sceneIds.get(link)??link)}
 for(const node of document.nodes??[]){const link=node.extras?.scultaRetopoRigSource;if(link&&map.has(link))node.extras.scultaRetopoRigSource=map.get(link)}
 project.id=instanceId;
 for(const t of project.animationTracks??[])t.objectId=map.get(t.objectId);
 for(const r of project.rigs??[])r.meshObjectId=map.get(r.meshObjectId);
 return captureAssembly(project,encodeGlb(document,bin));
}

// Merge two self-contained validated project snapshots. No live object mutation;
// caller commits this complete candidate using viewport.setModel only after it
// has been validated. Incoming binary payload is appended on a 4-byte boundary,
// and every supported glTF reference is remapped to the appended table.
export function mergeAssemblyBytes(baseBytes,incomingBytes,{instanceId,offset=[0,0,0]}={}){
 check(vec(offset,3)&&offset.every(x=>Math.abs(x)<=10000),'invalid assembly placement offset');
 const base=inspectAssembly(baseBytes),copy=namespaceAssembly(incomingBytes,instanceId),incoming=inspectAssembly(copy.bytes);
 check(!incoming.project.stripDraft,'incoming animation sequence draft must be baked before insertion');
 const fx=incoming.project.workspace?.effects;
 check(!fx||(!fx.target&&fx.collider==='off'&&fx.preset==='off'&&fx.smoke==='off'&&!(fx.tracks?.length)),'incoming scene-wide effects must be opened separately');
 check(!incoming.project.sculptBrush,'incoming carried brush must be imported separately');
 const a=readDoc(base.scene),b=readDoc(incoming.scene),doc=a.document,other=b.document;
 check((doc.scenes?.length??0)===1&&(other.scenes?.length??0)===1,'insertion supports single-scene assemblies');
 check(!(other.scenes[0]?.extras&&Object.keys(other.scenes[0].extras).length),'incoming scene-level extras cannot be merged safely');
 const acceptedTop=new Set(['asset','scene','scenes','nodes','meshes','materials','textures','samplers','images','bufferViews','buffers','accessors','skins','animations','cameras','extensionsUsed','extensionsRequired','extensions']);
 check(Object.keys(other).every(k=>acceptedTop.has(k)),'unsupported incoming scene metadata; open as a standalone assembly');
 const allowedExtensionRoots=['KHR_lights_punctual'];
 check(Object.keys(other.extensions??{}).every(k=>allowedExtensionRoots.includes(k)),'unsupported incoming global extension');
 const baseIds=new Set(base.summary.hierarchy.filter(n=>n.id).map(n=>n.id));for(const n of incoming.summary.hierarchy)if(n.id)check(!baseIds.has(n.id),'duplicate semantic role or stable ID '+n.id);
 const tables=['bufferViews','accessors','images','samplers','textures','materials','meshes','nodes','skins','cameras','animations'];
 const starts=Object.fromEntries(tables.map(k=>[k,(doc[k]??[]).length]));
 const shift=(id,k)=>{check(int(id,0,(other[k]??[]).length-1),'invalid incoming '+k+' index');return id+starts[k]};
 const plus=(obj,key,table)=>{if(obj?.[key]!==undefined)obj[key]=shift(obj[key],table)};
 const prefix=instanceId+':';
 // Preserve rig-local bone IDs and constraints but remap per-scene target links
 // used by live boolean/shrinkwrap modifiers and retopology source references.
 const targetMap=new Map();for(const n of other.nodes??[]){const id=n.extras?.scultaTargetId;if(id!==undefined){check(typeof id==='string'&&id.length<=128&&!targetMap.has(id),'duplicate modifier target ID');targetMap.set(id,prefix+id);n.extras.scultaTargetId=targetMap.get(id)}}
 const existingTargetIds=new Set((doc.nodes??[]).map(n=>n.extras?.scultaTargetId).filter(Boolean));
 for(const id of targetMap.values())check(!existingTargetIds.has(id),'duplicate modifier target identity');
 for(const n of other.nodes??[])for(const m of n.extras?.scultaModifiers?.stack??[]){if(!m.target?.link)continue;const id=targetMap.get(m.target.link);if(m.live)check(id!==undefined,'missing live modifier target in incoming assembly');if(id)m.target.link=id}
 // Match all project rig definitions against original incoming skin IDs/names
 // before name prefixes. Older GLBs may omit scultaBoneId on joints.
 for(const r of incoming.project.rigs??[]){
 const owner=other.nodes.find(n=>n.extras?.scultaAnimationId===r.meshObjectId),skin=other.skins?.[owner?.skin];check(skin,'incoming rig mesh has no skin');const used=new Set();
 for(const bone of r.bones){let matches=skin.joints.filter(i=>other.nodes[i].extras?.scultaBoneId===bone.id);
 if(!matches.length)matches=skin.joints.filter(i=>other.nodes[i].name===bone.name);
 check(matches.length===1&&!used.has(matches[0]),'ambiguous or missing incoming rig bone');used.add(matches[0]);const node=other.nodes[matches[0]];node.extras={...node.extras,scultaBoneId:bone.id}}
 }
 for(const [i,n] of (other.nodes??[]).entries()){if(typeof n.name==='string')n.name=prefix+n.name;else n.name=prefix+'Node'+(i+1)}
 const binA=a.bin.length,binB=b.bin.length;check(binA%4===0&&binB%4===0&&binA+binB<=FILE_LIMIT,'combined binary budget exceeded');
 const bytes=new Uint8Array(binA+binB);bytes.set(a.bin);bytes.set(b.bin,binA);
 for(const v of other.bufferViews??[]){v.buffer=0;v.byteOffset=(v.byteOffset??0)+binA}
 // GLB buffer padding remains allocated, so declared merged length includes
 // old trailing padding; all offsets remain deterministic.
 doc.buffers=bytes.length?[{byteLength:bytes.length}]:[];
 for(const a of other.accessors??[]){plus(a,'bufferView','bufferViews');if(a.sparse){plus(a.sparse.indices,'bufferView','bufferViews');plus(a.sparse.values,'bufferView','bufferViews')}}
 for(const i of other.images??[])plus(i,'bufferView','bufferViews');
 for(const t of other.textures??[]){plus(t,'sampler','samplers');plus(t,'source','images');check(!t.extensions,'unsupported texture extension during insertion')}
 function material(o,depth=0){if(!plain(o))return;check(depth<=16,'material nesting too deep');for(const [k,v] of Object.entries(o)){if(k==='extras')continue;if(/Texture$/.test(k)&&v!==undefined)plus(v,'index','textures');else if(plain(v))material(v,depth+1)}}
 for(const m of other.materials??[])material(m);
 for(const m of other.meshes??[])for(const p of m.primitives){check(!p.extensions,'unsupported primitive extension during insertion');plus(p,'indices','accessors');plus(p,'material','materials');for(const k of Object.keys(p.attributes))p.attributes[k]=shift(p.attributes[k],'accessors');for(const t of p.targets??[])for(const k of Object.keys(t))t[k]=shift(t[k],'accessors')}
 const lights=other.extensions?.KHR_lights_punctual?.lights??[],lightStart=doc.extensions?.KHR_lights_punctual?.lights?.length??0;
 if(lights.length){doc.extensions??={};doc.extensions.KHR_lights_punctual??={lights:[]};doc.extensions.KHR_lights_punctual.lights.push(...lights)}
 for(const n of other.nodes??[]){if(n.children)n.children=n.children.map(x=>shift(x,'nodes'));plus(n,'mesh','meshes');plus(n,'skin','skins');plus(n,'camera','cameras');
 for(const [k,e] of Object.entries(n.extensions??{})){if(k==='KHR_lights_punctual'){check(int(e.light,0,lights.length-1),'invalid light target');e.light+=lightStart}else if(k==='EXT_mesh_gpu_instancing'){for(const name of Object.keys(e.attributes??{}))e.attributes[name]=shift(e.attributes[name],'accessors')}else throw Error('Assembly: unsupported node extension during insertion')}
 }
 for(const s of other.skins??[]){s.joints=s.joints.map(x=>shift(x,'nodes'));plus(s,'skeleton','nodes');plus(s,'inverseBindMatrices','accessors')}
 for(const a of other.animations??[]){a.name=prefix+(a.name??'Clip');for(const s of a.samplers){plus(s,'input','accessors');plus(s,'output','accessors')}for(const c of a.channels)plus(c.target,'node','nodes')}
 const rootChildren=(other.scenes[0].nodes??[]).map(x=>shift(x,'nodes'));
 check(rootChildren.length>0,'incoming assembly has no roots');
 const draftCount=base.project.stripDraft?.items?.length??0;check(draftCount<=(doc.animations??[]).length,'base strip draft missing');
 // Keep the base strip draft source clips at the tail, as prepareModel expects.
 const baseClips=doc.animations??[],tail=baseClips.splice(baseClips.length-draftCount,draftCount);doc.animations=baseClips;
 const clipStart=baseClips.length; // baseClips is doc.animations, so measure before the push
 for(const table of tables){doc[table]??=[];doc[table].push(...(other[table]??[]))}
 if(tail.length)doc.animations.push(...tail);
 const groupIndex=doc.nodes.length;doc.nodes.push({name:instanceId,children:rootChildren,translation:[...offset]});doc.scenes[0].nodes??=[];doc.scenes[0].nodes.push(groupIndex);
 for(const k of ['extensionsRequired','extensionsUsed']){const names=[...new Set([...(doc[k]??[]),...(other[k]??[])])];if(names.length)doc[k]=names;else delete doc[k]}
 // Saved data names bones by rig-local ID and everything else by node name, which was just prefixed.
 const clean=name=>String(name).replace(/\s/g,'_').replace(/[\[\].:\/]/g,''),names=new Map(),bones=new Set();
 for(const r of incoming.project.rigs??[])for(const bone of r.bones)bones.add(bone.id);
 for(const n of other.nodes??[]){const raw=n.name.slice(prefix.length);for(const old of [raw,clean(raw)])names.set(old,clean(n.name))}
 const objectIds=new Map(incoming.summary.hierarchy.filter(n=>n.id?.startsWith(prefix)).map(n=>[n.id.slice(prefix.length),n.id]));
 const carried=carryExtras(base.project,incoming.project,{prefix,clipStart,clipNames:(other.animations??[]).map(a=>a.name),label:n=>bones.has(n)?n:clean(prefix+n),names,objectIds});
 const merged={...carried.project,sceneSnapshot:null,animationTracks:[...(base.project.animationTracks??[]),...(incoming.project.animationTracks??[])],rigs:[...(base.project.rigs??[]),...(incoming.project.rigs??[])]};
 return {...captureAssembly(merged,encodeGlb(doc,bytes)),skipped:carried.skipped};
}
