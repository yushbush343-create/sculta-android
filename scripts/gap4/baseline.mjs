// No code generation or GPU time included. Host-side baselines only.
import {pattern} from '../../app/src/main/assets/js/bake.mjs';
import * as T from '../../app/src/main/assets/vendor/three/build/three.module.js';
import {GLTFExporter} from '../../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import assert from 'node:assert/strict';

const recipe={nodes:[{kind:'checker',scale:12},{kind:'noise',scale:30}],low:'#481b12',high:'#fec490'};
for(const size of [128,256,512,1024]){
  const samples=[],first=pattern(recipe,size);
  for(let i=0;i<7;i++){
    const start=performance.now(),next=pattern(recipe,size);
    samples.push(performance.now()-start);
    assert.deepEqual(first,next);
  }
  console.log({size,medianMs:+samples.sort((a,b)=>a-b)[3].toFixed(2),pixelBytes:first.byteLength});
}
// Node adapter for the exporter's final browser Blob-to-URL operation.
globalThis.FileReader ??= class {
  async readAsDataURL(blob){
    this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
    this.onloadend();
  }
};
// Three's unmodified PBR material conversion on the static 12-triangle box.
const exporter=new GLTFExporter(),geometry=new T.BoxGeometry(),samples=[];
for(let i=0;i<12;i++){
  const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color:'#481b12',roughness:.62,metalness:.2}));
  const start=performance.now(),doc=await exporter.parseAsync(mesh,{binary:false});
  samples.push(performance.now()-start);
  assert.equal(doc.materials[0].pbrMetallicRoughness.roughnessFactor,.62);
  mesh.material.dispose();
}
console.log({three:T.REVISION,exportMedianMs:+samples.slice(1).sort((a,b)=>a-b)[5].toFixed(3)});
