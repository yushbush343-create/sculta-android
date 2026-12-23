// Run after building xatlas-reference as documented. Both consume identical geometry.
import {execFileSync} from 'node:child_process';
import {BoxGeometry,PlaneGeometry} from '../../app/src/main/assets/vendor/three/build/three.module.js';
import {unwrap} from '../../app/src/main/assets/js/uv.mjs';
import {correctUV,uvReport} from '../../app/src/main/assets/js/uv-quality.mjs';
const l=new PlaneGeometry(2,2,2,2).rotateZ(.64);
l.setIndex(Array.from(l.index.array.slice(0,18)));
for(const [name,g] of Object.entries({box:new BoxGeometry(3,2,1).rotateY(.44),elbow:l})){
  const {position:p}=g.attributes;
  const input=[p.count,g.index.count,...p.array,...g.index.array].join(' ');
  const [w,h,count,ms,...raw]=execFileSync(process.argv[2],{input,encoding:'utf8'}).trim().split(/\s+/).map(Number);
  const times=[];
  let layout,uv;
  for(let i=0;i<21;i++){
    const start=performance.now();
    layout=unwrap(g);
    uv=correctUV(g,layout.uv,layout.charts,512);
    if(i)times.push(performance.now()-start);
  }
  const summarize=(u,width,height)=>{
    // Measure anisotropy in actual texture pixels, allowing a non-square reference.
    const adj=u.map((v,i)=>v*(i%2?height:width)/512);
    const {coverage,stretch,overlaps}=uvReport(g,adj,layout.charts,512);
    return {coverage:coverage*512**2/(width*height),stretch,overlaps};
  };
  console.log(JSON.stringify({name,xatlas:{w,h,count,ms,...summarize(raw,w,h)},
    original:summarize(layout.uv,512,512),corrected:{count:layout.charts.length,medianMs:times.sort((a,b)=>a-b)[10],...summarize(uv,512,512)}}));
}
