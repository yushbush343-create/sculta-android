// Skin, eye, mouth, brow, hair and cloth textures for generated people, mixed on the device from neutral CC0 maps
// (human/tex, baked by scripts/bake-human.py). The pixel functions are plain arrays in and out, so they run in tests too.
import {BASE_LAYER,EYE_REACH,IRIS,buildOf} from './human.mjs';
import {hexToLinearRgb,skinMaterial} from './character-materials.mjs';

// Stored detail is a multiple of the base colour from 0 to 2 with gamma 2.2. This byte means "unchanged".
export const DETAIL=186;
const times=Float32Array.from({length:256},(_,v)=>2*(v/255)**2.2/(2*(DETAIL/255)**2.2));
const linear=Float32Array.from({length:256},(_,v)=>v/255<=.04045?v/255/12.92:((v/255+.055)/1.055)**2.4);
const encoded=Uint8Array.from({length:4097},(_,i)=>{const c=i/4096;return Math.round(255*(c<=.0031308?c*12.92:1.055*c**(1/2.4)-.055));});
const byte=c=>encoded[c<=0?0:c>=1?4096:Math.round(c*4096)];
const clamp=(v,lo=0,hi=1)=>v<lo?lo:v>hi?hi:v,mix=(a,b,t)=>a+(b-a)*t,ease=(a,b,v)=>{const t=clamp((v-a)/(b-a));return t*t*(3-2*t);};
const luma=(r,g,b)=>.2126*r+.7152*g+.0722*b;
const colour=(value,label)=>{if(!/^#[0-9a-f]{6}$/i.test(value??'')) throw new RangeError(`${label} must be a #rrggbb color.`);return hexToLinearRgb(value);};
const share=(value,label)=>{if(value===undefined) return 0;if(!Number.isFinite(value)||value<0||value>1) throw new RangeError(`${label} must be from 0 to 1.`);return value;};
const hash=(x,y,s)=>{let h=Math.imul(x,374761393)+Math.imul(y,668265263)+Math.imul(s,2147483647)|0;h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967296;};
function noise(x,y,s){
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,a=u*u*(3-2*u),b=v*v*(3-2*v);
  return mix(mix(hash(i,j,s),hash(i+1,j,s),a),mix(hash(i,j+1,s),hash(i+1,j+1,s),a),b);
}

// maps: ratios and heights for young man, young woman, old man, old woman; area (R base layer, G lips, B nails);
// zoneA (R shade, G flush, B palms); zoneB (R scalp, G beard, B joint creases); zoneC (R soles, G eye sockets, B the smaller base layer worn under clothes). All size x size RGBA.
// The largest red value within r texels, one direction after the other. Running maxima from both ends of each block of
// 2r+1 give every window in two reads, so the reach costs nothing (van Herk).
function widen(src,size,r){
  const n=size*size,a=new Uint8Array(n),out=new Uint8Array(n),m=size+2*r,line=new Uint8Array(m),ahead=line.slice(),back=line.slice(),w=2*r+1;
  for(let i=0;i<n;i++) a[i]=src[4*i];
  for(const [from,to,step,next] of [[a,a,1,size],[a,out,size,1]]) for(let l=0;l<size;l++){
    for(let i=0;i<size;i++) line[r+i]=from[l*next+i*step];
    for(let i=0;i<m;i++) ahead[i]=i%w?Math.max(ahead[i-1],line[i]):line[i];
    for(let i=m-1;i>=0;i--) back[i]=i<m-1&&(i+1)%w?Math.max(back[i+1],line[i]):line[i];
    for(let i=0;i<size;i++) to[l*next+i*step]=Math.max(back[i],ahead[i+2*r]);
  }
  return out;
}

export function skinPixels({ratios,heights,area,zoneA,zoneB,zoneC,size},o={}){
  const tone=colour(o.tone,'Skin color'),cloth=colour(o.baseLayer??BASE_LAYER,'Base layer color'),hair=colour(o.hairColor??'#2b211a','Hair color'),lip=colour(o.lipTint??'#ffffff','Lip tint'),palm=colour(o.palmTint??'#ffffff','Palm tint'),sole=colour(o.soleTint??'#ffffff','Sole tint'),polish=o.nailTint?colour(o.nailTint,'Nail color'):null;
  const [age,scalp,stubble,blush,freckles,grime,tired,pores,wrinkles,oil]=['age','scalp','stubble','blush','freckles','grime','tired','pores','wrinkles','oil'].map(k=>share(o[k]??({pores:.5,oil:.35}[k]),k));
  const f=clamp(o.figure??0),lines=Math.max(age,wrinkles),light=ease(.02,.45,luma(...tone)),chroma=mix(.3,.62,light),seed=o.seed??1;
  const w=[(1-f)*(1-age),f*(1-age),(1-f)*age,f*age],hw=[(1-f)*(1-lines),f*(1-lines),(1-f)*lines,f*lines];
  const n=size*size,color=new Uint8ClampedArray(n*4),normal=new Uint8ClampedArray(n*4),rough=new Uint8ClampedArray(n*4),height=new Float32Array(n),fine=512/size;
  const shaved=widen(zoneB,size,Math.round(size/30)),knee=Math.max(.7,...tone),lipBase=[.80,.52,.50].map((v,c)=>mix(1,v,mix(.5,1,light))*lip[c]),under=tint=>tone.map((v,c)=>mix(v,[.62,.36,.27][c],.45*(1-light))*tint[c]),palmBase=under(palm),soleBase=under(sole),plainLip=lip.every(v=>v===1);
  for(let i=0,q=0;i<n;i++,q+=4){
    const x=i%size*fine,y=Math.floor(i/size)*fine,layer=o.dressed?zoneC[q+2]/255:area[q]/255,lips=area[q+1]/255,nail=area[q+2]/255,shade=zoneA[q]/255,flush=zoneA[q+1]/255,hand=zoneA[q+2]/255,crown=zoneB[q]/255,bare=shaved[i]/255,beard=zoneB[q+1]/255,crease=zoneB[q+2]/255,foot=zoneC[q]/255,socket=zoneC[q+1]/255;
    let r=0,g=0,b=0,h=0;
    for(let k=0;k<4;k++){
      if(w[k]){r+=w[k]*times[ratios[k][q]];g+=w[k]*times[ratios[k][q+1]];b+=w[k]*times[ratios[k][q+2]];}
      if(hw[k]) h+=hw[k]*(heights[k][q]/255-.502);
    }
    const y0=luma(r,g,b);
    r=mix(y0,r,chroma);g=mix(y0,g,chroma);b=mix(y0,b,chroma);
    // The source maps carry a shaved scalp, reaching a little past ours (behind the ears, the nape). Flatten its colour and
    // relief over that wider area; only ours is shaded in the wearer's own hair colour.
    if(bare){r=mix(r,1,bare*.92);g=mix(g,1,bare*.92);b=mix(b,1,bare*.92);h*=1-bare;}
    let cr=r*mix(mix(tone[0],palmBase[0],hand),soleBase[0],foot),cg=g*mix(mix(tone[1],palmBase[1],hand),soleBase[1],foot),cb=b*mix(mix(tone[2],palmBase[2],hand),soleBase[2],foot);
    if(lips){const t=lips*(plainLip?.45:.9),v=plainLip?y0:mix(1,y0,.6);cr=mix(cr,tone[0]*lipBase[0]*v,t);cg=mix(cg,tone[1]*lipBase[1]*v,t);cb=mix(cb,tone[2]*lipBase[2]*v,t);}
    if(nail){cr=mix(cr,polish?polish[0]:mix(cr,.62,.25),nail);cg=mix(cg,polish?polish[1]:mix(cg,.40,.22),nail);cb=mix(cb,polish?polish[2]:mix(cb,.34,.22),nail);}
    if(tired){const t=socket*tired;cr*=1-t*.42;cg*=1-t*.55;cb*=1-t*.42;}
    const warm=flush*(.25+blush)*(1-.4*(1-light));cr*=1-warm*.06;cg*=1-warm*.34;cb*=1-warm*.28;
    cr*=1-crease*.10;cg*=1-crease*.20;cb*=1-crease*.20;
    const grain=hash(x*2|0,y*2|0,seed);
    if(freckles&&!lips){const s=noise(x*.42,y*.42,seed+5)*.6+noise(x*.9,y*.9,seed+6)*.4,t=ease(.70-.10*freckles,.80-.08*freckles,s)*freckles*(.35+.65*Math.max(flush,1-shade)*(1-crown));cr*=1-t*.32;cg*=1-t*.46;cb*=1-t*.52;}
    const strands=noise(x*1.7,y*.7,seed+9)*.55+grain*.45,buzz=clamp(crown*scalp*(.45+.9*strands)),stub=clamp(beard*stubble*(.25+.75*ease(.35,.75,strands)));
    const dark=Math.max(buzz*.86,stub*.62);
    if(dark){cr=mix(cr,hair[0]*.55,dark);cg=mix(cg,hair[1]*.55,dark);cb=mix(cb,hair[2]*.55,dark);}
    if(grime){const s=noise(x*.03,y*.03,seed+1)*.5+noise(x*.11,y*.11,seed+2)*.3+noise(x*.4,y*.4,seed+3)*.2,t=ease(.62-.35*grime,.86-.2*grime,s+shade*.25)*grime*.75;cr=mix(cr,.045,t);cg=mix(cg,.034,t);cb=mix(cb,.024,t);}
    // Enclosed skin, such as the mouth and eye sockets, falls to near black.
    const inside=1-.85*ease(.86,.97,shade),dim=Math.min(.55,shade)*.75*(1-lips*.6);cr*=inside*(1-dim*.42);cg*=inside*(1-dim*.58);cb*=inside*(1-dim*.62);
    // Highlights in the detail roll off with their hue. Clipping one channel would turn fair skin green.
    const top=Math.max(cr,cg,cb);
    if(top>knee){const k=(knee+(1-knee)*(1-Math.exp((knee-top)/(1-knee))))/top;cr*=k;cg*=k;cb*=k;}
    const weave=.93+.07*((x*2&1)^(y*2&1))+.05*(grain-.5),cover=layer,fold=1-shade*.5;
    cr=mix(cr,cloth[0]*weave*fold,cover);cg=mix(cg,cloth[1]*weave*fold,cover);cb=mix(cb,cloth[2]*weave*fold,cover);
    color[q]=byte(cr);color[q+1]=byte(cg);color[q+2]=byte(cb);color[q+3]=255;
    height[i]=(h*(.45+pores*1.1)+buzz*.05*strands-crease*.02*noise(x*.8,y*.8,seed+4))*(1-cover)+cover*(.03*(weave-.93)/.07+.12);
    // Oilier forehead, nose and lips, dry hands and cloth.
    const wet=lips*.30+flush*.10+nail*.28+(1-inside)*.5,dry=(hand+foot)*.08+crease*.06+stub*.08+buzz*.12+grime*.1;
    const rr=clamp(mix(.64-.24*oil-wet*.6+dry+(.5-grain)*.05-h*.25,.9,cover),.12,1);
    rough[q]=255;rough[q+1]=Math.round(rr*255);rough[q+2]=0;rough[q+3]=255;
  }
  // Slope of the height, with X to the right and Y up.
  const slope=size/512*.5;
  for(let j=0;j<size;j++) for(let i=0;i<size;i++){
    const q=4*(j*size+i),l=height[j*size+Math.max(0,i-1)],r=height[j*size+Math.min(size-1,i+1)],u=height[Math.max(0,j-1)*size+i],d=height[Math.min(size-1,j+1)*size+i];
    const x=(l-r)*slope,y=(d-u)*slope,k=1/Math.sqrt(x*x+y*y+1);
    normal[q]=Math.round(127.5+127.5*x*k);normal[q+1]=Math.round(127.5+127.5*y*k);normal[q+2]=Math.round(127.5+127.5*k);normal[q+3]=255;
  }
  return {color,normal,rough};
}

// src: a photographed eye filling its square, iris edge at 0.4 of the radius and pupil edge at 0.12.
export function eyePixels(src,{iris,pupil=.32,white='#f4efe9',redness=.2,size=256}={}){
  const tint=colour(iris,'Iris color'),pale=colour(white,'Eye white'),color=new Uint8ClampedArray(size*size*4),{data,size:n}=src;
  if(!Number.isFinite(pupil)||pupil<.1||pupil>.8) throw new RangeError('Pupil must be from 0.1 to 0.8.');
  const read=(r,cx,cy)=>{const px=clamp(Math.round((.5+cx*r*.5)*n-.5),0,n-1),py=clamp(Math.round((.5+cy*r*.5)*n-.5),0,n-1),k=4*(py*n+px);return [linear[data[k]],linear[data[k+1]],linear[data[k+2]]];};
  let mean=0,count=0;for(let a=0;a<64;a++) for(const r of [.18,.24,.3,.36]){mean+=luma(...read(r,Math.cos(a/64*6.283),Math.sin(a/64*6.283)));count++;}
  mean=Math.max(.01,mean/count);
  for(let j=0;j<size;j++) for(let i=0;i<size;i++){
    const x=(i+.5)/size*2-1,y=(j+.5)/size*2-1,rho=Math.hypot(x,y)||1e-6,angle=rho*EYE_REACH,cx=x/rho,cy=y/rho,q=4*(j*size+i),edge=IRIS*pupil,soft=1.6/size*EYE_REACH;
    const s=read(angle<IRIS?mix(.13,.39,clamp((angle-edge)/(IRIS-edge))):mix(.42,.94,clamp((angle-IRIS)/(EYE_REACH*.95-IRIS))),cx,cy);
    const detail=(luma(...s)/mean)**1.15,t=clamp((angle-edge)/(IRIS-edge)),ring=1-.62*ease(.72,1,t),glow=1+.35*(1-ease(0,.45,t));
    const colored=tint.map(v=>clamp(v*.95*detail*ring*glow+.003)),veins=clamp((s[0]-s[1])*3.2)*redness*ease(IRIS,1.1,angle);
    const lid=1-.38*ease(.05,.42,-y)-.12*ease(.12,.45,y); // the lids shade the eyeball
    const eyeWhite=pale.map((v,c)=>v*.86*(1-.30*ease(.75,1.5,angle))*(c?1-veins*.7:1)*mix(1,luma(...s)/.62,.35));
    const inIris=1-ease(IRIS-soft,IRIS+soft*1.6,angle),black=1-ease(edge-soft,edge+soft,angle);
    for(let c=0;c<3;c++) color[q+c]=byte(mix(mix(eyeWhite[c],colored[c],inIris)*lid,.0025,black));
    color[q+3]=255;
  }
  return color;
}

// One colour per point, for characters without pictures.
export function pointColors(bytes,tint){
  const rgb=tint?colour(tint,'Color'):null;
  return Float32Array.from(bytes,(v,i)=>Math.min(1,rgb?rgb[i%3]*times[v]:linear[v]));
}
// Grey detail times any colour. Transparency stays.
export function tintPixels(data,tint,label='Color'){
  const rgb=colour(tint,label),out=new Uint8ClampedArray(data.length);
  for(let q=0;q<data.length;q+=4){const k=times[data[q]];out[q]=byte(rgb[0]*k);out[q+1]=byte(rgb[1]*k);out[q+2]=byte(rgb[2]*k);out[q+3]=data[q+3];}
  return out;
}
// One value from a square of 2r+1, taken across and then down, with the edge repeated.
function square(src,width,height,r,pick){
  let from=src;
  for(const [lines,length,next,step] of [[height,width,width,1],[width,height,1,width]]){
    const to=new Float32Array(from.length),line=new Float32Array(length+2*r);
    for(let l=0;l<lines;l++){
      const at=l*next,last=at+(length-1)*step;line.fill(from[at],0,r);line.fill(from[last],r+length);
      for(let i=0;i<length;i++) line[r+i]=from[at+i*step];
      pick(line,to,l*next,step,length,2*r+1);
    }
    from=to;
  }
  return from;
}
const mean=(line,to,at,step,length,w)=>{let sum=0;for(let i=0;i<w-1;i++) sum+=line[i];for(let i=0;i<length;i++){sum+=line[i+w-1];to[at+i*step]=sum/w;sum-=line[i];}};
const least=(line,to,at,step,length,w)=>{for(let i=0;i<length;i++){let v=line[i];for(let k=1;k<w&&v>0;k++) if(line[i+k]<v) v=line[i+k];to[at+i*step]=v;}};
const most=(line,to,at,step,length,w)=>{for(let i=0;i<length;i++){let v=line[i];for(let k=1;k<w&&v<255;k++) if(line[i+k]>v) v=line[i+k];to[at+i*step]=v;}};
// The photographed hairstyles keep single wisps and the light of the studio. The alpha test turns the first into ragged
// pixels at the hairline, and light hair shows the second as patches of dirt.
export function evenHair(data,width){
  const height=data.length/4/width,out=new Uint8ClampedArray(data),r=Math.max(1,Math.round(Math.max(width,height)/256));
  const alpha=new Float32Array(width*height),lit=alpha.slice(),tones=new Uint32Array(256);let kept=0;
  for(let i=0;i<alpha.length;i++){alpha[i]=data[4*i+3];lit[i]=data[4*i]*alpha[i];if(alpha[i]>=89){tones[data[4*i]]++;kept++;}}
  let median=0;for(let seen=tones[0];seen<kept/2;) seen+=tones[++median];
  // Shrinking and growing again drops what is thinner than the square and never paints where there was no hair.
  const open=square(square(alpha,width,height,r,least),width,height,r,most);
  const soft=map=>square(square(map,width,height,8*r,mean),width,height,8*r,mean),wide=soft(alpha),shade=soft(lit);
  for(let i=0,q=0;i<alpha.length;i++,q+=4){
    const low=wide[i]>.5?shade[i]/wide[i]:median;
    // Single dark strands stay under the usual brightness, too narrow for the wide average to lift.
    const v=data[q]+.8*Math.max(0,median-low),least=.75*median;
    out[q]=out[q+1]=out[q+2]=v<least?least-.35*(least-v):v;
    out[q+3]=open[i];
  }
  return out;
}
// Brows on the left half in the hair colour, lashes on the right half.
export function facePixels({brow,lash,size},{hairColor='#2b211a',lashColor='#0b0908'}={}){
  const color=new Uint8ClampedArray(size*size*8),tints=[colour(hairColor,'Brow color').map(v=>v*.62),colour(lashColor,'Lash color')];
  for(let j=0;j<size;j++) for(let i=0;i<2*size;i++){const right=i>=size,q=4*(j*2*size+i),s=4*(j*size+i%size);for(let c=0;c<3;c++) color[q+c]=byte(tints[+right][c]);color[q+3]=(right?lash:brow)[s];}
  return {color};
}
// teeth: 0 white, 1 stained. Gums and tongue are the red parts of the sheet.
export function mouthPixels(data,{teeth=.2,gums='#ffffff'}={}){
  const stain=share(teeth,'Teeth stain'),tint=colour(gums,'Gum tint'),out=new Uint8ClampedArray(data.length);
  for(let q=0;q<data.length;q+=4){
    const r=linear[data[q]],g=linear[data[q+1]],b=linear[data[q+2]],red=ease(.06,.2,r-g),y=luma(r,g,b),hue=[1,mix(.98,.80,stain),mix(.93,.52,stain)];
    [r,g,b].forEach((v,c)=>{out[q+c]=byte(mix(y*1.12*(1-.25*stain)*hue[c],v*tint[c]*(c?.9:1),red));});out[q+3]=255;
  }
  return out;
}

// ---- in the browser ----
async function picture(name,size,height=size){
  const response=await fetch(new URL(`../human/tex/${name}.webp`,import.meta.url));
  if(!response.ok) throw Error(`The human texture ${name} could not be loaded.`);
  const bitmap=await createImageBitmap(new Blob([await response.arrayBuffer()],{type:'image/webp'}),{premultiplyAlpha:'none',colorSpaceConversion:'none'});
  const w=size??bitmap.width,h=size?height:bitmap.height,canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,0,0,w,h);bitmap.close();
  return ctx.getImageData(0,0,w,h);
}
function paper(data,width,height=data.length/4/width){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  canvas.getContext('2d').putImageData(new ImageData(data,width,height),0,0);
  return canvas;
}
const rows=(image,from,count)=>image.data.subarray(4*image.width*from,4*image.width*(from+count));

// Skin under grown hair is shaded like its roots, so gaps between cards do not shine.
const rootShade=({skin,hair,groom:g={}})=>({...(hair?.id==='strands'?{scalp:Math.max(skin?.scalp??0,.35+.6*(g.density??.7))}:{}),...(g.beard?{stubble:Math.max(skin?.stubble??0,g.beard)}:{})});

// Canvases for every mapped part of a character: {map, normal, rough} by mesh name. All pictures load at once, so a slow
// screen cannot stretch the wait by drawing between them.
export async function humanTextures(spec,parts){
  const size=spec.surface,out={},hairColor=spec.hair?.color??'#6f583e';
  if(!size) return out;
  const build=buildOf(spec),names=['skin-m','skin-f','skin-mo','skin-fo'],ages=build.age||spec.skin?.wrinkles?names:names.slice(0,2);
  const brow=spec.brow?.id??'brow-1',lash=spec.lash?.id??'lash-1',mapped=parts.filter(p=>p.texture);
  const wanted=[...ages.flatMap(n=>[[n,size],[n+'-h',size]]),['skin-area',size],['skin-zone',size,size*3],['eye',512],['mouth'],[brow,256],[lash,256],
    ...mapped.flatMap(({texture:t})=>[[t.id],...(t.normal?[[t.id+'-n']]:[])])];
  const got=new Map(await Promise.all(wanted.map(async([name,...at])=>[name,await picture(name,...at)])));
  const pixels=name=>got.get(name)?.data??null,zones=got.get('skin-zone'),child=spec.bodyType==='child';
  const skin=skinPixels({ratios:names.map(pixels),heights:names.map(n=>pixels(n+'-h')),area:pixels('skin-area'),zoneA:rows(zones,0,size),zoneB:rows(zones,size,size),zoneC:rows(zones,2*size,size),size},
    {tone:spec.skinColor??skinMaterial({tone:spec.skinTone}).color,figure:child?.5:(build.figure+1)/2,age:build.age,hairColor,baseLayer:spec.baseLayer,lipTint:spec.lipTint,palmTint:spec.palmTint,soleTint:spec.soleTint,seed:spec.hair?.seed??1,dressed:parts.some(p=>['top','dress'].includes(p.kind)&&!p.item.damage),...spec.skin,...(child?{stubble:0}:{}),...rootShade(spec)});
  out.Body={map:paper(skin.color,size),normal:paper(skin.normal,size),rough:paper(skin.rough,size)};
  out.Eyes={map:paper(eyePixels({data:pixels('eye'),size:512},{iris:spec.irisColor,...spec.eye,size:256}),256)};
  out.Teeth={map:paper(mouthPixels(pixels('mouth'),spec.mouth),1024)};
  out.Lashes={map:paper(facePixels({brow:pixels(brow),lash:pixels(lash),size:256},{hairColor:spec.brow?.color??hairColor}).color,512)};
  for(const {name,texture:t} of mapped){
    const sheet=got.get(t.id),{width}=sheet,data=name==='Hair'&&t.id!=='hair-strands'?evenHair(sheet.data,width):sheet.data,map=t.tint?tintPixels(data,t.tint):data,normal=got.get(t.id+'-n');
    out[name]={map:paper(t.finish?t.finish(map,width):map,width),...(normal?{normal:paper(normal.data,normal.width)}:{})};
  }
  return out;
}
