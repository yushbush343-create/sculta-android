// Rebuild open, overlapping or loose shells as closed solids on a voxel grid.
// Inside is a vote of six axis rays (after Nooruddin and Turk 2003), so an open bottom is
// capped straight across. Sheets with no inside become slabs about 1.5 voxels thick.
const SLAB=.75,NEAR=1.75;
// Six tetrahedra around one cube diagonal always give a closed manifold surface (Doi and Koide 1991).
const TETS=[[0,1,3,7],[0,5,1,7],[0,3,2,7],[0,2,6,7],[0,4,5,7],[0,6,4,7]];

function pointTriangle(px,py,pz,p,a,b,c){
  // Ericson, Real-Time Collision Detection, 5.1.5. Returns squared distance.
  const ax=p[a],ay=p[a+1],az=p[a+2],ux=p[b]-ax,uy=p[b+1]-ay,uz=p[b+2]-az,vx=p[c]-ax,vy=p[c+1]-ay,vz=p[c+2]-az;
  const wx=px-ax,wy=py-ay,wz=pz-az,d1=ux*wx+uy*wy+uz*wz,d2=vx*wx+vy*wy+vz*wz;
  const uu=ux*ux+uy*uy+uz*uz,uv=ux*vx+uy*vy+uz*vz,vv=vx*vx+vy*vy+vz*vz,d3=d1-uu,d4=d2-uv,d5=d1-uv,d6=d2-vv;
  let s=0,t=0;
  const va=d3*d6-d5*d4,vb=d5*d2-d1*d6,vc=d1*d4-d3*d2;
  if(d1<=0&&d2<=0);
  else if(d3>=0&&d4<=d3)s=1;
  else if(d6>=0&&d5<=d6)t=1;
  else if(vc<=0&&d1>=0&&d3<=0)s=d1/(d1-d3);
  else if(vb<=0&&d2>=0&&d6<=0)t=d2/(d2-d6);
  else if(va<=0&&d4-d3>=0&&d5-d6>=0){t=(d4-d3)/(d4-d3+d5-d6);s=1-t;}
  else{const k=1/(va+vb+vc);s=vb*k;t=vc*k;}
  const x=wx-s*ux-t*vx,y=wy-s*uy-t*vy,z=wz-s*uz-t*vz;return x*x+y*y+z*z;
}

/** Closed triangles for `parts` in their own coordinates, on `plan`'s voxel size. `slab(x,y,z)` tells thickened sheets apart. */
export function closeSurface(parts,{center,span,voxel}){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const {positions} of parts)for(let i=0;i<positions.length;i++){min[i%3]=Math.min(min[i%3],positions[i]);max[i%3]=Math.max(max[i%3],positions[i]);}
  // Three empty layers on every side. The odd offset keeps grid lines off authored flat faces.
  const origin=min.map(v=>v-3.0137*voxel),n=max.map((v,k)=>Math.ceil((v-origin[k])/voxel)+4),step=[1,n[0],n[0]*n[1]],size=n[0]*n[1]*n[2];
  const near=new Float32Array(size).fill(NEAR*NEAR),votes=new Int8Array(size);
  const hits=[0,1,2].map(()=>new Map());
  for(const {positions,indices} of parts){
    const p=new Float64Array(positions.length);for(let i=0;i<p.length;i++)p[i]=(positions[i]-origin[i%3])/voxel;
    for(let f=0;f<indices.length;f+=3){
      const a=indices[f]*3,b=indices[f+1]*3,c=indices[f+2]*3,u=[0,1,2].map(k=>p[b+k]-p[a+k]),v=[0,1,2].map(k=>p[c+k]-p[a+k]);
      const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],length=Math.hypot(...normal);
      if(!(length>1e-12))continue;
      const low=[0,1,2].map(k=>Math.min(p[a+k],p[b+k],p[c+k])),high=[0,1,2].map(k=>Math.max(p[a+k],p[b+k],p[c+k]));
      // Where each grid line crosses this triangle, and which way it faces there.
      for(let k=0;k<3;k++){
        if(!normal[k])continue;
        const i=(k+1)%3,j=(k+2)%3,side=Math.sign(normal[k]);
        for(let y=Math.ceil(low[j]);y<=high[j];y++)for(let x=Math.ceil(low[i]);x<=high[i];x++){
          // Shared edges belong to one side only, so a line never counts one surface twice.
          let inside=true;
          for(const [s,e] of side>0?[[a,b],[b,c],[c,a]]:[[a,c],[c,b],[b,a]]){
            const dx=p[e+i]-p[s+i],dy=p[e+j]-p[s+j],w=dx*(y-p[s+j])-dy*(x-p[s+i]);
            if(w<0||w===0&&!(dy<0||dy===0&&dx>0)){inside=false;break;}
          }
          if(!inside)continue;
          const depth=p[a+k]-(normal[i]*(x-p[a+i])+normal[j]*(y-p[a+j]))/normal[k],line=x*step[i]+y*step[j];
          let list=hits[k].get(line);if(!list)hits[k].set(line,list=[]);
          list.push([depth,side]);
        }
      }
      // Distance for grid points close to the triangle, walking along its steepest axis.
      const k=[0,1,2].reduce((m,q)=>Math.abs(normal[q])>Math.abs(normal[m])?q:m,0),i=(k+1)%3,j=(k+2)%3,reach=NEAR*length/Math.abs(normal[k]),q=[0,0,0];
      for(q[j]=Math.max(0,Math.ceil(low[j]-NEAR));q[j]<=high[j]+NEAR;q[j]++)for(q[i]=Math.max(0,Math.ceil(low[i]-NEAR));q[i]<=high[i]+NEAR;q[i]++){
        const depth=p[a+k]-(normal[i]*(q[i]-p[a+i])+normal[j]*(q[j]-p[a+j]))/normal[k];
        for(q[k]=Math.max(0,Math.ceil(Math.max(low[k]-NEAR,depth-reach)));q[k]<=Math.min(high[k]+NEAR,depth+reach);q[k]++){
          const at=q[0]*step[0]+q[1]*step[1]+q[2]*step[2],d=pointTriangle(q[0],q[1],q[2],p,a,b,c);if(d<near[at])near[at]=d;
        }
      }
    }
  }
  for(let k=0;k<3;k++)for(const [line,list] of hits[k]){
    list.sort((a,b)=>a[0]-b[0]);
    const total=list.reduce((sum,h)=>sum+h[1],0);let h=0,below=0;
    for(let z=0;z<n[k];z++){
      while(h<list.length&&list[h][0]<=z)below+=list[h++][1];
      // Facing down below the point, or up above it, means the point is behind that surface.
      votes[line+z*step[k]]+=(below<0)+(total-below>0);
    }
  }
  // Four of six, so a corner between two walls stays outside.
  const field=new Float32Array(size),solid=at=>votes[at]>=4;
  for(let at=0;at<size;at++){
    const d=Math.max(.08,Math.min(1,Math.sqrt(near[at])));
    field[at]=solid(at)?-d:d;
  }
  // Slabs keep their thickness: pulling both sides back onto one sheet would flatten them.
  const slabs=new Set();
  for(let z=2;z<n[2]-2;z++)for(let y=2;y<n[1]-2;y++)for(let x=2;x<n[0]-2;x++){
    const at=x+y*step[1]+z*step[2];
    if(field[at]<0||near[at]>=1.44)continue;
    let backed=false;
    for(let c=-1;c<=1&&!backed;c++)for(let b=-1;b<=1&&!backed;b++)for(let a=-1;a<=1;a++)if(solid(at+a+b*step[1]+c*step[2])){backed=true;break;}
    if(backed)continue;
    const d=Math.sqrt(near[at])-SLAB;field[at]=Math.abs(d)<.08?(d<0?-.08:.08):d;slabs.add(at);
  }
  const points=[],indices=[],known=new Map(),corner=[0,1,2,3,4,5,6,7].map(i=>(i&1)+(i>>1&1)*step[1]+(i>>2)*step[2]);
  const cut=(a,b)=>{
    if(a>b)[a,b]=[b,a];
    const key=a*8+corner.indexOf(b-a);let id=known.get(key);
    if(id===undefined){
      id=points.length/3;known.set(key,id);const t=field[a]/(field[a]-field[b]);
      const at=o=>[o%n[0],Math.floor(o/step[1])%n[1],Math.floor(o/step[2])],A=at(a),B=at(b);
      for(let k=0;k<3;k++)points.push(origin[k]+voxel*(A[k]+t*(B[k]-A[k])));
    }
    return id;
  };
  for(let z=0;z<n[2]-1;z++)for(let y=0;y<n[1]-1;y++)for(let x=0;x<n[0]-1;x++){
    const base=x+y*step[1]+z*step[2];let count=0;
    for(const o of corner)if(field[base+o]<0)count++;
    if(!count||count===8)continue;
    for(const tet of TETS){
      const [a,b,c,d]=tet.map(i=>base+corner[i]),flags=(field[a]<0)|(field[b]<0)<<1|(field[c]<0)<<2|(field[d]<0)<<3;
      const tri=(p,q,r)=>indices.push(p,q,r),quad=(p,q,r,s)=>indices.push(p,q,r,p,r,s);
      switch(flags){
        case 1:tri(cut(a,b),cut(a,c),cut(a,d));break;case 14:tri(cut(a,b),cut(a,d),cut(a,c));break;
        case 2:tri(cut(b,a),cut(b,d),cut(b,c));break;case 13:tri(cut(b,a),cut(b,c),cut(b,d));break;
        case 4:tri(cut(c,a),cut(c,b),cut(c,d));break;case 11:tri(cut(c,a),cut(c,d),cut(c,b));break;
        case 8:tri(cut(d,a),cut(d,c),cut(d,b));break;case 7:tri(cut(d,a),cut(d,b),cut(d,c));break;
        case 3:quad(cut(a,c),cut(a,d),cut(b,d),cut(b,c));break;case 12:quad(cut(a,c),cut(b,c),cut(b,d),cut(a,d));break;
        case 5:quad(cut(a,b),cut(c,b),cut(c,d),cut(a,d));break;case 10:quad(cut(a,b),cut(a,d),cut(c,d),cut(c,b));break;
        case 9:quad(cut(a,b),cut(a,c),cut(d,c),cut(d,b));break;case 6:quad(cut(a,b),cut(d,b),cut(d,c),cut(a,c));break;
      }
    }
  }
  if(!indices.length)throw Error('Nothing thick enough for this grid. Choose a finer grid.');
  const slab=(...q)=>{
    const c=q.map((v,k)=>Math.round((v-origin[k])/voxel));
    for(let z=-1;z<=1;z++)for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++)if(slabs.has(c[0]+x+(c[1]+y)*step[1]+(c[2]+z)*step[2]))return true;
    return false;
  };
  return {positions:new Float32Array(points),indices:new Uint32Array(indices),slab};
}
