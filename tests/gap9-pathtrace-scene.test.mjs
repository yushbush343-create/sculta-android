import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {snapshotTraceScene} from '../app/src/main/assets/js/pathtrace-scene.mjs';
import {PathTraceSession} from '../app/src/main/assets/js/pathtrace-core.mjs';
test('actual Three scene transformed meshes, grouped material and instance colors',()=>{
 const scene=new T.Scene(),root=new T.Group();scene.add(root);root.position.set(2,0,-1);
 const m=[new T.MeshStandardMaterial({color:0xff0000}),new T.MeshStandardMaterial({color:0x00ff00})],g=new T.BoxGeometry(1,1,1);while(m.length<6)m.push(m[m.length%2]);
 const mesh=new T.Mesh(g,m);mesh.scale.x=-1;root.add(mesh);const inst=new T.InstancedMesh(new T.PlaneGeometry(),m[0],2);inst.setMatrixAt(0,new T.Matrix4().makeTranslation(0,2,0));inst.setMatrixAt(1,new T.Matrix4().makeTranslation(0,-2,0));inst.setColorAt(0,new T.Color(0xabcdef));inst.setColorAt(1,new T.Color(0xfefefe));root.add(inst);
 const hidden=new T.Mesh(new T.BoxGeometry(),m[0]);hidden.visible=false;root.add(hidden);
 const cam=new T.PerspectiveCamera(40,1,0.1,100);cam.position.set(2,1,5);cam.lookAt(2,0,-1);
 const light=new T.DirectionalLight(0xffffff,2);light.position.set(0,3,3);scene.add(light,light.target);
 const packet=snapshotTraceScene(scene,cam,{root});assert.equal(packet.triangles.length,16);assert.equal(packet.materials.length,2);assert.equal(new Set(packet.triangles.map(t=>t.objectId)).size,3);assert.equal(packet.triangles[0].normals.length,9);assert.ok(packet.triangles[12].colors);assert.ok(packet.triangles[0].positions[0]>1);assert.equal(packet.lights.length,1);
 const result=new PathTraceSession(packet,{width:16,height:16,seed:123}).renderPass({samples:2}).result();assert.ok(result.objectIds.some(v=>v>0));assert.ok(result.beauty.some((v,i)=>i%4!==3&&v>0));
});
test('DataTexture copied and immutable, morph geometry evaluated in world pose',()=>{
 const scene=new T.Scene(),geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));geometry.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,1],2));geometry.morphAttributes.position=[new T.Float32BufferAttribute([0,0,2,1,0,2,0,1,2],3)];geometry.computeVertexNormals();
 const texture=new T.DataTexture(new Uint8Array([255,100,0,255]),1,1);texture.colorSpace=T.SRGBColorSpace;
 const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({map:texture}));mesh.morphTargetInfluences[0]=.5;scene.add(mesh);
 const cam=new T.PerspectiveCamera();cam.position.set(0,0,4);
 const packet=snapshotTraceScene(scene,cam);assert.deepEqual(packet.triangles[0].positions,[0,0,1,1,0,1,0,1,1]);assert.equal(packet.materials[0].map.data[0],255);texture.image.data[0]=0;assert.equal(packet.materials[0].map.data[0],255);assert.equal(packet.warnings.length,1);
});
test('validated pathtrace overrides preserve raster and roundtrip GLB material extras',async()=>{
 const {validatePathtraceMaterial,setPathtraceMaterialOverride}=await import('../app/src/main/assets/js/pathtrace-scene.mjs');
 const scene=new T.Scene(),m=new T.MeshStandardMaterial({color:0xabcdef,opacity:.28,transparent:true,roughness:.08}),mesh=new T.Mesh(new T.BoxGeometry(),m);scene.add(mesh);
 const cam=new T.PerspectiveCamera();cam.position.z=3;
 const settings={transmission:1,ior:1.48,roughness:.12,subsurface:.3,subsurfaceRadius:.06,subsurfaceColor:[1,.4,.2],absorption:[.1,.2,.3]};
 setPathtraceMaterialOverride(m,settings);assert.equal(m.opacity,.28);assert.equal(m.roughness,.08);assert.deepEqual(m.userData.pathtraceMaterial,settings);assert.throws(()=>validatePathtraceMaterial({ior:NaN}),/ior/i);assert.throws(()=>setPathtraceMaterialOverride(m,{unknown:1}),/unknown/i);assert.deepEqual(m.userData.pathtraceMaterial,settings);
 const p=snapshotTraceScene(scene,cam);assert.equal(p.materials[0].opacity,1);assert.equal(p.materials[0].transmission,1);assert.equal(p.materials[0].ior,1.48);assert.equal(p.materials[0].roughness,.12);assert.deepEqual(p.materials[0].absorption,[.1,.2,.3]);
 const {GLTFExporter}=await import('../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js');const {GLTFLoader}=await import('../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js');
 const old=globalThis.FileReader;globalThis.FileReader=class{readAsArrayBuffer(b){b.arrayBuffer().then(x=>{this.result=x;this.onloadend?.()})}readAsDataURL(b){b.arrayBuffer().then(x=>{this.result='data:'+b.type+';base64,'+Buffer.from(x).toString('base64');this.onloadend?.()})}};
 try{const bytes=await new GLTFExporter().parseAsync(scene,{binary:true});const imported=await new GLTFLoader().parseAsync(bytes,'');const next=imported.scene.children[0].material;assert.deepEqual(next.userData.pathtraceMaterial,settings);assert.ok(Math.abs(next.opacity-.28)<1e-7);assert.equal(snapshotTraceScene(imported.scene,cam).materials[0].transmission,1)}finally{globalThis.FileReader=old}
 setPathtraceMaterialOverride(m,null);assert.equal(m.userData.pathtraceMaterial,undefined);assert.equal(snapshotTraceScene(scene,cam).materials[0].opacity,.28);
});
test('linear HDR equirect texture snapshot retains half-float radiance and map orientation',()=>{
 const scene=new T.Scene();const env=new T.DataTexture(new Uint16Array([T.DataUtils.toHalfFloat(8),T.DataUtils.toHalfFloat(.25),T.DataUtils.toHalfFloat(.5),T.DataUtils.toHalfFloat(1)]),1,1,T.RGBAFormat,T.HalfFloatType);env.mapping=T.EquirectangularReflectionMapping;scene.environment=env;
 const camera=new T.PerspectiveCamera();camera.position.z=3;
 const packet=snapshotTraceScene(scene,camera);assert.equal(packet.environmentMap.data[0],8);assert.equal(packet.environmentMap.data[1],.25);
 const result=new PathTraceSession(packet,{width:1,height:1,maxDepth:2}).renderPass().result();assert.equal(result.beauty[0],8);assert.equal(result.beauty[1],.25);
});
