import {faceTransition,relaxTransition} from './character-face-transition.mjs';
import {faceDepth} from './character-face-geometry.mjs';

// The eye openings take over two front-grid patches. Their outer edges keep
// the original vertex indices; the opening boundary is new deformable skin.
export function eyeApertures(positions,indices,head,points,face,firstVertex) {
  const {segments,firstVertex:base,firstIndex,headH}=head;
  const wrap=x=>(x+segments)%segments, at=(y,x)=>base+y*segments+wrap(x);
  const scale=1+.20*(face.eyeSize??0),rx=headH*.074*scale,ry=headH*.031*scale;
  const added=[],faces=[],holes=[],cut=[];
  for(const [side,key] of ['left','right'].entries()){
    const [cx,cy,cz]=points[key],left=side===0?-6:0,right=side===0?0:6,bottom=9,top=14;
    const ring=[];
    for(let x=left;x<right;x++) ring.push(at(bottom,x));
    for(let y=bottom;y<top;y++) ring.push(at(y,right));
    for(let x=right;x>left;x--) ring.push(at(top,x));
    for(let y=top;y>bottom;y--) ring.push(at(y,left));
    const inner=ring.map(i=>{
      const dx=positions[i*3]-cx,dy=positions[i*3+1]-cy,r=Math.hypot(dx/rx,dy/ry);
      const x=cx+dx/r,y=cy+dy/r,z=faceDepth(positions,indices,x,y);
      return [x,y,(Number.isFinite(z)?z:cz)+.004*headH];
    });
    // Put the outer corner's rim vertex on the closing line, so the lids meet
    // at a shared lateral canthus instead of collapsing a triangle across it.
    // The nasal corner already closes well and keeps its rim.
    const line=cy-.008*points.fitScale,mid=(points.left[0]+points.right[0])/2;
    for(const pick of [Math.abs(points.left[0]-mid)>0&&cx<mid?Math.min:Math.max]){
      const end=pick(...inner.map(q=>q[0])),k=inner.findIndex(q=>q[0]===end);
      const x=cx+Math.sign(end-cx)*rx*Math.sqrt(Math.max(0,1-((line-cy)/ry)**2)),z=faceDepth(positions,indices,x,line);
      inner[k]=[x,line,(Number.isFinite(z)?z:cz)+.004*headH];
    }
    const area=([ax,ay],[bx,by],[cx,cy])=>(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    const point=i=>positions.subarray(i*3,i*3+3);
    for(let i=0;i<ring.length;i++){
      const j=(i+1)%ring.length,a=point(ring[i]),b=point(ring[j]);
      if(area(a,b,inner[i])<=1e-10||area(b,inner[j],inner[i])<=1e-10) return null;
    }
    const offset=firstVertex+added.length/3;
    holes.push(inner.map((_,i)=>offset+i));
    const transition=faceTransition(positions,indices,ring,
      inner.map((point,i)=>({point,id:offset+i})),offset+inner.length,cy-.008*points.fitScale);
    added.push(...inner.flat(),...transition.added);
    // Relax the outer bands only: rim triangles carry the blink's diagonals,
    // and the lid-area fit needs every triangle to keep a support vertex.
    const verts=Float32Array.from({length:firstVertex*3+added.length},(_,i)=>i<positions.length?positions[i]:i<firstVertex*3?0:added[i-firstVertex*3]);
    faces.push(...relaxTransition(verts,transition.faces,t=>!t.some(v=>v>=offset&&v<offset+inner.length)&&t.some(v=>v>=offset+inner.length)));
    for(let y=bottom;y<top;y++) for(let x=left;x<right;x++){
      const i=firstIndex+(y*segments+wrap(x))*6;
      for(let j=0;j<6;j++) cut.push(i+j);
    }
  }
  return {added,faces,holes,cut};
}
