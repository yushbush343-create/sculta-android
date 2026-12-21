import {faceDepth} from './character-face-geometry.mjs';

// A real mouth behind the connected lips: a dark cavity, two rows of teeth, gums and a tongue.
// Everything that belongs to the lower jaw sits below LOWER so the jaw shapes can move it as one piece.
export const LOWER=-.0105;
// The tongue's color doubles as its tag: it drops less than the teeth when the jaw opens.
export const TONGUE=[.5,.125,.125];

export function buildMouthInterior(body,indices,[mx,my,mz],headH,face){
  const h=headH,open=.065*(1+.26*(face.mouthWidth??0)),cavity={positions:[],indices:[]},oral={positions:[],indices:[],colors:[]};
  // The row follows whichever is deeper, the curve of the face or a dental arch.
  const front=(x,y=0)=>{const z=faceDepth(body,indices,mx+x*h,my+y*h);return Number.isFinite(z)?z:mz;};
  const arch=x=>Math.min(front(x),front(0)-(x/open)**2*.02*h,...[-.03,.02].map(y=>front(x,y)))-.013*h;
  const push=(out,x,y,z,color)=>{out.positions.push(mx+x*h,my+y*h,z);if(color)out.colors.push(...color);return out.positions.length/3-1;};
  // Rings of equal length joined into a closed tube with a center vertex at both ends.
  function tube(rings,color){
    const start=oral.indices.length,n=rings[0].length,ids=rings.map(r=>r.map(p=>push(oral,...p,color)));
    for(let i=1;i<ids.length;i++) for(let k=0;k<n;k++){
      const l=(k+1)%n;
      oral.indices.push(ids[i-1][k],ids[i-1][l],ids[i][l],ids[i-1][k],ids[i][l],ids[i][k]);
    }
    for(const [ring,points,flip] of [[ids[0],rings[0],true],[ids.at(-1),rings.at(-1),false]]){
      const center=push(oral,...[0,1,2].map(c=>points.reduce((s,p)=>s+p[c],0)/n),color);
      for(let k=0;k<n;k++){const a=ring[k],b=ring[(k+1)%n];oral.indices.push(center,...flip?[b,a]:[a,b]);}
    }
    // Rings may run either way along the jaw; make every piece face outward.
    const v=i=>oral.positions.slice(3*oral.indices[i],3*oral.indices[i]+3),o=v(start);
    let volume=0;
    for(let i=start;i<oral.indices.length;i+=3){
      const [a,b,c]=[0,1,2].map(k=>v(i+k).map((q,j)=>q-o[j]));
      volume+=a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
    }
    if(volume<0) for(let i=start;i<oral.indices.length;i+=3)[oral.indices[i],oral.indices[i+1]]=[oral.indices[i+1],oral.indices[i]];
  }
  const white=[1,1,1],gum=[.56,.16,.17];
  const count=10,step=2*open*1.12/count;
  for(const [root,tip,scale] of [[.016,-.0095,1],[-.036,-.0125,.94]]){
    for(let i=0;i<count;i++){
      const x=(i-(count-1)/2)*step*scale,middle=Math.abs(i-(count-1)/2),w=step*scale*.47,edge=tip+(root>tip?1:-1)*(middle>3?.002:0);
      const ring=(y,s,t)=>[[-1,1],[1,1],[1,-1],[-1,-1]].map(([a,b])=>{const u=x+a*w*s;return [u,y,arch(u)+(b>0?0:-.009*h*t)];});
      // Tapered crown: narrow at the gum, full in the middle, thin at the biting edge.
      const rings=[ring(root,.8,1),ring((root+edge)/2,1,1),ring(edge,.94,.45)];
      tube(root<edge?rings.reverse():rings,white);
    }
    const y=root+(root>0?.004:-.004),r=.0085;
    tube(Array.from({length:9},(_,i)=>{
      const x=(i/8*2-1)*open*1.14*scale;
      return Array.from({length:6},(_,k)=>{const a=k/6*Math.PI*2;return [x,y+r*Math.cos(a),arch(x)-.006*h+r*.62*h*Math.sin(a)];});
    }),gum);
  }
  const back=arch(0)-.014*h;
  tube(Array.from({length:7},(_,i)=>{
    // Blunt tip behind the lower teeth, with a shallow groove along the middle.
    const t=i/6,size=Math.sin(Math.PI*(.16+.62*t)),z=back-.075*h*t;
    return Array.from({length:10},(_,k)=>{const a=-k/10*Math.PI*2;return [open*.62*size*Math.cos(a),-.0225+.0115*size*Math.sin(a)*(Math.sin(a)>.95?.8:1),z];});
  }),TONGUE);
  const segments=24,rims=[[1.42,.034,.056,.004],[1.36,.034,.056,.05],[.95,.026,.044,.1]].map(([w,up,down,deep])=>
    Array.from({length:segments},(_,k)=>{
      const a=k/segments*Math.PI*2,x=open*w*Math.cos(a),y=Math.sin(a)*(Math.sin(a)>0?up:down);
      return push(cavity,x,y,Math.min(front(x,y),arch(x)+.013*h)-deep*h);
    }));
  const center=push(cavity,0,-.008,arch(0)-.1*h);
  rims.forEach((ring,i)=>ring.forEach((a,k)=>{
    const b=ring[(k+1)%segments];
    if(i<2) cavity.indices.push(a,b,rims[i+1][k],b,rims[i+1][(k+1)%segments],rims[i+1][k]);
    else cavity.indices.push(a,b,center);
  }));
  return [cavity,oral].map(p=>({positions:Float32Array.from(p.positions),indices:Uint32Array.from(p.indices),
    ...(p.colors?{colors:Float32Array.from(p.colors)}:{})}));
}
