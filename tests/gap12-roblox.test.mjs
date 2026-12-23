import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {GLTFExporter} from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import {GLTFLoader} from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {binaryFbx} from '../app/src/main/assets/js/binary-fbx.mjs';
import {createProject} from '../app/src/main/assets/js/project-core.mjs';
import {captureAssembly,inspectAssembly,inspectGlb} from '../app/src/main/assets/js/asset-assembly.mjs';
import {createMemoryAssetLibrary} from '../app/src/main/assets/js/asset-library-store.mjs';
import {createRevision,hashBytes} from '../app/src/main/assets/js/asset-library-contract.mjs';
import {exportAssetPackage,importAssetPackage} from '../app/src/main/assets/js/asset-library-package.mjs';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
if(!globalThis.FileReader)globalThis.FileReader=class{readAsArrayBuffer(b){b.arrayBuffer().then(x=>{this.result=x;this.onloadend?.({target:this})},e=>this.onerror?.(e))}};
function validateScene(root){
 let count=0,triangles=0,materials=0,skins=0;
 root.updateMatrixWorld(true);
 root.traverse(o=>{if(!o.isMesh)return;count++;const g=o.geometry,p=g.attributes.position,i=g.index,n=(i?.count??p.count)/3;assert(n<=20000);assert(p.array.every(Number.isFinite));triangles+=n;materials+=Array.isArray(o.material)?o.material.length:1;const size=new T.Box3().setFromObject(o).getSize(new T.Vector3());assert(Math.max(size.x,size.y,size.z)<=2048);if(o.isSkinnedMesh){skins++;assert(o.skeleton.bones.length);assert.equal(g.attributes.skinWeight.itemSize,4);for(let i=0;i<p.count;i++)assert(Math.abs(g.attributes.skinWeight.getX(i)+g.attributes.skinWeight.getY(i)+g.attributes.skinWeight.getZ(i)+g.attributes.skinWeight.getW(i)-1)<1e-4);}});
 return{count,triangles,materials,skins};
}
async function packageExport(root,clips,name,rigs=[]){
 const raw=new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true,animations:clips,onlyVisible:false})),assembly=captureAssembly(createProject({name,script:'// Original fixture',rigs}),raw),hash=await hashBytes(assembly.bytes);
 const src=createMemoryAssetLibrary(),dst=createMemoryAssetLibrary(),m=await createRevision({assetId:name,name,kind:'assembly',blobs:[{hash,size:assembly.bytes.length,mime:'application/octet-stream',role:'assembly'}]});
 await src.saveRevision(m,new Map([[hash,assembly.bytes]]),{expectedHead:null});await importAssetPackage(dst,await exportAssetPackage(src,m.assetId,m.revisionId));
 const reopened=inspectAssembly(await dst.getBlob(hash));assert.deepEqual(reopened.scene,raw);const model=await new GLTFLoader().parseAsync(reopened.scene.buffer.slice(reopened.scene.byteOffset,reopened.scene.byteOffset+reopened.scene.byteLength),'');
 const report=validateScene(model.scene),glb=new Uint8Array(await new GLTFExporter().parseAsync(model.scene,{binary:true,animations:model.animations,onlyVisible:false})),again=inspectGlb(glb);assert.equal(again.summary.triangles,reopened.summary.triangles);
 const fbx=binaryFbx(model.scene,model.animations,{...(model.animations.length?{selected:model.animations[0].name}:{})});assert.match(new TextDecoder().decode(fbx.slice(0,20)),/Kaydara FBX Binary/);
 if(process.env.GAP12_INTEROP_DIR){await writeFile(join(process.env.GAP12_INTEROP_DIR,name+'.glb'),glb);await writeFile(join(process.env.GAP12_INTEROP_DIR,name+'.fbx'),fbx);}
 return{model,report,again,fbx};
}
test('library recovered multi-material nested prop exports actual GLB and binary FBX',async()=>{
 const root=new T.Group();root.name='Workshop';const sub=new T.Group();sub.name='Cabinet';sub.position.set(2,3,4);root.add(sub);const g=new T.BoxGeometry(2,2,1);g.clearGroups();g.addGroup(0,18,0);g.addGroup(18,18,1);
 const prop=new T.Mesh(g,[new T.MeshStandardMaterial({name:'Wood',color:0x8f6032}),new T.MeshStandardMaterial({name:'Metal',metalness:.8,color:0x9da0aa})]);prop.name='CabinetBody';sub.add(prop);
 const v=await packageExport(root,[],'NestedCabinet');assert.equal(v.again.summary.materials,2);assert(v.again.summary.depth>=3);assert.equal(v.report.triangles,12);assert.ok(v.model.scene.getObjectByName('Cabinet'));assert.match(new TextDecoder().decode(v.fbx),/Cabinet/);
});
test('library recovered rigged animation exports actual GLB and one take binary FBX',async()=>{
 const root=new T.Group(),g=new T.BoxGeometry(1,2,1),sk=new T.SkinnedMesh(g,new T.MeshStandardMaterial({name:'Skin'}));sk.name='Character';sk.userData.scultaAnimationId='person';root.add(sk);
 const bone=new T.Bone();bone.name='RootBone';const child=new T.Bone();child.name='Limb';child.position.y=.5;bone.add(child);sk.add(bone);
 const count=g.attributes.position.count,ix=new Uint16Array(count*4),weights=new Float32Array(count*4);for(let i=0;i<count;i++){ix[i*4]=g.attributes.position.getY(i)>0?1:0;weights[i*4]=1;}g.setAttribute('skinIndex',new T.Uint16BufferAttribute(ix,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
 root.updateMatrixWorld(true);sk.bind(new T.Skeleton([bone,child]));const clip=new T.AnimationClip('Walk',1,[new T.QuaternionKeyframeTrack(child.uuid+'.quaternion',[0,1],[0,0,0,1,0,0,.3826834,.9238795])]);
 const v=await packageExport(root,[clip],'RiggedWalker');assert.equal(v.report.skins,1);assert.equal(v.again.summary.clips,1);assert.equal(v.again.summary.joints,2);assert.match(new TextDecoder().decode(v.fbx),/Walk\x00\x01AnimStack/);assert.match(new TextDecoder().decode(v.fbx),/Skin\x00\x01Deformer/);
});
