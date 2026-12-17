// A denser, tapered neutral head preserves procedural proportions but gives
// landmark deformations more usable vertices than a straight 12-sided tube.
const profile = [
  // Height, cheek/skull width, depth, and center shift (relative to radius).
  [0, .68, .76, -.04], [.10, .78, .85, -.02], [.22, .88, .92, .03],
  [.38, .98, .99, .03], [.55, 1, 1, 0], [.72, 1.02, 1.05, -.05],
  [.85, .98, 1.02, -.09], [.94, .91, .94, -.11], [1, .72, .75, -.13]
];

const gauss=(x,y,sx,sy)=>Math.exp(-((x/sx)**2+(y/sy)**2));

export function buildHead({chinY,headH,headR}) {
  const positions=[],indices=[],segments=32,stations=20,scale=headR*.8;
  let sample=1;
  for(let row=0;row<=stations;row++){
    const t=row/stations;
    while(profile[sample][0]<t) sample++;
    const lo=profile[sample-1],hi=profile[sample];
    const progress=(t-lo[0])/(hi[0]-lo[0]);
    const [width,depth,shift]=lo.slice(1).map((v,i)=>v+(hi[i+1]-v)*progress);
    for(let col=0;col<segments;col++){
      const theta=col/segments*Math.PI*2;
      const front=Math.cos(theta),x=Math.sin(theta)*width*scale;
      let z=(front*depth+shift)*scale;
      if(front>0){
        // Low-profile neutral nose and brow ridge, with shallow eye sockets.
        const u=x/headH;
        const nose=.092*gauss(u,t-.421,.057,.083)+.031*gauss(u,t-.474,.038,.13);
        const orbit=.035*gauss(Math.abs(u)-.136,t-.55,.078,.063);
        const brow=.028*gauss(Math.abs(u)-.131,t-.65,.099,.048);
        z+=headH*(nose-orbit+brow)*front;
      }
      positions.push(x,chinY+t*headH,z);
      if(row<stations){
        const a=row*segments+col,b=row*segments+(col+1)%segments;
        indices.push(a,b,a+segments,b,b+segments,a+segments);
      }
    }
  }
  const top=stations*segments;
  for(let i=1;i<segments-1;i++){
    indices.push(0,i+1,i,top,top+i,top+i+1);
  }
  return {positions,indices};
}
