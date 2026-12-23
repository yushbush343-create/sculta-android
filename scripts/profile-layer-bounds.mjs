import assert from 'node:assert/strict';
import {PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {refitPackedGeometryBounds as fast} from '../app/src/main/assets/js/mesh-render-data.mjs';
const g=new PlaneGeometry(2,2,198,198),p=g.attributes.position;
for(let i=0;i<p.count;i++)p.setZ(i,Math.sin(p.getX(i)*4)*.6+Math.cos(p.getY(i)*3));
const generic=()=>{g.computeBoundingBox();g.computeBoundingSphere();};
generic();
const box=g.boundingBox.clone(),sphere=g.boundingSphere.clone();
fast(g);assert.ok(g.boundingBox.equals(box)&&g.boundingSphere.equals(sphere));
for(let k=0;k<160;k++){generic();fast(g);}
const median=fn=>{
 const times=[];
 for(let k=0;k<17;k++){const t=performance.now();for(let j=0;j<100;j++)fn();times.push((performance.now()-t)/100);}
 return times.sort((a,b)=>a-b)[8];
};
console.log(p.count,'vertices; median ms',median(generic),median(()=>fast(g)));
