// Identify UV chart boundaries on the source mesh before reprojection.
// Geometry edges can be shared through duplicate positional vertices.
const MAX_CHARTS=512,UV_EPS=1e-6;

export function classifyRemeshUvCharts({positions,indices,uv,uvAlt,materialIds}={}, {maxCharts=MAX_CHARTS}={}){
 if(!(positions instanceof Float32Array)||!positions.length||positions.length%3||
   !(indices instanceof Uint32Array)||!indices.length||indices.length%3||indices.length>120000||
   !(uv instanceof Float32Array)||uv.length!==positions.length/3*2||!uv.every(Number.isFinite))
  throw new TypeError('Expected indexed positions and one finite UV pair per vertex.');
 if(uvAlt!==undefined&&(!(uvAlt instanceof Float32Array)||uvAlt.length!==uv.length||!uvAlt.every(Number.isFinite)))
  throw new TypeError('Expected a finite secondary UV pair per vertex.');
 if(!Number.isInteger(maxCharts)||maxCharts<1||maxCharts>MAX_CHARTS)throw new RangeError('Invalid UV chart budget.');
 if(materialIds!==undefined&&(!(materialIds instanceof Uint8Array)||materialIds.length!==indices.length/3))
  throw new TypeError('Expected one source material per UV triangle.');
 const count=positions.length/3,n=indices.length/3,labels=new Uint32Array(count),byPosition=new Map();
 for(let i=0;i<count;i++){
  const x=positions[i*3],y=positions[i*3+1],z=positions[i*3+2];
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw new Error('Invalid position for UV charts.');
  const key=x+':'+y+':'+z;
  if(!byPosition.has(key))byPosition.set(key,byPosition.size);
  labels[i]=byPosition.get(key);
 }
 // A pole fan may assign a different UV to the same geometric tip
 // for each wedge. Only track points with broad per-corner UV variation.
 const first=new Int32Array(byPosition.size).fill(-1),wrappedPoles=new Set();
 for(const id of indices){
  const vertex=labels[id],prior=first[vertex];
  if(prior<0)first[vertex]=id;
  else if([uv,uvAlt].some(values=>values&&(
    Math.abs(values[2*id]-values[2*prior])>.1||Math.abs(values[2*id+1]-values[2*prior+1])>.1)))
    wrappedPoles.add(vertex);
 }
 const poleVertices=[];
 // Require more than the usual two corner UVs of a single cut edge.
 if(wrappedPoles.size){
  const samples=new Map([...wrappedPoles].map(id=>[id,new Set()]));
  for(const id of indices)samples.get(labels[id])?.add(uv[2*id]+':'+uv[2*id+1]+':'+
    (uvAlt?uvAlt[2*id]+':'+uvAlt[2*id+1]:''));
  for(let i=0;i<count;i++)if(samples.get(labels[i])?.size>2)poleVertices.push(i);
 }
 const parent=Uint32Array.from({length:n},(_,i)=>i),edges=new Map(),cuts=[];
 function root(face){
  while(parent[face]!==face){
   parent[face]=parent[parent[face]];
   face=parent[face];
  }
  return face;
 }
 const matches=(set,a,b)=>Math.abs(set[a*2]-set[b*2])<=UV_EPS&&Math.abs(set[a*2+1]-set[b*2+1])<=UV_EPS;
 const equals=(a,b)=>matches(uv,a,b)&&(!uvAlt||matches(uvAlt,a,b));
 const areaFor=(set,a,b,c)=>(set[b*2]-set[a*2])*(set[c*2+1]-set[a*2+1])-(set[c*2]-set[a*2])*(set[b*2+1]-set[a*2+1]);
 for(let f=0;f<n;f++){
  const a=indices[f*3],b=indices[f*3+1],c=indices[f*3+2];
  if(a>=count||b>=count||c>=count)throw new Error('Invalid triangle index for UV charts.');
  const area=areaFor(uv,a,b,c);
  if(!area)throw new Error('Collapsed UV triangle cannot be projected safely.');
  const orientation=Math.sign(area),orientationAlt=uvAlt?Math.sign(areaFor(uvAlt,a,b,c)):0,face=[a,b,c];
  for(let k=0;k<3;k++){
   let first=face[k],second=face[(k+1)%3];
   if(labels[first]===labels[second])throw new Error('Collapsed geometric edge for UV charts.');
   if(labels[first]>labels[second])[first,second]=[second,first];
   const id=labels[first]+':'+labels[second],previous=edges.get(id);
   if(previous===null)throw new Error('Non-manifold source edge for UV charts.');
   if(!previous){edges.set(id,{first,second,orientation,orientationAlt,f});continue;}
   edges.set(id,null);
   if((!materialIds||materialIds[f]===materialIds[previous.f])&&orientation===previous.orientation&&orientationAlt===previous.orientationAlt&&equals(first,previous.first)&&equals(second,previous.second)){
    const p=root(f),q=root(previous.f);
    if(p!==q)parent[Math.max(p,q)]=Math.min(p,q);
   }else cuts.push(previous.f,f);
  }
 }
 const compact=new Map(),triangleChart=new Uint16Array(n);
 for(let f=0;f<n;f++){
  const label=root(f);
  if(!compact.has(label)){
   if(compact.size>=maxCharts)throw new RangeError('Sparse remesh UV chart budget exceeded.');
   compact.set(label,compact.size);
  }
  triangleChart[f]=compact.get(label);
 }
 const wrapped=[];
 for(let i=0;i<cuts.length;i+=2)if(triangleChart[cuts[i]]===triangleChart[cuts[i+1]])wrapped.push(cuts[i],cuts[i+1]);
 const internalSeams=wrapped.length/2;
 const chartMaterials=materialIds&&new Uint8Array(compact.size);
 if(chartMaterials)for(let f=0;f<n;f++)chartMaterials[triangleChart[f]]=materialIds[f];
 return {triangleChart,chartCount:compact.size,internalSeams,...(internalSeams?{seamPairs:Uint32Array.from(wrapped)}:{}),...(chartMaterials?{chartMaterials}:{}),...(poleVertices.length?{poleVertices:Uint32Array.from(poleVertices)}:{})};
}
