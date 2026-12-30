// Independent RGB implementation of standard geometric-optics Fresnel, GGX/Smith
// microfacets, Beer-Lambert and Henyey-Greenstein equations. No copied source.
// Reference: https://pbr-book.org/4ed/Reflection_Models/Rough_Dielectric_BSDF
const PI=Math.PI, EPS=1e-10;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const mul=(a,s)=>a.map(v=>v*s), add=(a,b)=>a.map((v,i)=>v+b[i]);
const norm=a=>mul(a,1/Math.max(EPS,Math.hypot(...a)));
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const basis=n=>{const t=norm(cross(Math.abs(n[2])>.99?[0,1,0]:[0,0,1],n));return [t,cross(n,t)];};
const around=(n,z,phi)=>{const [t,b]=basis(n),s=Math.sqrt(Math.max(0,1-z*z));return norm(add(mul(n,z),add(mul(t,s*Math.cos(phi)),mul(b,s*Math.sin(phi)))));};
const reflect=(wo,h)=>add(mul(h,2*dot(wo,h)),mul(wo,-1));
function refract(wo,h,eta){const cos=dot(wo,h),k=1-eta*eta*(1-cos*cos);return k<=0?null:norm(add(mul(wo,-eta),mul(h,eta*cos-Math.sqrt(k))));}
export function fresnelDielectric(cos,etaI,etaT){
 cos=clamp(Math.abs(cos));const sinT2=(etaI/etaT)**2*(1-cos*cos);if(sinT2>=1)return 1;
 const ct=Math.sqrt(1-sinT2),rs=(etaI*cos-etaT*ct)/(etaI*cos+etaT*ct),rp=(etaT*cos-etaI*ct)/(etaT*cos+etaI*ct);return .5*(rs*rs+rp*rp);
}
export function beerLambert(absorption=[0,0,0],distance=0){return absorption.map(a=>Math.exp(-Math.max(0,a)*Math.max(0,distance)));}
// Scalar homogeneous extinction via exponential free-flight. Survival/scatter
// probability already accounts for transmittance; multiply RGB scattering albedo
// only at a sampled event. Caller limits segment to geometry/world volume.
export function sampleHomogeneousSegment(medium,distance,rng){
 const k=medium.extinction??0;if(!Number.isFinite(k)||k<0||!Number.isFinite(distance)||distance<0)throw Error('Invalid homogeneous medium segment.');
 if(!k)return {distance,scattered:false,weight:[1,1,1]};
 const d=-Math.log1p(-clamp(rng(),0,1-Number.EPSILON))/k;
 if(d>=distance)return {distance,scattered:false,weight:[1,1,1]};
 const a=medium.albedo??[1,1,1];if(a.length!==3||a.some(v=>!Number.isFinite(v)||v<0||v>1))throw Error('Invalid scattering albedo.');
 return {distance:d,scattered:true,weight:a.slice()};
}
export function phaseHG(cos,g=0){g=clamp(g,-.99,.99);return (1-g*g)/(4*PI*(1+g*g-2*g*clamp(cos,-1,1))**1.5);}
export function sampleHG(direction,g,rng){g=clamp(g,-.99,.99);const u=rng();const cos=Math.abs(g)<1e-4?2*u-1:clamp((1+g*g-((1-g*g)/(1-g+2*g*u))**2)/(2*g),-1,1);return {direction:around(direction,cos,2*PI*rng()),pdf:phaseHG(cos,g)};}
// Bounded local diffuse tint approximation; NOT a spatial BSSRDF or random walk.
export function sssDiffuse(color,tint,amount,thickness=1){return color.map((v,i)=>v*clamp(tint[i])*clamp(amount)*Math.exp(-Math.max(0,thickness)*(1-clamp(tint[i]))));}
function unpack(m,hit){
 const color=(m.baseColor??m.color??[.8,.8,.8]).map(v=>clamp(v)),metal=clamp(m.metalness??0),trans=clamp(m.transmission??0)*(1-metal),diff=(1-metal)*(1-clamp(m.transmission??0));
 // Only see-through solids have an inside. The back of an opaque sheet, such as a leaf, meets air too.
 const ior=clamp(m.ior??1.5,1.00001,3),inside=hit?.frontFace===false&&trans>0,etaI=inside?ior:1,etaT=inside?1:ior;
 const rough=clamp(m.roughness??.5),alpha=Math.max(.001,rough*rough),eta=etaT/etaI;
 const sss=sssDiffuse(color,m.subsurfaceColor??[1,.5,.35],m.subsurface??0,m.thickness??1);
 const albedo=color.map((v,i)=>v*(1-clamp(m.subsurface??0))+sss[i]);
 // Sample metal, dielectric interface and diffuse independently. Interface
 // strength includes non-metal opaque Fresnel reflection and transmitted energy.
 const pd=diff*.75,pm=metal,pg=1-pd-pm;
 return {color,albedo,metal,trans,diff,etaI,etaT,eta,alpha,rough,pd,pm,pg};
}
const ggx=(c,a)=>a*a/(PI*(c*c*(a*a-1)+1)**2);
const smith=(c,a)=>c>EPS?2*c/(c+Math.sqrt(a*a+(1-a*a)*c*c)):0;
// Share of white light one rough GGX bounce keeps, by view angle and roughness. The rest
// bounces between microfacets; metals add it back (Turquin 2019) or they render too dark.
const KEPT=16;let keptTable=null,grazeTable=null;
function keptLight(co,rough,table='kept'){
 if(!keptTable){
  keptTable=new Float32Array(KEPT*KEPT);grazeTable=new Float32Array(KEPT*KEPT);
  for(let j=0;j<KEPT;j++)for(let i=0;i<KEPT;i++){
   const a=Math.max(.001,(j/(KEPT-1))**2),c=Math.max(.01,i/(KEPT-1)),s=Math.sqrt(1-c*c);let sum=0,graze=0;
   for(let u=0;u<24;u++)for(let v=0;v<24;v++){
    const x=(u+.5)/24,ch=Math.sqrt((1-x)/(1+(a*a-1)*x)),oh=s*Math.sqrt(1-ch*ch)*Math.cos(2*PI*(v+.5)/24)+c*ch,ci=2*oh*ch-c;
    if(oh>EPS&&ci>EPS){const w=smith(c,a)*smith(ci,a)*oh/(c*ch);sum+=w;graze+=w*(1-clamp(oh))**5;}
   }
   keptTable[j*KEPT+i]=sum/576;grazeTable[j*KEPT+i]=graze/576;
  }
 }
 const x=clamp(co)*(KEPT-1),y=rough*(KEPT-1),i=Math.min(KEPT-2,Math.floor(x)),j=Math.min(KEPT-2,Math.floor(y)),fx=x-i,fy=y-j,k=j*KEPT+i,t=table==='kept'?keptTable:grazeTable;
 return (t[k]*(1-fx)+t[k+1]*fx)*(1-fy)+(t[k+KEPT]*(1-fx)+t[k+KEPT+1]*fx)*fy;
}
// Light the clear top layer reflects, by view angle. Only the rest reaches the matte color below.
function coatLight(co,m){
 if(m.rough<=.002)return fresnelDielectric(co,m.etaI,m.etaT);
 const f0=((m.etaT-m.etaI)/(m.etaT+m.etaI))**2;
 return f0*keptLight(co,m.rough)+(1-f0)*keptLight(co,m.rough,'graze');
}
const schlick=(f,c)=>f+(1-f)*(1-clamp(c))**5;
const zero=()=>({f:[0,0,0],pdf:0});
// NDF sampling, rejected back-facing samples contribute zero (no retry bias).
export function evalBSDF(material,N,wo,wi,hit={}){
 const m=unpack(material,hit),co=dot(N,wo),ci=dot(N,wi),a=Math.abs(ci);if(co<=EPS||a<=EPS)return zero();
 let f=[0,0,0],pdf=0;
 if(ci>0){
  const under=m.diff?m.diff*(1-coatLight(co,m)):0;
  f=m.albedo.map(v=>under*v/PI);pdf=m.pd*ci/PI;
  if(m.rough<=.002)return {f,pdf};
  const h=norm(add(wo,wi)),ch=dot(N,h),oh=dot(wo,h);
  if(ch<=EPS||oh<=EPS)return {f,pdf};
  const F=fresnelDielectric(oh,m.etaI,m.etaT),D=ggx(ch,m.alpha),G=smith(co,m.alpha)*smith(ci,m.alpha);
  const scale=D*G/(4*co*ci),lost=m.metal?1/keptLight(co,m.rough)-1:0;
  f=f.map((v,i)=>v+scale*(m.metal*schlick(m.color[i],oh)*(1+m.color[i]*lost)+(1-m.metal)*F));
  const reflectProb=m.trans>0?F:1;
  pdf+=(m.pm+m.pg*reflectProb)*D*ch/(4*oh);
 }else if(m.trans>0&&m.rough>.002){
  let h=norm(add(wo,mul(wi,m.eta)));if(dot(N,h)<0)h=mul(h,-1);
  const ch=dot(N,h),oh=dot(wo,h),ih=dot(wi,h);if(ch<=EPS||oh<=EPS||ih>=-EPS)return zero();
  const denom=oh+m.eta*ih;if(Math.abs(denom)<=EPS)return zero();
  const F=fresnelDielectric(oh,m.etaI,m.etaT),D=ggx(ch,m.alpha),G=smith(co,m.alpha)*smith(a,m.alpha);
  const jac=m.eta*m.eta*Math.abs(ih)/(denom*denom);
  // Radiance convention: the eta^2 radiance scale cancels BTDF's eta^2.
  const value=m.trans*(1-F)*D*G*Math.abs(oh*ih)/(co*a*denom*denom);
  // A solid is crossed twice, so each surface takes the square root of its color.
  f=m.color.map(v=>value*Math.sqrt(v));pdf=m.pg*(1-F)*D*ch*jac;
 }
 return {f,pdf};
}
export function sampleBSDF(material,N,wo,rng,hit={}){
 const m=unpack(material,hit),co=dot(N,wo);if(co<=EPS)return null;
 const u=rng();let direction,transmission=false;
 if(u<m.pd){direction=around(N,Math.sqrt(rng()),2*PI*rng());}
 else{
   const metal=u<m.pd+m.pm, smooth=m.rough<=.002;
   const uH=smooth?0:rng();
   const h=smooth?N:around(N,Math.sqrt((1-uH)/(1+(m.alpha*m.alpha-1)*uH)),2*PI*rng());
   const oh=dot(wo,h);if(oh<=EPS)return null;
   const F=fresnelDielectric(oh,m.etaI,m.etaT);
   transmission=!metal&&m.trans>0&&rng()>=F;
   direction=transmission?refract(wo,h,1/m.eta):reflect(wo,h);
   if(!direction||dot(N,direction)*(transmission?-1:1)<=EPS)return null;
   if(smooth){
     if(transmission)return {direction,weight:m.color.map(v=>m.trans*Math.sqrt(v)/Math.max(EPS,m.pg*m.eta*m.eta)),pdf:m.pg*(1-F),delta:true,transmission};
     // Both delta reflection lobes produce the same direction.
     const pdf=m.pm+m.pg*(m.trans>0?F:1);
     return {direction,weight:m.color.map(v=>(m.metal*schlick(v,oh)+(1-m.metal)*F)/Math.max(EPS,pdf)),pdf,delta:true,transmission:false};
   }
 }
 const {f,pdf}=evalBSDF(material,N,wo,direction,hit);
 if(pdf<=EPS)return null;
 return {direction,weight:f.map(v=>v*Math.abs(dot(N,direction))/pdf),pdf,delta:false,transmission};
}

const srgb=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
function texIndex(i,n,wrap){if(wrap===1000||wrap==='repeat')return ((i%n)+n)%n;if(wrap===1002||wrap==='mirror'){const j=((i%(2*n))+2*n)%(2*n);return j<n?j:2*n-j-1;}return clamp(i,0,n-1);}
export function sampleTexture(texture,uv){
 const {width:w,height:h,data,channels=4,wrapS,wrapT,flipY=false,matrix,colorSpace}=texture;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||!data||data.length!==w*h*channels||channels<1||channels>4)throw Error('Invalid render texture.');
 let [u,v]=uv;if(matrix){const m=matrix.elements??matrix;[u,v]=[m[0]*u+m[3]*v+m[6],m[1]*u+m[4]*v+m[7]];}
 if(flipY)v=1-v;
 const x=u*w-.5,y=v*h-.5,i=Math.floor(x),j=Math.floor(y),fx=x-i,fy=y-j;
 const scale=data instanceof Uint8Array||data instanceof Uint8ClampedArray?1/255:data instanceof Uint16Array?1/65535:1;
 const fetch=(a,b,c)=>{let index=c;if(c>=channels){if(c===3)return 1;index=channels===1?0:-1;if(index<0)return 0;}const val=data[(texIndex(b,h,wrapT)*w+texIndex(a,w,wrapS))*channels+index]*scale;return c<3&&colorSpace==='srgb'?srgb(val):val;};
 return [0,1,2,3].map(c=>fetch(i,j,c)*(1-fx)*(1-fy)+fetch(i+1,j,c)*fx*(1-fy)+fetch(i,j+1,c)*(1-fx)*fy+fetch(i+1,j+1,c)*fx*fy);
}

// Normalized dual-exponential radial diffusion profile (Burley-style).
// Sampling this radial profile in a tangent disk is only the spatial proposal;
// geometry-aware same-object projection is required for actual subsurface paths.
export function diffusionProfile(distance,radius){
 if(!Number.isFinite(distance)||distance<0||!(radius>0&&Number.isFinite(radius)))throw Error('Invalid diffusion radius.');
 const r=Math.max(distance,radius*1e-8);
 return (Math.exp(-r/radius)+Math.exp(-r/(3*radius)))/(8*PI*radius*r);
}
export function sampleSSSDisk(normal,radius,rng){
 if(!(radius>0&&Number.isFinite(radius)))throw Error('Invalid diffusion radius.');
 const d=radius*(rng()<.25?1:3),distance=-Math.log1p(-clamp(rng(),0,1-Number.EPSILON))*d,phi=2*PI*rng(),[t,b]=basis(normal);
 return {offset:add(mul(t,distance*Math.cos(phi)),mul(b,distance*Math.sin(phi))),distance,pdf:diffusionProfile(distance,radius)};
}
