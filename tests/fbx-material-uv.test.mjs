import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {binaryFbx} from '../app/src/main/assets/js/binary-fbx.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';
function fixture(){
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,2,0,0,2,2,0,0,2,0],3));
  g.setIndex([0,1,2,0,2,3]);g.computeVertexNormals();
  for(const [k,uv] of [['uv',[0,0,1,0,1,1,0,1]],['uv1',[.2,.2,.6,.2,.6,.7,.2,.7]],['uv2',[-.1,0,1.1,0,1.1,1,-.1,1]],['uv3',[.1,.15,.9,.15,.9,.85,.1,.85]]])g.setAttribute(k,new T.Float32BufferAttribute(uv,2));
  const mat=new T.MeshStandardMaterial({name:'CopperGlass',roughness:.31,metalness:.74,opacity:.55,transparent:true,normalScale:new T.Vector2(.6,.6)});mat.color.setRGB(.1,.35,.65);
  const root=new T.Group(),mesh=new T.Mesh(g,mat);mesh.name='Quad';root.add(mesh);
  return {root,mesh,g,mat};
}
function raw(f){return Buffer.from(binaryFbx(f.root,[])).toString('latin1');}
function pre(f){return preflight({modelRoot:f.root,animationTracks:new Map(),riggedMeshes:new Map()},'binaryfbx');}
test('native binary FBX retains four separately named UV sets and PBR scalar properties',()=>{
 const f=fixture(),text=raw(f);
 for(const name of ['UV1','UV2','UV3','ReflectionFactor','TransparencyFactor','BumpFactor'])assert.ok(text.includes(name),name+' missing');
 assert.equal((text.match(/LayerElementUV/g)||[]).length,8);
});
test('invalid secondary UV counts, non-finite coordinates and missing intermediate UV are rejected',()=>{
 const f=fixture();f.g.attributes.uv2.setX(1,NaN);
 assert.throws(()=>binaryFbx(f.root,[]),/UV2/i);
 assert.match(pre(f).errors.join('\n'),/UV2/i);
 f.g.attributes.uv2.setX(1,1.1);f.g.deleteAttribute('uv1');
 assert.throws(()=>binaryFbx(f.root,[]),/UV1/i);
 assert.match(pre(f).errors.join('\n'),/UV1/i);
 f.g.setAttribute('uv1',new T.Float32BufferAttribute([0,0],2));
 assert.throws(()=>binaryFbx(f.root,[]),/UV1/i);
 assert.match(pre(f).errors.join('\n'),/UV1/i);
});
test('FBX explicit preflight warnings distinguish alpha cutoff/double side and anisotropic normal strength',()=>{
 const f=fixture();f.mat.side=T.DoubleSide;f.mat.alphaTest=.2;f.mat.normalScale.y=.2;
 const report=pre(f);assert.match(report.warnings.join('\n'),/alpha cutoff/i);assert.match(report.warnings.join('\n'),/double-sided/i);assert.match(report.warnings.join('\n'),/normal.*strength/i);
});
if(process.env.FBX_MATERIAL_UV_FIXTURE){const f=fixture();writeFileSync(process.env.FBX_MATERIAL_UV_FIXTURE,binaryFbx(f.root,[]));}
