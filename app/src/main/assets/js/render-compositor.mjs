// Independent, linear-light CPU compositor. Straight-alpha inputs and outputs;
// filtering is performed in premultiplied space. No renderer state mutation.
const types={beauty:'image',albedo:'image',emission:'image',lighting:'image',depth:'scalar',normal:'vector',normals:'vector',objectId:'id',objectIds:'id',sampleCounts:'scalar',variance:'scalar',ao:'scalar'};
const aliases={normal:'normals',normals:'normal',objectId:'objectIds',objectIds:'objectId'};
const specs={
 pass:{inputs:{},params:{pass:'beauty'}},
 grade:{inputs:{image:'image'},params:{exposure:[0,-16,16],contrast:[1,0,4],saturation:[1,0,4]}},
 over:{inputs:{foreground:'image',background:'image'},params:{opacity:[1,0,1]}},
 blend:{inputs:{a:'image',b:'image'},params:{amount:[.5,0,1]}},
 mask:{inputs:{image:'image',mask:'scalar'},params:{invert:[0,0,1]}},
 blur:{inputs:{image:'image'},params:{radius:[2,0,16]}},
 glow:{inputs:{image:'image'},params:{radius:[3,1,16],threshold:[1,0,100],strength:[.5,0,8]}},
 transform:{inputs:{image:'image'},params:{x:[0,-4096,4096],y:[0,-4096,4096],scale:[1,.01,100]}},
 denoise:{inputs:{image:'image',depth:'scalar',normal:'vector',albedo:'image?'},params:{radius:[2,1,4],colorSigma:[.25,.001,10],depthSigma:[.1,.0001,100],normalSigma:[.2,.001,2],albedoSigma:[.2,.001,10]}},
 depthMask:{inputs:{depth:'scalar'},params:{near:[0,0,1e6],far:[10,.0001,1e6]}},
 idMask:{inputs:{ids:'id'},params:{id:[1,0,4294967295]}},
 visualize:{inputs:{value:'any'},params:{}}
};
export const compositorNodeTypes=Object.freeze(Object.keys(specs));
export const compositorNodeSpec=type=>structuredClone(specs[type]??null);
const check=(condition,message)=>{if(!condition)throw Error(message);};
const cancelled=signal=>{if(signal?.aborted)throw new DOMException('Compositor aborted.','AbortError');};
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(x);
const clean=(o)=>o&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
export function validateCompositorGraph(raw){
 check(clean(raw)&&raw.version===1&&Array.isArray(raw.nodes)&&raw.nodes.length>0&&raw.nodes.length<=64,'Invalid compositor graph.');
 const by=new Map(),nodes=[];
 for(const n of raw.nodes){
  check(clean(n)&&validId(n.id)&&Object.hasOwn(specs,n.type),'Invalid compositor node.');check(!by.has(n.id),'Duplicate compositor node.');
  const spec=specs[n.type],inputs=n.inputs??{},params=n.params??{};check(clean(inputs)&&clean(params),'Invalid node fields.');
  check(Object.keys(inputs).every(k=>Object.hasOwn(spec.inputs,k))&&Object.keys(params).every(k=>Object.hasOwn(spec.params,k)),'Unknown compositor field.');
  const p={};for(const [k,v]of Object.entries(spec.params)){const x=params[k]??(Array.isArray(v)?v[0]:v);if(Array.isArray(v)){check(Number.isFinite(x)&&x>=v[1]&&x<=v[2],'Invalid compositor parameter '+k);p[k]=['radius','id'].includes(k)?Math.round(x):x;}else{check(typeof x==='string'&&Object.hasOwn(types,x),'Invalid pass parameter.');p[k]=x;}}
  if(n.type==='depthMask')check(p.far>p.near,'Depth mask far must exceed near.');
  const item={id:n.id,type:n.type,inputs:{...inputs},params:p};by.set(item.id,item);nodes.push(item);
 }
 check(by.has(raw.output),'Missing compositor output.');
 const active=new Set(),done=new Map(),order=[];
 function visit(id){
  if(done.has(id))return done.get(id);check(!active.has(id),'Compositor cycle.');const n=by.get(id);check(n,'Missing input node.');active.add(id);
  for(const [k,expectedRaw] of Object.entries(specs[n.type].inputs)){const optional=expectedRaw.endsWith('?'),expected=optional?expectedRaw.slice(0,-1):expectedRaw;const from=n.inputs[k];if(optional&&from===undefined)continue;check(validId(from),'Missing input '+k);const actual=visit(from);check(expected==='any'||expected===actual,'Incompatible input type for '+n.type+'.'+k);}
  const result=n.type==='pass'?types[n.params.pass]:['depthMask','idMask'].includes(n.type)?'scalar':'image';done.set(id,result);active.delete(id);order.push(n);return result;
 }
 for(const n of nodes)visit(n.id);check(done.has(raw.output),'Missing output.');
 return {graph:{version:1,nodes,output:raw.output},order,types:done};
}
export function defaultCompositorGraph(){return {version:1,nodes:[{id:'beauty',type:'pass',inputs:{},params:{pass:'beauty'}}],output:'beauty'};}
function sizeOf(result){const {width:w,height:h}=result;check(Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>0&&h>0&&w*h<=16*1024*1024,'Invalid image dimensions.');return w*h;}
function source(result,name){const count=sizeOf(result),kind=types[name],p=result.passes?.[name]??result.passes?.[aliases[name]];check(p&&ArrayBuffer.isView(p),'Pass unavailable: '+name);check(p.length===count*(kind==='image'?4:kind==='vector'?3:1),'Invalid pass size: '+name);for(const v of p)check(Number.isFinite(v),'Non-finite pass value.');return p;}
function output(n){return new Float32Array(n*4);}
function premulSample(image,w,h,x,y,out,idx){
 let a=0,r=0,g=0,b=0;const ix=Math.floor(x),iy=Math.floor(y),dx=x-ix,dy=y-iy;
 for(let j=0;j<2;j++)for(let i=0;i<2;i++){const px=ix+i,py=iy+j;if(px<0||px>=w||py<0||py>=h)continue;const k=(py*w+px)*4,v=(i?dx:1-dx)*(j?dy:1-dy)*clamp(image[k+3]);a+=v;r+=v*image[k];g+=v*image[k+1];b+=v*image[k+2];}
 out[idx]=a?r/a:0;out[idx+1]=a?g/a:0;out[idx+2]=a?b/a:0;out[idx+3]=a;
}
function transform(image,w,h,p,signal){
 const out=output(w*h),step=1/p.scale,n=Math.max(1,Math.ceil(step)),one=new Float32Array(4);
 for(let y=0;y<h;y++){cancelled(signal);for(let x=0;x<w;x++){
  const sx=(x-(w-1)/2-p.x)*step+(w-1)/2,sy=(y-(h-1)/2-p.y)*step+(h-1)/2,k=(y*w+x)*4;
  if(n===1){premulSample(image,w,h,sx,sy,out,k);continue;}
  // Average every source pixel under a shrunken one, or thin lines vanish.
  if(Math.abs(sx-(w-1)/2)>(w+step)/2+1||Math.abs(sy-(h-1)/2)>(h+step)/2+1)continue;
  let a=0,r=0,g=0,b=0;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){premulSample(image,w,h,sx+((i+.5)/n-.5)*step,sy+((j+.5)/n-.5)*step,one,0);a+=one[3];r+=one[0]*one[3];g+=one[1]*one[3];b+=one[2]*one[3];}
  if(a){out[k]=r/a;out[k+1]=g/a;out[k+2]=b/a;out[k+3]=a/(n*n);}
 }}return out;
}
function filtered(image,w,h,radius,signal){if(!radius)return image.slice();
 // Separable box filter with premultiplied intermediate, sliding-window O(N).
 const tmp=output(w*h),out=output(w*h);
 for(let y=0;y<h;y++){cancelled(signal);let acc=[0,0,0,0];const add=(x,sign)=>{if(x<0||x>=w)return;const k=(y*w+x)*4,a=clamp(image[k+3]);for(let c=0;c<3;c++)acc[c]+=sign*image[k+c]*a;acc[3]+=sign*a;};for(let x=-radius;x<=radius;x++)add(x,1);for(let x=0;x<w;x++){const d=Math.min(w-1,x+radius)-Math.max(0,x-radius)+1,k=(y*w+x)*4;for(let c=0;c<4;c++)tmp[k+c]=acc[c]/d;add(x-radius,-1);add(x+radius+1,1);}}
 for(let x=0;x<w;x++){cancelled(signal);const acc=[0,0,0,0],add=(y,sign)=>{if(y<0||y>=h)return;for(let c=0;c<4;c++)acc[c]+=sign*tmp[(y*w+x)*4+c];};for(let y=-radius;y<=radius;y++)add(y,1);for(let y=0;y<h;y++){const d=Math.min(h-1,y+radius)-Math.max(0,y-radius)+1,k=(y*w+x)*4,a=Math.max(0,acc[3]);for(let c=0;c<3;c++)out[k+c]=a>1e-12?acc[c]/a:0;out[k+3]=clamp(a/d);add(y-radius,-1);add(y+radius+1,1);}}
 return out;
}
const luminance=(a,i)=>.2126*a[i]+.7152*a[i+1]+.0722*a[i+2];
function denoise(p,inputs,w,h,signal){
 const a=inputs.image,d=inputs.depth,n=inputs.normal,albedo=inputs.albedo,r=output(w*h),radius=p.radius;
 for(let y=0;y<h;y++){cancelled(signal);for(let x=0;x<w;x++){
  const i=y*w+x,k=i*4,alpha=clamp(a[k+3]);if(!alpha)continue;let sum=0,c0=0,c1=0,c2=0;
  for(let yy=Math.max(0,y-radius);yy<=Math.min(h-1,y+radius);yy++)for(let xx=Math.max(0,x-radius);xx<=Math.min(w-1,x+radius);xx++){
   const j=yy*w+xx,l=j*4,aj=clamp(a[l+3]);if(!aj||(d[i]===0)!==(d[j]===0))continue;
   let dot=0;for(let c=0;c<3;c++)dot+=n[i*3+c]*n[j*3+c];
   const normalDiff=d[i]===0?0:1-clamp(dot,-1,1);
   const cDist=(luminance(a,k)-luminance(a,l))/p.colorSigma;
   const zDist=(d[i]-d[j])/p.depthSigma;
   let ad=0;if(albedo)for(let c=0;c<3;c++)ad+=((albedo[k+c]-albedo[l+c])/p.albedoSigma)**2;
   const spatial=((xx-x)**2+(yy-y)**2)/(radius*radius);
   const weight=Math.exp(-.5*(spatial+cDist*cDist+zDist*zDist+ad+(normalDiff/p.normalSigma)**2))*aj;
   sum+=weight;c0+=a[l]*weight;c1+=a[l+1]*weight;c2+=a[l+2]*weight;
  }r[k]=sum?c0/sum:a[k];r[k+1]=sum?c1/sum:a[k+1];r[k+2]=sum?c2/sum:a[k+2];r[k+3]=alpha;
 }}return r;
}
function visualize(value,kind,count){
 if(kind==='image')return value.slice();
 const out=output(count);let max=0;if(kind==='scalar')for(const v of value)max=Math.max(max,v);
 for(let i=0;i<count;i++){let k=i*4;if(kind==='scalar'){let l=max?clamp(value[i]/max):0;out[k]=out[k+1]=out[k+2]=l;}else if(kind==='vector'){for(let c=0;c<3;c++)out[k+c]=clamp(value[i*3+c]*.5+.5);}else{const id=value[i]>>>0,h=Math.imul(id,2654435761)>>>0;out[k]=id?(h&255)/255:0;out[k+1]=id?((h>>>8)&255)/255:0;out[k+2]=id?((h>>>16)&255)/255:0;}out[k+3]=1;}return out;
}
export function evaluateCompositor(raw,result,{signal,maxBytes=128*1024*1024}={}){
 cancelled(signal);const {graph,order,types:nodeTypes}=validateCompositorGraph(raw),count=sizeOf(result),w=result.width,h=result.height;
 const used=new Set(),nodes=new Map(graph.nodes.map(n=>[n.id,n]));function mark(id){if(used.has(id))return;used.add(id);for(const v of Object.values(nodes.get(id).inputs))mark(v);}mark(graph.output);
 const refs=new Map();for(const n of order)if(used.has(n.id))for(const v of Object.values(n.inputs))refs.set(v,(refs.get(v)??0)+1);
 const values=new Map();let memory=0;const budget=n=>check(Number.isFinite(maxBytes)&&memory+n<=maxBytes,'Compositor memory budget exceeded.');
 for(const n of order){if(!used.has(n.id))continue;cancelled(signal);const p=n.params,I=Object.fromEntries(Object.entries(n.inputs).map(([k,v])=>[k,values.get(v)]));let r;
  if(n.type==='pass')r=source(result,p.pass);
  else{
   const multiplier=n.type==='blur'?2:n.type==='glow'?3:1;budget(count*(nodeTypes.get(n.id)==='scalar'?4:16)*multiplier);
   if(n.type==='blur')r=filtered(I.image,w,h,p.radius,signal);
   else if(n.type==='denoise')r=denoise(p,I,w,h,signal);
   else if(n.type==='visualize')r=visualize(I.value,nodeTypes.get(n.inputs.value),count);
   else if(n.type==='transform')r=transform(I.image,w,h,p,signal);
   else if(n.type==='glow'){
    const b=output(count);for(let i=0;i<b.length;i+=4){const factor=Math.max(0,luminance(I.image,i)-p.threshold)/Math.max(1e-10,luminance(I.image,i));for(let c=0;c<3;c++)b[i+c]=I.image[i+c]*factor;b[i+3]=I.image[i+3];}
    const f=filtered(b,w,h,p.radius,signal);r=output(count);for(let i=0;i<r.length;i+=4){const a=clamp(I.image[i+3]),g=f[i+3]*p.strength,alpha=a+clamp(g)*(1-a);for(let c=0;c<3;c++)r[i+c]=alpha?(I.image[i+c]*a+f[i+c]*g)/alpha:0;r[i+3]=alpha;}
   }else if(n.type==='depthMask'||n.type==='idMask'){r=new Float32Array(count);for(let i=0;i<count;i++)r[i]=n.type==='idMask'?Number(I.ids[i]===p.id):I.depth[i]>0?clamp((I.depth[i]-p.near)/(p.far-p.near)):0;}
   else{
    r=output(count);for(let i=0;i<r.length;i+=4){if((i&65535)===0)cancelled(signal);
     if(n.type==='grade'){const l=luminance(I.image,i),e=2**p.exposure;for(let c=0;c<3;c++)r[i+c]=Math.max(0,((l+(I.image[i+c]-l)*p.saturation)*p.contrast+.18*(1-p.contrast))*e);r[i+3]=clamp(I.image[i+3]);}
     else if(n.type==='mask'){const a=clamp(I.image[i+3]),m=clamp(I.mask[i/4]);r[i+3]=a*(p.invert?1-m:m);if(r[i+3]>0)r.set(I.image.subarray(i,i+3),i);}
     else{const over=n.type==='over',a=over?I.foreground:I.a,b=over?I.background:I.b,aa=clamp(a[i+3])*(over?p.opacity:1-p.amount),ba=clamp(b[i+3])*(over?1-aa:p.amount),alpha=aa+ba;r[i+3]=alpha;for(let c=0;c<3;c++)r[i+c]=alpha?(a[i+c]*aa+b[i+c]*ba)/alpha:0;}
    }
   }
   memory+=r.byteLength;
  }
  values.set(n.id,r);
  for(const dep of Object.values(n.inputs)){refs.set(dep,refs.get(dep)-1);if(refs.get(dep)===0&&dep!==graph.output){if(nodes.get(dep).type!=='pass')memory-=values.get(dep).byteLength;values.delete(dep);}}
 }
 const val=values.get(graph.output),kind=nodeTypes.get(graph.output);if(kind==='image'&&nodes.get(graph.output).type!=='pass')return val;budget(count*16);return visualize(val,kind,count);
}
export function displayPass(result,name){check(Object.hasOwn(types,name),'Unknown render pass.');return visualize(source(result,name),types[name],sizeOf(result));}
export function createCompositorHistory(initial=defaultCompositorGraph(),limit=64){
 let current=validateCompositorGraph(initial).graph,undo=[],redo=[];return {get value(){return structuredClone(current);},set(next){const g=validateCompositorGraph(next).graph;undo.push(current);if(undo.length>limit)undo.shift();redo=[];current=g;return this.value;},undo(){if(undo.length){redo.push(current);current=undo.pop();}return this.value;},redo(){if(redo.length){undo.push(current);current=redo.pop();}return this.value;}};
}
export function displayRGBA(image,{tone='aces',exposure=0}={}){
 check(image.length%4===0&&Number.isFinite(exposure)&&['aces','reinhard','linear'].includes(tone),'Invalid display transform.');
 const out=new Uint8ClampedArray(image.length),e=2**exposure;
 for(let i=0;i<image.length;i+=4){for(let c=0;c<3;c++){const x=Math.max(0,image[i+c]*e),v=tone==='aces'?clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14)):tone==='reinhard'?x/(1+x):clamp(x);out[i+c]=255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055);}out[i+3]=255*clamp(image[i+3]);}return out;
}
