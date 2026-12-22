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
