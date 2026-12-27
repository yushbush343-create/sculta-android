// 3D text, trees and scattering. Everything here returns plain arrays: {positions,normals,uv,indices}.
import {ExtrudeGeometry,Path,Shape,ShapePath,ShapeUtils,Vector3,Quaternion,Euler,Matrix4,Matrix3} from '../vendor/three/build/three.core.js';
import {mergeVertices} from '../vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import {TREE_PRESETS} from './tree-presets.mjs';

export const TREE_KINDS=Object.keys(TREE_PRESETS);
export const MAKE_LIMITS={letters:80,copies:500,triangles:100000};
export function check(ok,message) { if(!ok) throw Error(message); }
export function within(value,low,high,name) {
  const n=Number(value);
  check(value!==null&&value!==''&&Number.isFinite(n)&&n>=low&&n<=high,`${name} must be between ${low} and ${high}.`);
  return n;
}
export function random(seed) { // mulberry32
  return ()=>{ seed=seed+0x6D2B79F5|0; let t=Math.imul(seed^seed>>>15,1|seed); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; };
}
export function floor(positions) { // centre on x and z, stand on y=0
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<positions.length;i++) { low[i%3]=Math.min(low[i%3],positions[i]); high[i%3]=Math.max(high[i%3],positions[i]); }
  const shift=[(low[0]+high[0])/2,low[1],(low[2]+high[2])/2];
  for(let i=0;i<positions.length;i++) positions[i]-=shift[i%3];
  return positions;
}

// The triangulator skips points on a straight line but the walls keep them, which would leave slits.
export function corners(points) {
  let list=points.filter((p,i)=>p.distanceTo(points[(i+1)%points.length])>0),count;
  do {
    count=list.length;
    for(let i=0;i<list.length&&list.length>3;i++) {
      const a=list[(i+list.length-1)%list.length],b=list[i],c=list[(i+1)%list.length],u=b.clone().sub(a),v=c.clone().sub(b);
      if(Math.abs(u.cross(v))<=2e-3*u.length()*v.length()) list.splice(i--,1);
    }
  } while(list.length<count);
  return list;
}

/** One closed solid from flat outlines. */
export function extrude(shapes,{depth,bevel,size}) {
  const solid=new ExtrudeGeometry(shapes,{depth,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel*.6,bevelSegments:1});
  // The corner points of a letter must match exactly, or it is not one closed solid.
  const raw=solid.attributes.position.array;for(let i=0;i<raw.length;i++) raw[i]=Math.fround(Math.round(raw[i]/size*1e5)/1e5*size);
  const g=mergeVertices(solid,1e-6*size),p=g.attributes.position,at=id=>new Vector3().fromBufferAttribute(p,id);
  const indices=[];
  for(let i=0;i<g.index.count;i+=3) { const t=[0,1,2].map(k=>g.index.getX(i+k)); if(at(t[1]).sub(at(t[0])).cross(at(t[2]).sub(at(t[0]))).lengthSq()>0) indices.push(...t); }
  check(indices.length/3<=MAKE_LIMITS.triangles,'That is too detailed. Use fewer letters or a simpler outline.');
  return {positions:Array.from(p.array),normals:Array.from(g.attributes.normal.array),uv:Array.from(g.attributes.uv.array),indices};
}

/** `font` is a three.js typeface file. Capital letters come out about `size` tall. */
export function textMesh(font,{text,size=1,depth=.25,bevel=.03}) {
  check(typeof text==='string'&&text.trim(),'Type some text first.');
  check(text.length<=MAKE_LIMITS.letters,`Use up to ${MAKE_LIMITS.letters} characters.`);
  depth=within(depth,.01,3,'Depth')*size; bevel=within(bevel,0,.08,'Bevel')*size;
  const scale=size/font.resolution,line=(font.boundingBox.yMax-font.boundingBox.yMin+font.underlineThickness)*scale,shapes=[],missing=new Set();
  const rows=text.split('\n'),width=row=>[...row].reduce((n,c)=>n+(font.glyphs[c]?.ha??0)*scale,0);
  rows.forEach((row,r)=>{
    let x=-width(row)/2;
    for(const letter of row) {
      const glyph=font.glyphs[letter];
      if(!glyph) { missing.add(letter); continue; }
      const path=new ShapePath(),o=glyph.o?glyph.o.split(' '):[],y=-r*line;
      let i=0;const px=()=>o[i++]*scale+x,py=()=>o[i++]*scale+y;
      while(i<o.length) {
        const step=o[i++];
        if(step==='m') path.moveTo(px(),py());
        else if(step==='l') path.lineTo(px(),py());
        else if(step==='q') { const a=px(),b=py(); path.quadraticCurveTo(px(),py(),a,b); }
        else if(step==='b') { const a=px(),b=py(),c=px(),d=py(),e=px(),f=py(); path.bezierCurveTo(c,d,e,f,a,b); }
      }
      if(o.length) for(const outline of path.toShapes()) {
        const rings=[outline,...outline.holes].map(ring=>corners(ring.getPoints(3))),nudge=random(1);
        // A full triangulation has this many faces. If points line up across a hole it comes out short, so move them a hair.
        const full=rings.flat().length+2*(rings.length-1)-2;
        for(let i=0;i<8&&ShapeUtils.triangulateShape(rings[0],rings.slice(1)).length!==full;i++)
          for(const q of rings.flat()) { q.x+=(nudge()-.5)*4e-4*size; q.y+=(nudge()-.5)*4e-4*size; }
        const shape=new Shape(rings[0]);
        shape.holes=rings.slice(1).map(ring=>new Path(ring));
        shapes.push(shape);
      }
      x+=glyph.ha*scale;
    }
  });
  check(!missing.size,`This font has no ${[...missing].slice(0,5).join(' ')}. Try other letters.`);
  check(shapes.length,'Type some text first.');
  const mesh=extrude(shapes,{depth,bevel,size});
  floor(mesh.positions);
  return mesh;
}

/**
 * Grows a tree. The growing rules are ported from ez-tree by Daniel Greenheck (MIT, assets/licenses/ez-tree-MIT.txt).
 * Bark uses the left half of the texture and leaves the right half, so one mesh and one material hold both.
 */
export function treeMesh({kind='oak',seed=1,leaves=1,size=1}={}) {
  const o=TREE_PRESETS[kind]; check(o,'Choose '+TREE_KINDS.join(', ')+'.');
  leaves=within(leaves,0,1,'Leaves'); seed=within(seed,0,999999,'Seed');
  const next=random(seed),rand=(high,low)=>low+(high-low)*next(),up=new Vector3(0,1,0),b=o.branch,evergreen=o.type==='evergreen';
  const shuffled=n=>{ const a=Array.from({length:n},(_,i)=>i); for(let i=n-1;i>0;i--) { const j=Math.floor(next()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; };
  const queue=[{origin:new Vector3(),turn:new Euler(),length:b.length[0],radius:b.radius[0],level:0,sections:b.sections[0],segments:b.segments[0]}],branches=[],foliage=[];
  const spread=(sections,count,start,angle,use)=>{
    const offset=next(),slots=shuffled(count);
    for(let i=0;i<count;i++) {
      const t=start+(i+next())*(1-start)/count,s=t*(sections.length-1),k=Math.min(sections.length-2,Math.floor(s)),f=s-k,A=sections[k],B=sections[k+1];
      const q=new Quaternion().setFromEuler(A.turn).slerp(new Quaternion().setFromEuler(B.turn),f)
        .multiply(new Quaternion().setFromAxisAngle(up,2*Math.PI*(offset+(slots[i]+rand(.5,-.5))/count)))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(1,0,0),angle*Math.PI/180));
      use(A.origin.clone().lerp(B.origin,f),new Euler().setFromQuaternion(q),A.radius+(B.radius-A.radius)*f,t);
    }
  };
  while(queue.length) {
    const n=queue.shift(),{level}=n,last=level===b.levels,step=n.length/n.sections/(evergreen?1:Math.max(1,b.levels-1)),sections=[],at=n.origin.clone(),turn=n.turn.clone();
    for(let i=0;i<=n.sections;i++) {
      const radius=i===n.sections&&last?.001:Math.max(.001,n.radius*(1-(evergreen?1:b.taper[level])*i/n.sections));
      sections.push({origin:at.clone(),turn:turn.clone(),radius});
      at.add(new Vector3(0,step,0).applyEuler(turn));
      const wild=Math.max(1,1/Math.sqrt(radius))*b.gnarliness[level];
      turn.x+=rand(wild,-wild); turn.z+=rand(wild,-wild);
      const q=new Quaternion().setFromEuler(turn).multiply(new Quaternion().setFromAxisAngle(up,b.twist[level]));
      const heading=up.clone().applyQuaternion(q),axis=heading.clone().cross(up),sine=axis.length();
      if(sine>1e-6) { const full=Math.atan2(sine,heading.y); q.premultiply(new Quaternion().setFromAxisAngle(axis.divideScalar(sine),Math.max(-full,Math.min(full,b.force/radius)))); }
      turn.setFromQuaternion(q);
    }
    branches.push({sections,segments:n.segments});
    const tip=sections.at(-1),leaf=(origin,facing)=>foliage.push({origin,turn:facing,size:o.leaves.size*(1+rand(o.leaves.sizeVariance,-o.leaves.sizeVariance)),shade:next()});
    if(!evergreen) {
      if(last) leaf(tip.origin,tip.turn);
      else queue.push({origin:tip.origin,turn:tip.turn,length:b.length[level+1],radius:tip.radius,level:level+1,sections:n.sections,segments:n.segments});
    }
    if(last) spread(sections,o.leaves.count,o.leaves.start,o.leaves.angle,leaf);
    else spread(sections,b.children[level],b.start[level+1],b.angle[level+1],(origin,facing,radius,t)=>queue.push({origin,turn:facing,length:b.length[level+1]*(evergreen?1-t:1),radius:b.radius[level+1]*radius,level:level+1,sections:b.sections[level+1],segments:b.segments[level+1]}));
  }
  const positions=[],normals=[],uv=[],indices=[];
  for(const {sections,segments} of branches) {
    const base=positions.length/3;
    sections.forEach((s,i)=>{ for(let k=0;k<=segments;k++) {
      const a=2*Math.PI*k/segments,d=new Vector3(Math.cos(a),0,Math.sin(a)).applyEuler(s.turn);
      positions.push(...s.origin.clone().addScaledVector(d,s.radius).toArray()); normals.push(...d.toArray()); uv.push(.05+.4*k/segments,i%2?.9:.1);
    } });
    for(let i=0;i<sections.length-1;i++) for(let k=0;k<segments;k++) { const p=base+i*(segments+1)+k,q=p+segments+1; indices.push(p,q,p+1,q,q+1,p+1); }
  }
  // One leaf stands for a small twig, so it is a fan of three folded blades.
  const keep=Math.min(foliage.length*leaves,(MAKE_LIMITS.triangles*.6-indices.length/3)/6),stride=keep>=1?foliage.length/keep:Infinity;
  for(let n=0;n<foliage.length;n+=stride) {
    const {origin,turn,size:s,shade}=foliage[Math.floor(n)];
    for(const side of [-1,0,1]) {
      const place=(x,y,z)=>new Vector3(x*s,y*s,z*s).applyEuler(new Euler(side*.25,side*2.1,side*.75,'YXZ')).applyEuler(turn).add(origin),w=o.leaves.width;
      const root=place(0,0,0),left=place(-w,.45,.12),tip=place(0,1,0),right=place(w,.45,.12);
      for(const t of [[root,tip,left],[root,right,tip]]) {
        const face=t[1].clone().sub(t[0]).cross(t[2].clone().sub(t[0])).normalize(),base=positions.length/3;
        for(const p of t) { positions.push(...p.toArray()); normals.push(...face.toArray()); uv.push(.75,.08+.7*shade+(p===tip?.14:0)); }
        indices.push(base,base+1,base+2);
      }
    }
  }
  let high=0;for(let i=1;i<positions.length;i+=3) high=Math.max(high,positions[i]);
  for(let i=0;i<positions.length;i++) positions[i]*=size/high;
  return {positions,normals,uv,indices};
}

/** `source` and `ground` are {positions,normals,uv,indices,matrix}; the result is in the space both matrices lead to. */
export function scatterMesh(source,ground,{count=30,scale=1,vary=.3,spacing=.7,slope=60,upright=true,seed=1}={}) {
  count=within(count,1,MAKE_LIMITS.copies,'Copies'); check(Number.isInteger(count),'Copies must be a whole number.');
  scale=within(scale,.01,20,'Size'); vary=within(vary,0,.9,'Size variation'); spacing=within(spacing,0,10,'Spacing'); slope=within(slope,1,180,'Slope');
  const next=random(within(seed,0,999999,'Seed')),up=new Vector3(0,1,0),matrix=new Matrix4().fromArray(ground.matrix),flat=Math.cos(slope*Math.PI/180);
  const triangles=[];let area=0;
  for(let i=0;i<ground.indices.length;i+=3) {
    const [a,b,c]=[0,1,2].map(k=>new Vector3().fromArray(ground.positions,3*ground.indices[i+k]).applyMatrix4(matrix)),n=b.clone().sub(a).cross(c.clone().sub(a)),size=n.length();
    if(!(size>0)||n.divideScalar(size).y<flat) continue;
    triangles.push({a,b,c,n,end:area+=size});
  }
  check(triangles.length,'No part of that surface is flat enough. Raise the slope limit.');
  // Copies stand on the middle of the original's underside.
  const own=new Matrix4().fromArray(source.matrix),shape=[];
  for(let i=0;i<source.positions.length;i+=3) shape.push(...new Vector3().fromArray(source.positions,i).applyMatrix4(own).toArray());
  floor(shape);
  let reach=0;for(let i=0;i<shape.length;i+=3) reach=Math.max(reach,Math.hypot(shape[i],shape[i+2]));
  const turnNormal=new Matrix3().getNormalMatrix(own),base=[];
  for(let i=0;i<source.normals.length;i+=3) base.push(new Vector3().fromArray(source.normals,i).applyMatrix3(turnNormal).normalize());
  const mirrored=own.determinant()<0;
  const spots=[],gap=spacing*2*reach*scale;
  for(let i=0;i<count;i++) for(let attempt=0;attempt<15;attempt++) {
    const goal=next()*area;let low=0,high=triangles.length-1;
    while(low<high) { const mid=low+high>>1; if(triangles[mid].end<goal) low=mid+1; else high=mid; }
    const t=triangles[low];let u=next(),v=next(); if(u+v>1) { u=1-u; v=1-v; }
    const p=t.a.clone().addScaledVector(t.b.clone().sub(t.a),u).addScaledVector(t.c.clone().sub(t.a),v);
    if(spots.some(s=>s.p.distanceTo(p)<gap)) continue;
    spots.push({p,n:t.n}); break;
  }
  check(spots.length*source.indices.length/3<=MAKE_LIMITS.triangles,`That makes more than ${MAKE_LIMITS.triangles.toLocaleString('en')} triangles. Use fewer copies or a simpler part.`);
  const positions=[],normals=[],uv=source.uv?[]:null,indices=[],v=new Vector3();
  spots.forEach(({p,n},k)=>{
    const s=scale*(1+vary*(2*next()-1)),q=new Quaternion().setFromAxisAngle(up,2*Math.PI*next());
    if(!upright) q.premultiply(new Quaternion().setFromUnitVectors(up,n));
    for(let i=0;i<shape.length;i+=3) positions.push(...v.fromArray(shape,i).multiplyScalar(s).applyQuaternion(q).add(p).toArray());
    for(const normal of base) normals.push(...v.copy(normal).applyQuaternion(q).toArray());
    if(uv) for(const x of source.uv) uv.push(x);
    const first=k*shape.length/3;
    for(let i=0;i<source.indices.length;i+=3) { const [a,b,c]=[0,1,2].map(j=>source.indices[i+j]+first); indices.push(a,...(mirrored?[c,b]:[b,c])); }
  });
  return {positions,normals,uv,indices,copies:spots.length};
}
