import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {preflight,verifyBytes} from '../app/src/main/assets/js/preflight.mjs';
import {exportAsciiFbx} from '../app/src/main/assets/js/fbx-export-core.mjs';
function fixture(){
 const modelRoot=new T.Group(),m=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
 m.name='Block'; modelRoot.add(m);
 return {modelRoot,m,animationTracks:new Map(),riggedMeshes:new Map()};
}
test('static FBX carries UVs and rejects invalid buffers',()=>{
 const {m}=fixture(),g=m.geometry;
 const mesh={positions:g.attributes.position.array,indices:g.index.array,uv:g.attributes.uv.array};
 const text=exportAsciiFbx([mesh]);
 assert.match(text,/UVIndex: \*36/);
 assert.throws(()=>exportAsciiFbx([{...mesh,uv:[1]}]));
 verifyBytes(new TextEncoder().encode(text),'fbx');
});
test('bad geometry and missing texture data stop export',()=>{
 const v=fixture();
 assert.equal(preflight(v,'glb').errors.length,0);
 v.m.geometry.index.array[0]=400;
 v.m.material.map=new T.Texture();
 v.m.scale.y=0;
 assert.ok(preflight(v,'glb').errors.length>=3);
});
test('Studio checks mesh budget separately from ordinary GLB',()=>{
 const v=fixture();
 v.m.geometry=new T.PlaneGeometry(2,2,101,100);
 assert.equal(preflight(v,'glb').errors.length,0);
 assert.match(preflight(v,'roblox').errors.join(' '),/20,000/);
});
test('animated FBX is blocked and truncated GLB rejected',()=>{
 const v=fixture();
 v.m.morphTargetInfluences=[0];
 assert.ok(preflight(v,'fbx').errors.length);
 assert.throws(()=>verifyBytes(new Uint8Array(20),'glb'));
});

test('position shapes pass binary FBX preflight without enabling static FBX',()=>{
 const v=fixture(),p=v.m.geometry.attributes.position.clone();
 p.name='Smile';p.setY(0,p.getY(0)+.2);
 v.m.geometry.morphAttributes.position=[p];
 v.m.updateMorphTargets();
 assert.equal(preflight(v,'binaryfbx').errors.length,0);
 assert.ok(preflight(v,'binaryfbx').warnings.some(s=>s.includes('position blend shapes')));
 assert.ok(preflight(v,'fbx').errors.some(s=>s.includes('Static FBX')));
});

test('open boundaries and non-manifold edges are reported separately with counts',()=>{
 const v=fixture();
 const two=new T.BufferGeometry().setFromPoints([[0,0,0],[1,0,0],[0,1,0],[5,0,0],[6,0,0],[5,1,0]].map(p=>new T.Vector3(...p)));
 two.setIndex([0,1,2, 3,4,5]); // two separate triangles: two open loops, nothing non-manifold
 v.m.geometry=two;
 const w=preflight(v,'roblox').warnings.join('\n');
 assert.match(w,/2 open boundary loops/);
 assert.doesNotMatch(w,/non-manifold/i);
 const g=new T.BufferGeometry().setFromPoints([[0,0,0],[1,0,0],[0,1,0],[0,0,1],[0,0,-1]].map(p=>new T.Vector3(...p)));
 g.setIndex([0,1,2, 0,1,3, 0,1,4]); // edge 0-1 shared by three faces
 v.m.geometry=g;
 assert.match(preflight(v,'roblox').warnings.join('\n'),/1 non-manifold edge/);
});

test('static FBX preflight explicitly reports camera/light loss and both formats report opaque metadata loss',()=>{
 const v=fixture();const root=v.modelRoot;
 const camera=new T.PerspectiveCamera();camera.name='Imported camera';root.add(camera);
 const light=new T.PointLight();light.name='Imported lamp';root.add(light);
 root.children[0].userData.scultaOpaqueSource='{"modifiers":[]}';
 const fbx=preflight(v,'fbx').warnings.join('\n');
 assert.match(fbx,/camera.*light|light.*camera/i);
 const binary=preflight(v,'binaryfbx').warnings.join('\n');
 assert.doesNotMatch(binary,/camera and light properties are not exported/i);
 assert.match(binary,/light units/i);
 assert.match(binary,/opaque.*metadata/i);
 assert.match(fbx,/opaque.*metadata/i);
 const glb=preflight(v,'glb').warnings.join('\n');
 assert.match(glb,/opaque.*not executed|opaque.*not restored/i);
});
test('Studio preflight rejects over-limit mesh dimensions and texture sizes, and accepts normalized packed weights',()=>{
 const v=fixture();
 v.m.scale.x=1000;
 v.m.material.map=new T.Texture({width:8192,height:128});
 const report=preflight(v,'roblox');
 assert.match(report.errors.join(' '),/2,048 studs/);
 assert.match(report.errors.join(' '),/4,096.*texture|texture.*4,096/i);
 v.modelRoot.remove(v.m);
 const g=new T.PlaneGeometry(),m=new T.SkinnedMesh(g,new T.MeshStandardMaterial()),bone=new T.Bone();
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(Array(g.attributes.position.count*4).fill(0),4));
 g.setAttribute('skinWeight',new T.Uint8BufferAttribute(Array.from({length:g.attributes.position.count*4},(_,i)=>i%4===0?255:0),4,true));
 m.add(bone);bone.name='Root';m.name='Packed skin';v.modelRoot.add(m);m.bind(new T.Skeleton([bone]));
 assert.doesNotMatch(preflight(v,'roblox').errors.join(' '),/weights/);
});
test('Studio boundary texture and size limits pass while malformed normalized skin is rejected',()=>{
 const v=fixture();
 v.m.scale.x=2048*.28;
 v.m.material.map=new T.Texture({width:4096,height:4096});
 assert.doesNotMatch(preflight(v,'roblox').errors.join(' '),/2,048|4,096/);
 const g=new T.PlaneGeometry(),m=new T.SkinnedMesh(g,new T.MeshStandardMaterial()),bone=new T.Bone(),n=g.attributes.position.count;
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(Array(n*4).fill(0),4));
 g.setAttribute('skinWeight',new T.Uint8BufferAttribute(Array.from({length:n*4},(_,i)=>i%4===0?128:0),4,true));
 m.add(bone);bone.name='Root';m.name='Invalid packed skin';v.modelRoot.add(m);m.bind(new T.Skeleton([bone]));
 assert.match(preflight(v,'roblox').errors.join(' '),/Invalid bone indices or weights/);
});
