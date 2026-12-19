// CPU-only viewport capture benchmark; excludes Worker transfer, topology and rendering.
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

const g=new T.PlaneGeometry(1,1,139,139),n=g.attributes.position.count;
g.setIndex(new T.Uint32BufferAttribute(g.index.array,1));
g.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(n*4),4));
g.setAttribute('uv1',g.attributes.uv.clone());
const mesh=new T.Mesh(g),capture=()=>ScultaViewport.prototype.adaptiveMeshData(mesh);
for(let i=0;i<200;i++)capture();
let out;
const samples=Array.from({length:9},()=>{
 const start=performance.now();
 for(let j=0;j<75;j++)out=capture();
 return (performance.now()-start)/75;
}).sort((a,b)=>a-b);
const sources={indices:g.index.array,colors:g.attributes.color.array,uv:g.attributes.uv.array,uv1:g.attributes.uv1.array};
const copiedBytes=Object.entries(sources).reduce((bytes,[key,array])=>bytes+(out[key]!==array?out[key].byteLength:0),0);
console.log(JSON.stringify({vertices:n,triangles:g.index.count/3,medianMs:samples[4],copiedBytes}));
