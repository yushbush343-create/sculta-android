// Height over a soft surface made of points with normals. Hair and hanging cloth rest on skin and clothes with it.
const key=(x,y,z,s)=>((Math.floor(x/s)+512)*1024+Math.floor(y/s)+512)*1024+Math.floor(z/s)+512;

// One averaged point per cell as [x,y,z, nx,ny,nz], plus where it came from. Both sides of an ear cancel out, so hair passes over it.
export function thin(sets,cell=.012){
  const cells=new Map(),rows=[],from=[];
  sets.forEach(({points:p,normals:n,skip},set)=>{
    for(let i=0;i<p.length/3;i++){
      if(skip?.(i)||!(n[3*i]||n[3*i+1]||n[3*i+2])) continue;
      const k=key(p[3*i],p[3*i+1],p[3*i+2],cell);let c=cells.get(k);if(!c) cells.set(k,c=[0,0,0,0,0,0,0,set,i]);
      for(let q=0;q<3;q++){c[q]+=p[3*i+q];c[3+q]+=n[3*i+q];}c[6]++;
    }
  });
  for(const c of cells.values()){
    const l=Math.hypot(c[3],c[4],c[5]);if(l<.5*c[6]) continue;
    rows.push(c[0]/c[6],c[1]/c[6],c[2]/c[6],c[3]/l,c[4]/l,c[5]/l);from.push(c[7],c[8]);
  }
  return {rows,from};
}

// gap(x,y,z) is the height over the surface, or Infinity far from it. It leaves the way out in `up`.
export function overlay(rows,wide=.036){
  const near=new Map(),up=[0,1,0];
  for(let i=0;i<rows.length;i+=6){const k=key(rows[i],rows[i+1],rows[i+2],wide);let list=near.get(k);if(!list) near.set(k,list=[]);list.push(rows[i],rows[i+1],rows[i+2],rows[i+3],rows[i+4],rows[i+5]);}
  const gap=(x,y,z)=>{
    let sum=0,d=0,nx=0,ny=0,nz=0;
    for(let i=-1;i<2;i++) for(let j=-1;j<2;j++) for(let k=-1;k<2;k++){
      const list=near.get(key(x+i*wide,y+j*wide,z+k*wide,wide));if(!list) continue;
      for(let q=0;q<list.length;q+=6){
        const a=x-list[q],b=y-list[q+1],c=z-list[q+2],r=a*a+b*b+c*c+2e-5,w=1/(r*r);
        sum+=w;d+=w*(a*list[q+3]+b*list[q+4]+c*list[q+5]);nx+=w*list[q+3];ny+=w*list[q+4];nz+=w*list[q+5];
      }
    }
    if(!sum) return Infinity;
    const l=Math.hypot(nx,ny,nz)||1;up[0]=nx/l;up[1]=ny/l;up[2]=nz/l;return d/sum;
  };
  return {gap,up};
}
