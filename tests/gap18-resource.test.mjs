import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {TextureLifetime} from '../app/src/main/assets/js/gap18-resources.mjs';
test('texture lifetime keeps shared scene and history references then disposes each retired texture once',()=>{
 const root=new T.Group(),g=new T.BoxGeometry(),texture=new T.Texture(),m=new T.MeshStandardMaterial({map:texture}),a=new T.Mesh(g,m),b=new T.Mesh(g,m);
 root.add(a,b);const lifetime=new TextureLifetime();let disposed=0;texture.addEventListener('dispose',()=>disposed++);
 lifetime.observe(root);
 a.material=new T.MeshStandardMaterial();lifetime.collect(root,[]);assert.equal(disposed,0);
 b.material=new T.MeshStandardMaterial();lifetime.collect(root,[{kind:'surface',items:[{mesh:b,material:m}]}]);assert.equal(disposed,0);
 lifetime.collect(root,[]);assert.equal(disposed,1);
 lifetime.collect(root,[]);assert.equal(disposed,1);
});
test('detached redo meshes and explicitly retained material clones keep textures alive',()=>{
 const root=new T.Group(),texture=new T.Texture(),m=new T.MeshStandardMaterial({map:texture}),mesh=new T.Mesh(new T.BoxGeometry(),m);
 root.add(mesh);const lifetime=new TextureLifetime();let disposed=0;texture.addEventListener('dispose',()=>disposed++);
 lifetime.observe(root);mesh.removeFromParent();lifetime.collect(root,[{kind:'insert',mesh}]);assert.equal(disposed,0);
 lifetime.collect(root,[],[m]);assert.equal(disposed,0);
 lifetime.collect(root,[]);assert.equal(disposed,1);
});
test('explicit scene disposal removes texture from lifetime ownership before final collect',()=>{
 const root=new T.Group(),texture=new T.Texture(),mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({map:texture}));
 root.add(mesh);const lifetime=new TextureLifetime();let disposed=0;texture.addEventListener('dispose',()=>disposed++);
 lifetime.observe(root);lifetime.release(texture);lifetime.dispose();
 assert.equal(disposed,1);
});
