// Original periodic procedural fields. RGB carries pigment modulation,
// microrelief, and a surface oil / polish mask, all in linear units.
export const epidermis=`
vec3 epidermis(vec2 p,float s,float seed,float wrinkles,float pores,float scar){
  float flow=fbm(p,4.,seed,4,.53)-.5;
  float curl=fbm(p,9.,seed+4.,3,.58)-.5;
  vec2 q=p+vec2(.023*flow,.013*curl+.016*flow);
  vec2 line=q+vec2(q.y,-q.x);
  // Crossing skin lines stretch and fade instead of repeating a single cell.
  float transverse=abs(fbm(q*vec2(1.,3.),ceil(s*.5),seed+5.,2,.30)-.5);
  float diagonal=abs(fbm(line*vec2(1.,2.),ceil(s*.5),seed+7.,2,.27)-.5);
  float breaks=fbm(q,s,seed+2.,3,.54);
  float relief=(1.-smoothstep(.005,.103,transverse))*(.25+breaks)
    +(1.-smoothstep(.01,.086,diagonal))*(1.-.52*breaks);
  vec2 fold=q*vec2(1.,5.);
  float valley=abs(fbm(fold,3.,seed+9.,2,.36)-.5);
  float crease=(1.-smoothstep(.002,.066,valley))*smoothstep(.36,.74,flow+.5);
  float foldDepth=wrinkles*(.34*crease+.29*relief);
  // One jittered pore per candidate cell. Vary the aperture and the
  // visibility separately. A shallow annular lip catches grazing light.
  vec2 t=q*s,id=floor(t),f=fract(t);
  vec2 center=.26+.48*vec2(lattice(id,s,seed),lattice(id,s,seed+1.));
  float size=.058+.128*lattice(id,s,seed+3.);
  float radius=length((f-center)*vec2(1.18,.93))/size;
  float cavity=pores*smoothstep(.14,.76,lattice(id,s,seed+6.));
  float pin=(1.-smoothstep(.18,1.,radius))*cavity;
  float lip=(1.-smoothstep(0.,.30,abs(radius-.98)))*cavity;
  float grain=fbm(p,144.,seed+19.,3,.52)-.5;
  float pigment=fbm(q,17.,seed+23.,4,.63)-.5;
  float spot=smoothstep(.71,.86,breaks)*smoothstep(.39,.76,curl+.5);
  // The raised pale center and pinker edges taper together at both ends.
  vec2 d=p-.5;
  float width=1.-smoothstep(.085,.318,abs(d.x));
  float seam=abs(d.y-.37*d.x+.026*flow+.008*curl);
  float healed=scar*width*(1.-smoothstep(.002,.018*width+.003,seam));
  float border=scar*width*(1.-smoothstep(.001,.006,abs(seam-.017*width)));
  return clamp(vec3(.50+.29*pigment+.12*grain-.22*pin-.24*spot-.48*foldDepth+.25*healed-.19*border,
    .63+.076*flow+.135*grain+.07*lip-.24*pin-foldDepth+.17*healed-.075*border,
    .47+.48*curl+.34*grain+.15*pin-.74*foldDepth+.32*healed),0.,1.);
}`;

// A three-band approximation to wavelength-dependent attenuation. The artist
// controls are normalized, not chromophore concentrations. The wider red
// response smooths only the color contribution, preserving specular detail.
export const skinColor=`
vec3 skinColor(vec3 tone,float pigment,float vessels,float melanin,float flush,float diffusion){
  float local=clamp(pigment,0.,1.)-.5;
  float blood=clamp(vessels,0.,1.)-.5;
  vec3 detail=local*(vec3(1.)-diffusion*vec3(.70,.33,.17));
  vec3 opticalDepth=vec3(1.,1.54,2.49)*(2.4*melanin);
  vec3 base=tone*(.049+.951*exp(-opticalDepth));
  vec3 circulation=vec3(.06,-.29,-.20)*flush*(1.+3.2*blood);
  return clamp(base*exp(detail*1.35+circulation),0.,1.);
}`;

export const keeledScales=`
vec3 keeledScales(vec2 p,float s,float seed,float wear){
  float ridges=fbm(p,3.,seed+11.,4,.57)-.5;
  float pigment=fbm(p,6.,seed+8.,4,.59)-.5;
  vec2 q=p+vec2(.044*ridges,.036*pigment);
  // Overlap tapered tips from the row above. Even row count keeps the
  // stagger and the cell colors consistent around the tile.
  vec2 grid=q*vec2(2.*s,s);
  float row=floor(grid.x);
  // The leading tip can uncover the next row's root. Evaluate that
  // root first, then composite the two overhanging rows in depth order.
  vec3 field=vec3(.02,.1,.04);
  float pore=fbm(p,138.,seed+7.,3,.54)-.5;
  for(int i=-1;i<2;i++){
    float x=row-float(i),off=mod(x,2.)*.5;
    float y=floor(grid.y+off);
    vec2 id=vec2(x,mod(y,s));
    float plate=lattice(id,2.*s,seed);
    vec2 d=vec2(grid.x-x,fract(grid.y+off)-.5);
    float keel=abs(d.y+.025*sin(d.x*3.+plate*7.));
    float tip=1.14+.24*plate-.92*pow(keel*2.,1.65);
    float edge=min(.50-keel,tip-d.x);
    float cover=i<0?1.:smoothstep(-.016,.053,edge);
    float rim=1.-smoothstep(.01,.17,edge);
    float spine=(1.-smoothstep(.005,.088,keel))*smoothstep(.06,.55,d.x);
    float chip=wear*rim*smoothstep(.0,.39,pore+.22*ridges);
    float pale=smoothstep(-.20,.19,ridges+.58*pigment);
    float cap=smoothstep(.04,.63,d.x);
    vec3 scale=vec3(.06+.13*plate+.54*pale+.13*spine+.095*pore-.29*rim-.14*chip,
      .34+.22*cap+.18*spine-.10*rim+.07*pore-.07*chip+.17*(1.-2.*keel),
      .38+.29*cap+.17*spine-.39*rim+.37*pore-.42*chip);
    field=mix(field,scale,cover);
  }
  return clamp(field,0.,1.);
}`;
