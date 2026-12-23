import './human-base.mjs';
import {readWear} from './human-base.mjs';
import {loadWear} from '../app/src/main/assets/js/human.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {GLTFExporter} from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import {GLTFLoader} from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {benchmarkAssets,materializeBenchmark} from '../app/src/main/assets/js/asset-library-benchmarks.mjs';
import {captureAssembly,inspectAssembly} from '../app/src/main/assets/js/asset-assembly.mjs';
import {createProject} from '../app/src/main/assets/js/project-core.mjs';
import {createRevision,hashBytes} from '../app/src/main/assets/js/asset-library-contract.mjs';
await loadWear(['tee','jeans','jacket','sweater','hair-crop','hair-bob','hair-messy'],readWear);
if(!globalThis.FileReader)globalThis.FileReader=class{readAsArrayBuffer(b){b.arrayBuffer().then(a=>{this.result=a;this.onloadend?.({target:this})},e=>this.onerror?.(e))}};
function dispose(root){root.traverse(o=>{o.geometry?.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m?.dispose();});}
for(const category of ['character','animation','prop','environment','procedural','effects']){
 test('GLTF/SCP5/revision roundtrip for all ten '+category+' assets',async()=>{
  for(const a of benchmarkAssets.filter(x=>x.category===category)){
    const v=await materializeBenchmark(a.id),raw=new Uint8Array(await new GLTFExporter().parseAsync(v.root,{binary:true,animations:v.clips,onlyVisible:false}));
    const project=createProject({name:a.name,script:'// Benchmark',rigs:v.extras.rigs??[],workspace:{position:[4,3,4],target:[0,0,0],mode:'all',...(v.extras.effects?{effects:v.extras.effects}:{})}});
    const capture=captureAssembly(project,raw),re=inspectAssembly(capture.bytes);
    assert.equal(re.project.name,a.name);assert.ok(re.summary.triangles>0,a.name);assert.equal(re.scene.byteLength,raw.byteLength);
    const manifest=await createRevision({assetId:a.id,name:a.name,kind:a.kind,blobs:[{hash:await hashBytes(capture.bytes),size:capture.bytes.length,mime:'application/octet-stream',role:'assembly'}],metadata:{benchmark:a.id,...(v.motion?{motion:v.motion}:{})},provenance:{recipe:v.recipe}});
    assert.equal(manifest.metadata.benchmark,a.id);
    const back=await new GLTFLoader().parseAsync(re.scene.buffer.slice(re.scene.byteOffset,re.scene.byteOffset+re.scene.byteLength),'');
    const identities=[];back.scene.traverse(o=>{if(o.userData.scultaBenchmark)identities.push(o.userData.scultaBenchmark.id);});assert.ok(identities.includes(a.id),'recipe identity '+a.id);
    if(category==='character'||category==='animation'){
      assert.ok(re.summary.skins>0&&re.summary.clips>0,a.name);assert.equal(back.animations.length,v.clips.length);assert.ok(project.rigs.length>0,a.name+' editable rig');
      let skin=false;back.scene.traverse(o=>{if(o.isSkinnedMesh){skin=true;assert.ok(o.skeleton.bones.length);assert.ok(o.geometry.attributes.skinWeight);}});
      assert.equal(skin,true);
    }
    if(category==='effects'){let target;back.scene.traverse(o=>{if(o.userData.scultaAnimationId===v.extras.effectTarget)target=o;});assert.ok(target?.isMesh,a.name+' effect target stable');}
    if(category==='procedural'){let terrain;back.scene.traverse(o=>{if(o.userData.scultaLandscape)terrain=o;});assert.ok(terrain?.userData.scultaLandscape.nodes.length,a.name+' editable terrain recipe');}
    dispose(v.root);dispose(back.scene);
  }
 });
}
