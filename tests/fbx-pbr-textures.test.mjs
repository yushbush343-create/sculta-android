import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {binaryFbx} from '../app/src/main/assets/js/binary-fbx.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';

// Real texture object pixels with no browser-only encoder required for the
// scalar channel extraction, then actual FBX export verified in Chromium.
function fixture(){
 const tex=new T.DataTexture(new Uint8Array([11,65,200,255,22,128,13,255,33,255,99,255,44,4,245,255]),2,2,T.RGBAFormat,T.UnsignedByteType);
 const material=new T.MeshStandardMaterial({metalness:.5,roughness:.8,metalnessMap:tex,roughnessMap:tex});material.name='PBR';
 const root=new T.Group(),mesh=new T.Mesh(new T.PlaneGeometry(),material);root.add(mesh);return {root,material,tex};
}
function pre(f){return preflight({modelRoot:f.root,animationTracks:new Map(),riggedMeshes:new Map()},'binaryfbx');}
test('preflight admits untransformed UV0 packed PBR maps and warns honestly about AO',()=>{
 const f=fixture();f.material.aoMap=f.tex;
 assert.equal(pre(f).errors.length,0);
 assert.doesNotMatch(pre(f).warnings.join('\n'),/metalnessMap is omitted|roughnessMap is omitted/);
 assert.match(pre(f).warnings.join('\n'),/aoMap is omitted/);
 f.tex.channel=1;assert.match(pre(f).errors.join('\n'),/UV0/);
});
test('packed map validation rejects unsupported color spaces and invalid image dimensions',()=>{
 const f=fixture();f.tex.colorSpace=T.SRGBColorSpace;
 assert.match(pre(f).errors.join('\n'),/linear.*color space/i);
 assert.throws(()=>binaryFbx(f.root,[]),/linear.*color space/i);
 f.tex.colorSpace=T.NoColorSpace;f.tex.image.width=4096;f.tex.image.height=4096;
 assert.match(pre(f).errors.join('\n'),/4 megapixels/);
 assert.throws(()=>binaryFbx(f.root,[]),/4 megapixels/);
});
test('pure channel extraction matches Three/glTF RGB channel semantics without mutation',async()=>{
 const f=fixture(),before=f.tex.image.data.slice();
 const {bakeFbxScalarPixels}=await import('../app/src/main/assets/js/fbx-material-uv.mjs');
 const metal=bakeFbxScalarPixels(before,2,.5),rough=bakeFbxScalarPixels(before,1,.8);
 assert.deepEqual([...metal],[100,100,100,255,7,7,7,255,50,50,50,255,123,123,123,255]);
 assert.deepEqual([...rough],[52,52,52,255,102,102,102,255,204,204,204,255,3,3,3,255]);
 assert.deepEqual(f.tex.image.data,before);
 assert.throws(()=>bakeFbxScalarPixels(before,3,.5),/channel/);
 assert.throws(()=>bakeFbxScalarPixels(before,1,1.1),/factor/);
});
