// Mesh-local calibrated pinhole camera. fx/fy/cx/cy are fractions of the
// photograph width/height (top-left origin), independent of decode resolution.
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export function photoCamera(cal,im){
 const {position,right,up,forward,fx,fy,cx,cy}=cal??{};
 const vec=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
 if(![position,right,up,forward].every(vec)||[right,up,forward].some(v=>Math.abs(Math.hypot(...v)-1)>1e-5)||Math.abs(dot(right,up))+Math.abs(dot(right,forward))+Math.abs(dot(up,forward))>1e-5||
 dot(cross(right,up),forward)>-.9999||![fx,fy,cx,cy].every(Number.isFinite)||fx<=0||fy<=0||fx>100||fy>100||Math.abs(cx)>2||Math.abs(cy)>2)throw Error('Invalid calibrated camera: use finite orthonormal right/up/forward and normalized pinhole intrinsics.');
 return {im,position,project(point){
  const d=sub(point,position),z=dot(d,forward);if(z<=1e-9)return null;
  const x=(cx+fx*dot(d,right)/z)*(im.width-1),y=(cy-fy*dot(d,up)/z)*(im.height-1);
  return x<0||y<0||x>im.width-1||y>im.height-1?null:[x,y,z];
 }};
}
// Deterministic bounded BVH. Ray-segment tests use world triangles, not
// raster depth, so subpixel foreground occluders can still block samples.
export function photoOcclusion(faces,extent){
 const min=(a,b)=>a.map((x,i)=>Math.min(x,b[i])),max=(a,b)=>a.map((x,i)=>Math.max(x,b[i]));
 const entries=faces.map((f,id)=>({id,points:f.points,lo:f.points.reduce(min),hi:f.points.reduce(max)}));
 function build(items){
  const lo=items.map(f=>f.lo).reduce(min),hi=items.map(f=>f.hi).reduce(max);
  if(items.length<=8)return{lo,hi,items};
  const spans=hi.map((x,i)=>x-lo[i]),axis=spans.indexOf(Math.max(...spans));
  items.sort((a,b)=>(a.lo[axis]+a.hi[axis])-(b.lo[axis]+b.hi[axis])||a.id-b.id);
  const mid=items.length>>1;return{lo,hi,left:build(items.slice(0,mid)),right:build(items.slice(mid))};
 }
 const root=entries.length?build(entries):null;
 const eps=Math.max(1e-9,extent*1e-7);
 function bbox(node,o,d,end){
  let a=0,b=end;
  for(let k=0;k<3;k++){
   if(Math.abs(d[k])<1e-14){if(o[k]<node.lo[k]-eps||o[k]>node.hi[k]+eps)return false;continue;}
   let u=(node.lo[k]-eps-o[k])/d[k],v=(node.hi[k]+eps-o[k])/d[k];
   if(u>v)[u,v]=[v,u];a=Math.max(a,u);b=Math.min(b,v);if(a>b)return false;
  }return true;
 }
 function hit(f,o,d,end){
  const [a,b,c]=f.points,e=sub(b,a),v=sub(c,a),h=cross(d,v),det=dot(e,h);
  if(Math.abs(det)<eps*eps)return false;
  const s=sub(o,a),u=dot(s,h)/det;if(u< -1e-8||u>1+1e-8)return false;
  const q=cross(s,e),w=dot(d,q)/det;if(w< -1e-8||u+w>1+1e-8)return false;
  const t=dot(v,q)/det;return t>eps&&t<end;
 }
 return function occluded(o,point,face,budget){
  const delta=sub(point,o),dist=Math.hypot(...delta);if(dist<=eps)return true;
  const d=delta.map(x=>x/dist),end=dist-eps;
  function visit(node){
   if(--budget.left<0)throw Error('Photo visibility budget exceeded; simplify mesh or reduce resolution.');
   if(!node||!bbox(node,o,d,end))return false;
   if(node.items)return node.items.some(f=>f.id!==face&&hit(f,o,d,end));
   return visit(node.left)||visit(node.right);
  }return root?visit(root):false;
 };
}
