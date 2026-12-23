// Ground under a walking character, read from triangles in the rig's space (x,y,z per corner, meters, +Y up).
// The ground is the highest face turned up (no steeper than 60 degrees) below `ceiling`; where there is none it is y = 0.
const CELL=.5,MAX=300000;

export function heightField(triangles,{ceiling=Infinity}={}){
  if(!triangles?.length||triangles.length%9) throw Error('Terrain needs whole triangles.');
  if(triangles.length>9*MAX) throw Error('The scene has too many triangles for terrain (over '+MAX+').');
  const cells=new Map(),big=[];
  for(let i=0;i<triangles.length;i+=9){
    const [ax,ay,az,bx,by,bz,cx,cy,cz]=Array.from({length:9},(_,k)=>triangles[i+k]);
    const ux=bx-ax,uy=by-ay,uz=bz-az,vx=cx-ax,vy=cy-ay,vz=cz-az,nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    if(!(ny>.5*Math.hypot(nx,ny,nz))||Math.min(ay,by,cy)>ceiling) continue;
    const x0=Math.floor(Math.min(ax,bx,cx)/CELL),x1=Math.floor(Math.max(ax,bx,cx)/CELL),z0=Math.floor(Math.min(az,bz,cz)/CELL),z1=Math.floor(Math.max(az,bz,cz)/CELL);
    if((x1-x0+1)*(z1-z0+1)>64){big.push(i);continue;} // a wide floor is cheaper to test every time than to file under every cell
    for(let x=x0;x<=x1;x++) for(let z=z0;z<=z1;z++){const key=x+','+z;let list=cells.get(key);if(!list) cells.set(key,list=[]);list.push(i);}
  }
  return (x,z)=>{
    let best=-Infinity;
    for(const list of [big,cells.get(Math.floor(x/CELL)+','+Math.floor(z/CELL))??[]]) for(const i of list){
      const ax=triangles[i],az=triangles[i+2],bx=triangles[i+3]-ax,bz=triangles[i+5]-az,cx=triangles[i+6]-ax,cz=triangles[i+8]-az,d=bx*cz-cx*bz,px=x-ax,pz=z-az;
      const u=(px*cz-cx*pz)/d,v=(bx*pz-px*bz)/d;
      if(u<-1e-9||v<-1e-9||u+v>1+1e-9) continue;
      const y=triangles[i+1]*(1-u-v)+triangles[i+4]*u+triangles[i+7]*v;
      if(y>best&&y<=ceiling) best=y;
    }
    return best===-Infinity?0:best;
  };
}
