// Generator fields use normalized, wrapping texture coordinates. The result
// stays scalar so authors can route it through different color and data ramps.
export const patterns={
  strands:['Fiber bundles',62],plank:['Timber boards',4],blocks:['Beveled blocks',4],
  wood:['Knotted timber',18],brushed:['Brushed metal',36],aggregate:['Aggregate',11],
  fissure:['Veined stone',5],polymer:['Molded plastic',19],grainSkin:['Pebbled leather',22],
  textile:['Woven threads',28],masonry:['Brick courses',6],paper:['Damask paper',5],
  scales:['Overlapping scales',12],oxide:['Oxide islands',6]
};
export const patternCode=`
const float tau=6.28318530718;
float micro(vec2 uv,float seed){return fbm(uv,112.,seed,2,.45)-.5;}
float plank(vec2 p,float s,float seed,float wear){
  vec2 grid=p*vec2(s,1.);
  float board=lattice(vec2(floor(grid.x),0.),s,seed);
  float u=fract(grid.x);
  float ripple=fbm(p,s,seed,3,.38)-.5;
  float line=fbm(vec2(p.x*8.+ripple*.1,p.y),s,seed,2,.4);
  float value=.17+.28*board+.54*line-.13*smoothstep(.34,.71,ripple+.5);
  float cut=1.-smoothstep(.035,.095,u);
  float rim=smoothstep(.87,.99,u);
  return saturate(value+rim*.46-cut*(.41+.19*wear));
}
float blocks(vec2 p,float s,float seed,float wear){
  vec2 q=p*s;
  vec2 uv=fract(q);
  float face=lattice(floor(q),s,seed);
  float grit=fbm(p,s*2.,seed,3,.45);
  float bevel=step(min(uv.x,uv.y),.10)-step(.9,max(uv.x,uv.y));
  return saturate(.22+.56*face+(grit-.5)*wear+.26*bevel);
}
float wood(vec2 uv,float s,float seed,float wear){
  vec2 p=fract(uv);
  float curl=fbm(p,3.,seed,4,.52)-.5;
  float bend=fbm(p*vec2(6,1),4.,seed+3.,3,.55)-.5;
  vec2 center=vec2(lattice(vec2(0),1.,seed+7.),lattice(vec2(0),1.,seed+13.));
  vec2 d=(fract(p-center+.5)-.5)*vec2(1.,.58);
  float r=length(d),knot=1.-smoothstep(.018,.22,r);
  float x=p.x+.064*curl+.02*bend+.12*wear*knot*d.x/(r+.035);
  // An offset slice through growth rings produces cathedral arches. Fade
  // back to straight grain away from the heart to keep the repeat continuous.
  float radius=length(d*vec2(1.,.29));
  float arch=sqrt(d.x*d.x+.003+.009*cos(tau*d.y/.58)+.009);
  float heart=wear*(1.-smoothstep(.06,.255,radius));
  float phase=x*s+1.65*curl+.15*bend;
  float band=mix(cos(tau*phase),cos(tau*(arch*s*1.8+1.42*curl+.34*bend+.16*micro(p,seed))),heart)*.5+.5;
  float late=pow(band,5.);
  float fibers=fbm(vec2(x*45.,p.y*2.),6.,seed+11.,3,.6);
  float grain=.48+.35*curl+.76*(fibers-.5)+.1*band-(.26+.28*heart)*late+.095*micro(p,seed);
  float core=1.-smoothstep(.014,.052,r);
  return saturate(mix(grain,.17+.105*cos(270.*r+curl*7.),core*wear));
}
float brushed(vec2 p,float s,float seed,float wear){
  float streak=fbm(p*vec2(1.,6.),s,seed,3,.52);
  float smudge=fbm(p,4.,seed+13.,4,.52);
  float score=pow(smoothstep(.64,.96,streak),2.);
  return saturate(.45+.54*(streak-.5)+.28*smudge+micro(p,seed)*.22-wear*score*.4);
}
float aggregate(vec2 p,float s,float seed,float wear){
  float mottled=fbm(p,s,seed,5,.62);
  float pits=1.-smoothstep(.04,.19,cellular(p,s*3.,seed+9.));
  float sand=micro(p,seed+4.);
  return saturate(.27+.5*mottled+sand*(.42+.22*wear)-pits*(.17+.5*wear)+.26*(fbm(p,3.,seed,3,.4)-.5));
}
float fissure(vec2 p,float s,float seed,float wear){
  float w=fbm(p,4.,seed,5,.58);
  vec2 q=p+vec2(w,fbm(p,3.,seed+2.,4,.56))*.26;
  float f=abs(fbm(q,s,seed+6.,4,.48)-.48);
  float vein=1.-smoothstep(0.,.028+wear*.05,f);
  return saturate(.39+w*.35+(.22*micro(q,seed))-.38*vein+.07*cos(f*162.));
}
float polymer(vec2 p,float s,float seed,float wear){
  float peel=fbm(p,s,seed,4,.54)-.5;
  return saturate(.5+peel*.33+micro(p,seed+1.)*(.2+wear*.64));
}
float grainSkin(vec2 p,float s,float seed,float wear){
  vec2 q=p+.021*vec2(fbm(p,9.,seed+1.,4,.53),fbm(p,9.,seed+11.,4,.53));
  float d=cellular(q,s,seed);
  float creases=smoothstep(.26,.76,d);
  return saturate(.65-.43*creases+.22*(fbm(p,6.,seed,4,.55)-.5)+micro(p,seed)*(.18+.27*wear));
}
// Interpolate seeded fibers across a bundle. Synchronized ridges make
// a visible comb at small preview sizes, so each width has its own phase.
float lockValue(float u,float count,float seed){
  float pos=u*count,id=floor(pos);
  float a=lattice(vec2(id,0.),count,seed),b=lattice(vec2(id+1.,0.),count,seed);
  return mix(a,b,smoothstep(.04,.96,fract(pos)));
}
float strands(vec2 p,float s,float seed,float wear){
  float sweep=.027*wear*sin(tau*p.y)+.009*sin(2.*tau*p.y+.48);
  float flow=fbm(p*vec2(3.,1.),3.,seed+3.,2,.47)-.5;
  float u=p.x+sweep+wear*.021*flow;
  // Three independently drifting scales of optical depth. Dense, fine
  // fibers carry local variation without locking the pigment to ridge pitch.
  float bundle=lockValue(u,s,seed);
  float strand=lockValue(u+.003*sin(tau*(p.y+flow)),min(256.,s*4.),seed+17.);
  float wisp=lockValue(p.x+sweep*.52+.004*cos(tau*(p.y-flow)),min(256.,3.*s),seed+59.);
  float depth=.45*bundle+1.6*strand+.92*wisp;
  return saturate(exp(-depth)*1.3+.053*flow);
}
float textile(vec2 p,float s,float seed,float wear){
  vec2 q=fract(p)*s*2.;
  vec2 thread=sin(3.14159265*fract(q));
  vec2 fiber=pow(thread,vec2(.62))*(.92+.08*cos(tau*q*3.));
  float over=mod(floor(q.x)+floor(q.y),2.);
  float height=mix(fiber.x,fiber.y,over),under=mix(fiber.y,fiber.x,over);
  return saturate(.1+max(.72*height,.35*under)+micro(p,seed)*.14-wear*.27*fbm(p,5.,seed,3,.55));
}
float masonry(vec2 p,float s,float seed,float wear){
  vec2 q=fract(p)*vec2(s,2.*s);
  q.x+=.5*mod(floor(q.y),2.);
  vec2 d=abs(fract(q)-.5);
  float grit=micro(p,seed);
  float edge=min((.5-d.x)*2.,.5-d.y)+wear*grit*.058;
  float brick=1.-smoothstep(.012,.06,edge);
  float value=lattice(vec2(mod(floor(q.x),s),floor(q.y)),2.*s,seed);
  return saturate(mix(.35+.53*value,.045,brick)+.19*grit);
}
float paper(vec2 p,float s,float seed,float wear){
  vec2 q=fract(p)*s;
  vec2 v=abs(fract(q)-.5);
  float stem=abs(v.x-.2+.14*cos(tau*v.y));
  float leaf=length((v-vec2(.19,.26))*vec2(1.,.58));
  float ink=(1.-smoothstep(.009,.024,stem))+.7*(1.-smoothstep(.059,.081,leaf));
  float age=fbm(p,4.,seed,5,.55);
  return saturate(.81-.6*ink-.58*wear*age+.15*micro(p,seed));
}
float scales(vec2 p,float s,float seed,float wear){
  vec2 q=fract(p)*s*vec2(1.,2.);
  q.x+=.5*mod(floor(q.y),2.);
  float d=abs(fract(q.x)-.5);
  float ridge=fract(q.y+.44*cos(3.14159265*d));
  float hump=sin(3.14159265*ridge)*(.5+.5*cos(3.14159265*d));
  return saturate(.15+.61*hump+.21*fbm(p,s,seed,3,.52)+wear*.31*micro(p,seed));
}
float oxide(vec2 p,float s,float seed,float wear){
  float patches=fbm(p,s,seed,6,.64)+.135*micro(p,seed+7.);
  return smoothstep(.64-.36*wear,.74-.36*wear,patches);
}`;

// Registered, linear three-channel signals. Adjacent split nodes can share
// one scale, warp, seed and wear while shaping three distinct responses.
// Only the selected functions are included in a compiled WebGL program.
export const materialFields={
  combedLocks:['Combed locks',58,`
float filament(float u,float count,float seed){
  float t=u*count;
  vec2 k=vec2(floor(t),0.);
  float a=lattice(k,count,seed),b=lattice(k+vec2(1.,0.),count,seed);
  return mix(a,b,smoothstep(.06,.94,fract(t)));
}
vec3 fiberSample(vec2 p,float s,float seed,float wear){
  float turn=6.2831853*p.y;
  float drift=fbm(p*vec2(4.,1.),3.,seed+3.,2,.41)-.5;
  float bend=wear*(.021*sin(turn)+.015*drift)+.004*cos(2.*turn);
  float u=p.x+bend;
  // A clump bends the individual fibers without painting a dark stripe.
  float bundle=filament(u,s,seed)-.5;
  float fine=u+.0018*bundle+.0016*sin(turn+drift*5.);
  float n=4.*s;
  float strand=filament(fine,n,seed+17.);
  // Remove slow drift in the optical density of neighboring fibers.
  float neighbor=.5*(filament(fine-1./n,n,seed+17.)+filament(fine+1./n,n,seed+17.));
  float flyaway=filament(p.x+.56*bend+.003*sin(turn*2.+drift),3.*s,seed+31.)-.5;
  float depth=1.02*(strand-neighbor)+.55*flyaway+.14*bundle;
  float cuticle=fbm(p*vec2(12.,1.),9.,seed+27.,3,.57)-.5;
  return vec3(.28*exp(-1.56*depth)+.056*cuticle,
    .47+.43*(strand-.5)+.32*flyaway+.14*bundle+.18*cuticle,
    .63-.33*depth+.18*cuticle-.14*wear);
}
vec3 combedLocks(vec2 p,float s,float seed,float wear){
  // Average linear light across narrow fibers before quantizing an image.
  if(resolution>=8.*s)return fiberSample(p,s,seed,wear);
  vec2 dx=vec2(.25/resolution,0.);
  return .5*(fiberSample(p-dx,s,seed,wear)+fiberSample(p+dx,s,seed,wear));
}`],
  slicedOak:['Sliced oak',43,`
vec3 slicedOak(vec2 p,float s,float seed,float wear){
  // A varying radial cut through a log. Uneven growth and earlywood
  // capillaries travel with the grain rather than across the fibers.
  float bend=fbm(p*vec2(3,1),3.,seed,4,.52)-.5;
  float fiber=p.x+.060*bend+.008*(fbm(p*vec2(15,1),6.,seed+5.,3,.47)-.5);
  float heart=fract(fiber-.08*sin(seed))-.5;
  float depth=.029+.025*sin(6.2831853*p.y)+.022*(fbm(p,3.,seed+9.,3,.53)-.5);
  float curvature=1.-smoothstep(.048,.18,abs(heart));
  float cut=mix(abs(heart),sqrt(heart*heart+depth*depth*3.),curvature);
  float phase=cut*s+1.62*fbm(vec2(fiber*4.,p.y),4.,seed+2.,4,.43)+.43*fbm(vec2(fiber*14.,p.y),7.,seed+24.,3,.62);
  float annual=smoothstep(.27,.99,cos(6.2831853*phase));
  float vessel=fbm(vec2(fiber*37.,p.y),7.,seed+6.,3,.58);
  float pores=smoothstep(.49,.81,vessel)*(.43+.57*annual);
  float grain=fbm(vec2(fiber*19.,p.y),5.,seed+13.,3,.61)-.5;
  float fleck=fbm(p,123.,seed,2,.53)-.5;
  float shade=.51+.25*bend+.94*grain-(.13+.17*wear)*annual-.37*pores+.47*fleck;
  float relief=.52+.22*grain-.07*annual-.21*pores+.32*fleck;
  return vec3(shade,relief,.32+wear*(.27*annual+.47*pores)+.58*fleck-.32*grain);
}`],
  raisedPlate:['Pressed steel tread',7,`
vec3 raisedPlate(vec2 p,float s,float seed,float wear){
  vec2 cell=p*(2.*s);
  vec2 d=fract(cell)-.5;
  float parity=mod(floor(cell.x)+floor(cell.y),2.);
  d.x*=1.-2.*parity;
  vec2 q=vec2(d.x+d.y,d.x-d.y)*.70710678;
  // Rolled lozenges with tapered ends and an oxidized shoulder.
  float bevel=length(vec2(1.95*q.x,8.4*q.y))+.29*abs(q.x);
  float grit=fbm(p,122.,seed,3,.61)-.5;
  float hill=1.-smoothstep(.13,1.14,bevel+.11*grit);
  float rim=1.-smoothstep(.04,.28,abs(bevel-.93));
  float tint=fbm(p,4.,seed+9.,5,.57)-.5;
  float rust=fbm(p,11.,seed+7.,5,.64)+grit*.2;
  float oxide=smoothstep(.62-.28*wear,.83-.28*wear,rust);
  float pits=smoothstep(.67,.9,fbm(p,52.,seed+4.,4,.51)+.32*grit);
  float polish=saturate(.39+.72*hill+.55*tint+.43*grit-.29*oxide-.12*pits);
  return vec3(.60+.72*tint+.61*grit-.34*oxide-.25*rim-.26*hill-.38*pits,
    .15+.8*hill+.13*grit+.085*oxide-.10*pits,polish);
}`],
  shuttered:['Board-formed concrete',4,`
vec3 shuttered(vec2 p,float s,float seed,float wear){
  float x=p.x*s;
  float grit=fbm(p,112.,seed,3,.68)-.5;
  float boardTone=fbm(p*vec2(4,1),3.,seed+8.,5,.61)-.5;
  float joist=lattice(vec2(floor(x),0),s,seed+1.)-.5;
  float d=abs(fract(x+.5+.002*grit)-.5);
  float cut=1.-smoothstep(.002,.017,d);
  float lip=1.-smoothstep(.005,.10,abs(d-.03));
  float stain=fbm(p,6.,seed+11.,4,.57);
  float bubbles=cellular(p,59.,seed+4.);
  float radius=max(.001,.24*wear+.31*(stain-.55)+.28*grit);
  float holes=1.-smoothstep(.07*radius,radius+.002,bubbles);
  float grit2=fbm(p,217.,seed+1.,2,.6)-.5;
  float panel=.42+.49*joist+.77*boardTone+.44*(stain-.5);
  return vec3(panel+.28*grit+.44*grit2-.37*holes-.22*cut+.07*lip,
    .57+.18*grit+.12*grit2-.32*cut-.43*holes+.025*lip,
    .49+.35*boardTone-.27*grit+.25*holes+.1*lip);
}`],
  calcite:['Honed stone tile',3,`
vec3 calcite(vec2 p,float s,float seed,float wear){
  vec2 grid=p*vec2(s,s+mod(s,2.));
  grid.x+=floor(grid.y)*.5;
  float slab=lattice(vec2(mod(floor(grid.x),s),floor(grid.y)),2.*s,seed)-.5;
  vec2 d=.5-abs(fract(grid)-.5);
  float joint=1.-smoothstep(.001,.015,min(d.x,d.y));
  float mist=fbm(p,7.,seed+17.,5,.61)-.5;
  float warp=fbm(p,5.,seed+8.,5,.58);
  vec2 q=p+vec2(warp,mist)*.15;
  float vein=abs(fbm(q,12.,seed,4,.62)-.48);
  float mineral=(1.-smoothstep(.004,.042,vein))*smoothstep(.38,.70,warp);
  float grit=fbm(p,123.,seed,3,.6)-.5;
  float fleck=smoothstep(.62,.91,fbm(q,68.,seed+20.,3,.6));
  return vec3(.49+.23*slab+.47*mist+.21*grit-.41*joint-wear*(.45*mineral+.53*fleck),
    .55-.47*joint+.064*grit-.14*fleck,.5+.15*mist+.46*joint+.28*fleck+.27*mineral);
}`],
  moldedABS:['Polished polymer',24,`
vec3 moldedABS(vec2 p,float s,float seed,float wear){
  float peel=fbm(p,s,seed,3,.62)-.5;
  float dust=fbm(p,117.,seed+4.,3,.56)-.5;
  float brush=fbm(p*vec2(23.,1.),7.,seed+1.,3,.65);
  vec2 d=fract(p*5.)-.5;
  float a=6.2831853*lattice(floor(p*5.),5.,seed+12.);
  vec2 axis=vec2(cos(a),sin(a));
  float distanceToLine=abs(dot(d,axis)+.002*peel);
  float score=(1.-smoothstep(.0002,.004,distanceToLine))*(1.-smoothstep(.05,.44,length(d)));
  float abrasion=wear*(pow(brush,5.)+score);
  return vec3(.092+.13*peel+.19*dust+abrasion,
    .49+.18*peel+.18*dust-.27*score,.36+.61*peel+.55*dust+.39*abrasion);
}`],
  hideGrain:['Tanned hide',48,`
vec3 hideGrain(vec2 p,float s,float seed,float wear){
  // Fine anisotropic follicles in softly folded, stretched skin.
  float fold=fbm(p,5.,seed+1.,4,.53)-.5;
  vec2 q=p+.011*vec2(fold,fbm(p,8.,seed+8.,4,.57));
  q.x+=.031*sin(6.2831853*p.y);
  // Distance to both neighboring follicle centers bounds the thin,
  // branching crease between grains. Avoid a field of identical pits.
  vec2 t=fract(q*vec2(3.,1.))*s;
  float near1=4.,near2=4.;
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
    vec2 k=floor(t)+vec2(i,j);
    vec2 delta=k+vec2(lattice(k,s,seed),lattice(k,s,seed+1.))-t;
    float dd=dot(delta,delta);
    near2=min(near2,max(near1,dd));
    near1=min(near1,dd);
  }
  float pore=1.-smoothstep(.03,.34,sqrt(near1));
  float ridge=smoothstep(.006,.46,sqrt(near2)-sqrt(near1));
  float grit=fbm(p,142.,seed,3,.49)-.5;
  float stretch=fbm(p*vec2(4.,1.),8.,seed+9.,3,.63)-.5;
  float pigment=.61+.22*fold+.35*stretch+.35*grit-.05*pore-.26*ridge;
  return vec3(pigment,.29-.12*pore+.44*ridge+.18*grit+.21*stretch,
    .46+.47*grit-.09*pore+.48*ridge-wear*(.19+.64*stretch));
}`]
};
