// Tolerances fixed before the implementation: the body centre stays 0.15 m from every static obstacle (as in
// procedural-avoid), two characters' bodies (radius given, walker half-width under 0.2 m) never come nearer than
// 0.3 m centre to centre plus the other's radius, and "got past" means beyond the obstacle.
import test from 'node:test';
import assert from 'node:assert/strict';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import {footprint,route} from '../app/src/main/assets/js/procedural-path.mjs';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';

const bone=(id,parentId,position)=>({id,name:id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
const rig=createRig([bone('hips',null,[0,1,0]),...[['L',.1],['R',-.1]].flatMap(([s,x])=>[bone('hip'+s,'hips',[x,0,0]),bone('knee'+s,'hip'+s,[0,-.46,.01]),bone('foot'+s,'knee'+s,[0,-.46,-.01])])]);
const walk=(seconds,speed=1.2)=>({segments:[{duration:seconds,speed}],avoid:true});
const path=made=>Array.from({length:Math.round(made.duration*30)+1},(_,k)=>sampleRigPose(rig,made.tracks,k/30)[0].transform.position);
const rect=(cx,cz,w,d,angle=0)=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>{const x=i*w/2,z=j*d/2;return [cx+x*Math.cos(angle)-z*Math.sin(angle),cz+x*Math.sin(angle)+z*Math.cos(angle)];});
// Distance from a point to a convex polygon given in order, 0 inside.
const gap=(poly,[x,,z])=>{let inside=true,near=Infinity;const turn=Math.sign((poly[1][0]-poly[0][0])*(poly[2][1]-poly[0][1])-(poly[1][1]-poly[0][1])*(poly[2][0]-poly[0][0]));
  poly.forEach(([ax,az],i)=>{const [bx,bz]=poly[(i+1)%poly.length],dx=bx-ax,dz=bz-az;if(turn*(dx*(z-az)-dz*(x-ax))<0) inside=false;
    const t=Math.min(1,Math.max(0,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)));near=Math.min(near,Math.hypot(x-ax-t*dx,z-az-t*dz));});return inside?0:near;};
const clear=(polys,p,least=.15)=>{for(const poly of polys) for(const q of p) assert.ok(gap(poly,q)>=least,`${gap(poly,q)} from ${JSON.stringify(poly)} at ${q}`);};

test('a footprint is the outline of the points, not their box',()=>{
  const hull=footprint([[0,0],[1,1],[2,2],[1.9,2.1],[-.1,.1],[1,1]]);
  assert.equal(hull.length,4);
});

test('no route out of a closed room, a route out of a dead end',()=>{
  const u=[rect(0,4,3,.2),rect(-1.5,3,.2,2.2),rect(1.5,3,.2,2.2)];
  assert.ok(route(u,[0,3],[0,20]));
  assert.equal(route([...u,rect(0,1.9,3.2,.2)],[0,3],[0,20]),null);
});

test('walks past a dead end it cannot walk through',()=>{
  // A pocket open towards the walker, deeper than local steering can see out of.
  const u=[rect(0,5,4,.2),rect(-2,3.5,.2,3),rect(2,3.5,.2,3)],p=path(proceduralMotion(rig,walk(20),{obstacles:u}));
  clear(u,p);assert.ok(p.at(-1)[2]>7,'got past: '+p.at(-1));
  assert.ok(Math.max(...p.filter(q=>Math.abs(q[0])<1.8).map(q=>q[2]).filter(z=>z<5),0)<3,'went deep into the pocket');
});

test('walks out of a pocket it starts in',()=>{
  const u=[rect(0,2,4,.2),rect(-2,.5,.2,3),rect(2,.5,.2,3)],p=path(proceduralMotion(rig,walk(20),{obstacles:u}));
  clear(u,p);assert.ok(p.at(-1)[2]>3,'got out: '+p.at(-1));
});

test('a slanted wall blocks only what it covers',()=>{
  const wall=[rect(0,4,5,.2,Math.PI/5)],p=path(proceduralMotion(rig,walk(10),{obstacles:wall}));
  clear(wall,p);assert.ok(p.at(-1)[2]>6,'got past: '+p.at(-1));
  // The same wall's axis box would cover x = 0 from z 2.4 to 5.6; past its near end there is room.
  const beside=[rect(2.5,3,6,.2,Math.PI/4)],free=path(proceduralMotion(rig,walk(6),{obstacles:[rect(-2.5,3,1,1)]}));
  assert.ok(free.every(q=>Math.abs(q[0])<1e-6));clear(beside,path(proceduralMotion(rig,walk(10),{obstacles:beside})));
});

const meets=(made,mover)=>Math.min(...path(made).map((q,k)=>{const at=mover.path[Math.min(mover.path.length-1,Math.round(k/30/mover.step))];return Math.hypot(q[0]-at[0],q[2]-at[1])-mover.radius;}));
const moving=(seconds,at,radius=.3)=>({radius,step:.1,path:Array.from({length:seconds*10+1},(_,i)=>at(i/10))});

test('keeps clear of a character crossing, one coming the other way and one standing',()=>{
  for(const [name,mover] of [['crossing',moving(14,t=>[-3.2+t,3.5])],['oncoming',moving(14,t=>[.05,8-t])],['standing',moving(14,()=>[0,3.5])]]){
    const made=proceduralMotion(rig,walk(10),{movers:[mover]});
    assert.ok(meets(made,mover)>=.3,`${name}: ${meets(made,mover)}`);
    assert.ok(made.report.closest>=0,name+' '+made.report.closest);
    assert.ok(path(made).at(-1)[2]>6,name+' got past: '+path(made).at(-1));
  }
});

test('a character that is never near changes nothing, and one that cannot be avoided is reported',()=>{
  const far=moving(8,t=>[8,t]);
  assert.deepEqual(proceduralMotion(rig,walk(5),{movers:[far]}).tracks,proceduralMotion(rig,{segments:walk(5).segments}).tracks);
  // Someone much faster walks straight through a character that stands still.
  const through=moving(8,t=>[0,8-3*t]),made=proceduralMotion(rig,walk(4,0),{movers:[through]});
  assert.ok(made.report.closest<0,String(made.report.closest));
});
