import * as T from '../vendor/three/build/three.module.js';

const steps=32,segments=96;
const round=x=>Math.round(x*10000)/10000;
const styles={
  Urn:[.21,.22,.31,.38,.39,.33,.19,.15,.2],
  Bottle:[.23,.25,.25,.25,.25,.24,.13,.1,.11],
  Bowl:[.38,.46,.62,.72,.8,.85,.88,.9,.91]
};
export function preset(name){
  const keys=styles[name];
  if(!Array.isArray(keys)) throw Error('Choose a starter profile.');
  const profile=Array.from({length:steps+1},(_,i)=>{
    const a=Math.min(7,Math.floor(i/4)),t=i/4-a;
    return round(keys[a]+(keys[a+1]-keys[a])*t*t*(3-2*t));
  });
  return {version:1,profile,height:name==='Bowl'?14:28,wall:5,flutes:0,color:'#137f80'};
}

export function recipe(input){
  const {version,profile,height,wall,flutes,color}=input??{};
  if(version!==1||!Array.isArray(profile)||profile.length!==steps+1||
     Array.from(profile).some(x=>!Number.isFinite(x)||x<0||x>1.5)||
     !Number.isInteger(height)||height<12||height>60||!Number.isInteger(wall)||wall<2||wall>12||
     !Number.isInteger(flutes)||flutes<0||flutes>16||typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))
    throw Error('Invalid vessel recipe. Use a version 1 profile with 33 radius samples.');
  return {version,profile:[...profile],height,wall,flutes,color};
}

// Infer the backdrop from four corner patches. Reject gaps and handles instead
// of bridging them silently. Radii are fractions of the cropped subject height.
export function trace(data,w,h){
  if(w<16||h<16||data.length!==w*h*4) throw Error('Choose a larger image.');
  const corners=[];
  for(const x of [1,w-2]) for(const y of [1,h-2]){
    const i=(y*w+x)*4;
    corners.push(data.slice(i,i+4));
  }
  const bg=Array.from({length:4},(_,k)=>corners.reduce((n,c)=>n+c[k],0)/4);
  const rows=[];
  for(let y=0;y<h;y++){
    let left=-1,right=-1,count=0;
    for(let x=0;x<w;x++){
      const i=4*(y*w+x);
      if(data[i+3]<96) continue;
      if(bg[3]>96&&Math.hypot(data[i]-bg[0],data[i+1]-bg[1],data[i+2]-bg[2])<65) continue;
      if(left<0) left=x;
      right=x;count++;
    }
    if(count>=3) rows.push({y,width:right-left+1,mid:(left+right)/2,count});
  }
  if(rows.length<16||rows.at(-1).y-rows[0].y+1!==rows.length)
    throw Error('Use one connected silhouette on a plain or transparent background.');
  const center=rows.reduce((s,r)=>s+r.mid,0)/rows.length;
  if(rows.filter(r=>r.count<.85*r.width||Math.abs(r.mid-center)>.08*rows.length).length>rows.length*.08)
    throw Error('Use a centered front silhouette without handles or holes.');
  const profile=Array.from({length:steps+1},(_,i)=>round(rows[Math.round((1-i/steps)*(rows.length-1))].width/(2*rows.length)));
  if(Math.max(...profile)>1.5) throw Error('Subject is over three times as wide as tall.');
  return profile;
}

export function inspect(input){
  const {profile,height,wall,flutes}=recipe(input);
  const issues=[],min=(wall+2)/(height*10*(flutes ? .92 : 1));
  if(Math.min(...profile)<min) issues.push('Narrow section. Widen it or reduce wall thickness.');
  if(profile.some((x,i)=>i>0&&Math.abs(x-profile[i-1])>.22)) issues.push('Abrupt width change. Smooth the profile.');
  if(profile[0]<Math.max(...profile)*.22) issues.push('Small foot. Widen the base for stability.');
  return {issues,min,width:2*Math.max(...profile)*height,height};
}

export function repair(input){
  const spec=recipe(input),p=spec.profile,{min}=inspect(spec);
  const floor=Math.ceil(min*10000)/10000;
  const source=p.slice();
  for(let i=1;i<p.length-1;i++){
    const left=source[i-1],right=source[i+1];
    if(Math.abs(left-right)<.1 && Math.min(Math.abs(source[i]-left),Math.abs(source[i]-right))>.22)
      p[i]=round((left+right)/2);
  }
  for(let i=0;i<p.length;i++) p[i]=Math.max(floor,p[i]);
  p[0]=Math.max(p[0],Math.max(...p)*.23);
  for(let i=1;i<p.length;i++) p[i]=round(Math.max(p[i-1]-.2,Math.min(p[i],p[i-1]+.2)));
  return spec;
}

export function generate(input){
  const spec=recipe(input),{issues}=inspect(spec);
  if(issues.length) throw Error(issues.join(' '));
  const {height,wall,profile,flutes,color}=spec;
  const h=height/100,thickness=wall/1000,base=Math.max(1,Math.ceil(steps*thickness/h));
  const positions=[],colors=[],tri=[];
  const ceramic=new T.Color(color),accent=new T.Color(0xe7b86a);
  function ring(i,inside){
    const start=positions.length/3,t=i/steps;
    for(let j=0;j<segments;j++){
      const angle=j*2*Math.PI/segments;
      const flute=flutes ? .04*(1-Math.cos(angle*flutes))*Math.sin(Math.PI*t) : 0;
      const radius=profile[i]*h*(1-flute)-(inside?thickness:0);
      positions.push(radius*Math.sin(angle),h*t,radius*Math.cos(angle));
      const c=(i===steps||(!inside&&i===2))?accent:ceramic;
      const gain=inside ? .62 : 1;
      colors.push(c.r*gain,c.g*gain,c.b*gain);
      if(start){
        const a=start+j,b=start+(j+1)%segments;
        tri.push(a-segments,b-segments,b,a-segments,b,a);
      }
    }
  }
  for(let i=0;i<=steps;i++) ring(i,false);
  for(let i=steps;i>=base;i--) ring(i,true);
  const bottom=positions.length/3,top=bottom+1,last=bottom-segments;
  positions.push(0,0,0,0,h*base/steps,0);
  colors.push(...ceramic.toArray(),...ceramic.clone().multiplyScalar(.62).toArray());
  for(let j=0;j<segments;j++){
    const next=(j+1)%segments;
    tri.push(bottom,next,j,top,last+j,last+next);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geometry.setIndex(tri);
  geometry.computeVertexNormals();
  const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,roughness:.32}));
  mesh.name='Vessel';
  mesh.userData.scultaLathe=spec;
  return mesh;
}
