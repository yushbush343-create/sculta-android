// Weighted median cuts over a bounded RGB histogram. Alpha weights the linear
// channel averages. Empty regions, including hidden RGB, don't tint a swatch.
const linear=Float64Array.from({length:256},(_,i)=>{
  const x=i/255;
  return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
});
const encode=v=>Math.round(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055)).toString(16).padStart(2,'0');
const luma=([r,g,b])=>.2126*r+.7152*g+.0722*b;
export const swatches=['dark','shadow','middle','highlight','light'];

function partition(points){
  const low=[1,1,1],high=[0,0,0],avg=[0,0,0];
  let mass=0;
  for(const p of points){
    mass+=p[3];
    for(let k=0;k<3;k++){
      low[k]=Math.min(low[k],p[k]);
      high[k]=Math.max(high[k],p[k]);
      avg[k]+=p[k]*p[3];
    }
  }
  const span=high.map((n,k)=>Math.sqrt(n)-Math.sqrt(low[k]));
  const width=Math.max(...span);
  return {points,mass,avg:avg.map(v=>v/mass),axis:span.indexOf(width),priority:width*Math.sqrt(mass)};
}
export function paletteFromImage({data,width,height}){
  if(!(data instanceof Uint8ClampedArray)||![width,height].every(v=>Number.isInteger(v)&&v>=1&&v<=512)||
    data.length!==4*width*height)throw Error('Choose an image up to 512 px.');
  const cells=new Map();
  for(let i=0;i<data.length;i+=4){
    const alpha=data[i+3];
    if(!alpha)continue;
    const index=(data[i]>>3)*1024+(data[i+1]>>3)*32+(data[i+2]>>3);
    if(!cells.has(index))cells.set(index,[0,0,0,0]);
    const p=cells.get(index);
    for(let k=0;k<3;k++)p[k]+=linear[data[i+k]]*alpha;
    p[3]+=alpha;
  }
  if(!cells.size)throw Error('This layer is fully transparent.');
  for(const p of cells.values())for(let k=0;k<3;k++)p[k]/=p[3];
  const groups=[partition([...cells.values()])];
  while(groups.length<5){
    groups.sort((a,b)=>b.priority-a.priority);
    const {points,mass,axis}=groups[0];
    if(points.length<2)break;
    points.sort((a,b)=>a[axis]-b[axis]);
    let weight=0,k=0;
    while(k<points.length-1&&weight<mass/2)weight+=points[k++][3];
    groups.splice(0,1,partition(points.slice(0,k)),partition(points.slice(k)));
  }
  groups.sort((a,b)=>luma(a.avg)-luma(b.avg));
  return swatches.map((_,i)=>'#'+groups[Math.round(i*(groups.length-1)/4)].avg.map(encode).join(''));
}
