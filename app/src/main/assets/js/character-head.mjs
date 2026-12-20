// A denser, tapered neutral head preserves procedural proportions but gives
// landmark deformations more usable vertices than a straight 12-sided tube.
const profile = [
  // Height, cheek/skull width, depth, and center shift (relative to radius).
  [0, .68, .76, -.04], [.10, .78, .85, -.02], [.22, .88, .92, .03],
  [.38, .98, .99, .03], [.55, 1, 1, 0], [.72, 1.02, 1.05, -.05],
  [.85, .98, 1.02, -.09], [.94, .91, .94, -.11], [1, .72, .75, -.13]
];

const gauss=(x,y,sx,sy)=>Math.exp(-((x/sx)**2+(y/sy)**2));

export function sampleHead({chinY,headH,headR},t,theta) {
  const sample=profile.findIndex(([height])=>height>=t);
  const hi=profile[Math.max(1,sample)],lo=profile[Math.max(1,sample)-1];
  const progress=(t-lo[0])/(hi[0]-lo[0]), scale=headR*.8;
  const [width,depth,shift]=lo.slice(1).map((v,i)=>v+(hi[i+1]-v)*progress);
  // Round only the scalp. Blend in above the face grid and converge to one
  // analytic apex instead of closing a full-width ring with long diagonals.
  const blend=Math.max(0,(t-.85)/.15);
  const round=1-blend*blend;
  if(t===1)return [0,chinY+headH,shift*scale];
  const taper=Math.sqrt(round);
  const front=Math.cos(theta),x=Math.sin(theta)*width*scale*taper;
  let z=(front*depth*taper+shift)*scale;
  if(front>0){
    const u=x/headH;
    const nose=.092*gauss(u,t-.421,.057,.083)+.031*gauss(u,t-.474,.038,.13);
    const orbit=.035*gauss(Math.abs(u)-.136,t-.55,.078,.063);
    const brow=.028*gauss(Math.abs(u)-.131,t-.65,.099,.048);
    z+=headH*(nose-orbit+brow)*front*round;
  }
  return [x,chinY+t*headH,z];
}

export function buildHead(head,{capBottom=true}={}) {
  const positions=[],indices=[],segments=32,stations=20;
  for(let row=0;row<=stations;row++){
    for(let col=0;col<segments;col++){
      positions.push(...sampleHead(head,row===stations ? .99 : row/stations,col/segments*Math.PI*2));
      if(row<stations){
        const a=row*segments+col,b=row*segments+(col+1)%segments;
        indices.push(a,b,a+segments,b,b+segments,a+segments);
      }
    }
  }
  const top=stations*segments,apex=positions.length/3;
  positions.push(...sampleHead(head,1,0));
  for(let k=0;k<segments;k++)indices.push(top+k,top+(k+1)%segments,apex);
  for(let i=1;i<segments-1;i++){
    if(capBottom)indices.push(0,i+1,i);
  }
  return {positions,indices,segments};
}
