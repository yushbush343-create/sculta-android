import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {MUSCLES,stretch} from '../app/src/main/assets/js/muscles.mjs';
import {bindFollowers,driveFollowers,swell,validFollowers} from '../app/src/main/assets/js/followers.mjs';
import {createCharacter,rigCharacter,animateCharacter,saveCharacter,openCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';

const turn=(axis,degrees)=>new T.Quaternion().setFromAxisAngle(new T.Vector3(...axis),degrees*Math.PI/180);
function person(extra={}){
  const {root,clips}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({rig:'full',muscles:1,...extra})))),body=root.getObjectByName('Body');
  root.updateMatrixWorld(true);
  return {root,clips,body,links:bindFollowers(body),bone:id=>body.skeleton.bones.find(b=>b.userData.scultaBoneId===id)};
}
const pose=(c,turns)=>{for(const [id,q] of Object.entries(turns)) c.bone(id).quaternion.copy(q);driveFollowers(c.links);c.root.updateMatrixWorld(true);c.body.skeleton.update();};

// Change of muscle length as a share of the bone it runs along, read from the CC BY 3.0 OpenSim models arm26 and gait2392
// with OpenSim 4.6. Used only to judge these muscles; nothing of those models ships.
const PUBLISHED={
  biceps:[[0,1,0],[[-30,-.034],[-60,-.096],[-90,-.175],[-120,-.265],[-130,-.289]]],
  triceps:[[0,1,0],[[-30,.041],[-60,.083],[-90,.117],[-120,.155],[-130,.165]]],
  quads:[[1,0,0],[[30,.061],[60,.116],[90,.157],[110,.179],[120,.189]]],
  hamstrings:[[1,0,0],[[30,-.042],[60,-.089],[90,-.129],[110,-.145],[120,-.148]]],
  calf:[[1,0,0],[[40,-.077],[20,-.040],[-20,.035]]],
  glute:[[1,0,0],[[-90,.167],[-60,.131],[-30,.0725],[20,-.051]]]
};
test('muscles shorten and stretch like the published OpenSim ones',()=>{
  let worst=0;
  for(const [id,[axis,list]] of Object.entries(PUBLISHED)) for(const [degrees,want] of list){
    const off=Math.abs(stretch(MUSCLES[id],turn(axis,degrees))-want);worst=Math.max(worst,off);
    assert.ok(off<.03,`${id} at ${degrees}: ${stretch(MUSCLES[id],turn(axis,degrees)).toFixed(3)} against ${want}`);
  }
  console.log('# worst difference '+(worst*100).toFixed(1)+'% of the bone');
});

test('a belly swells when its joint bends, thins when it stretches, and rests exactly',()=>{
  for(const bodyType of ['average','athletic','heavy','child']){
    const c=person({bodyType}),still=person({bodyType,muscles:0}),p=c.body.geometry.attributes.position,at=(b,i)=>b.getVertexPosition(i,new T.Vector3());
    pose(c,{});pose(still,{});let drift=0;for(let i=0;i<p.count;i++) drift=Math.max(drift,at(c.body,i).distanceTo(at(still.body,i)));
    assert.ok(drift<1e-6,`${bodyType} rest moves by ${drift}`);
    for(const [move,id,sign] of [[{'elbow.L':turn([0,1,0],-120)},'biceps.L',1],[{'elbow.L':turn([0,1,0],-120)},'triceps.L',-1],[{'knee.R':turn([1,0,0],110)},'hamstrings.R',1],[{'knee.R':turn([1,0,0],110)},'quads.R',-1],
      [{'foot.L':turn([1,0,0],35)},'calf.L',1],[{'shoulder.L':turn([0,0,1],60)},'deltoid.L',1],[{'shoulder.R':turn([0,0,1],80)},'pec.R',1],[{'hip.L':turn([1,0,0],-90)},'glute.L',-1]]){
      const all=Object.fromEntries(Object.keys(move).map(k=>[k,new T.Quaternion()]));
      pose(c,move);pose(still,move);
      const def=c.links.find(l=>l.def.id===id).def,rows=c.body.geometry.attributes.skinIndex,w=c.body.geometry.attributes.skinWeight,slot=c.body.skeleton.bones.findIndex(b=>b.name===id);let best=0,moved=0;
      for(let i=0;i<p.count;i++) for(let k=0;k<4;k++) if(rows.getComponent(i,k)===slot&&w.getComponent(i,k)>best){best=w.getComponent(i,k);moved=at(c.body,i).distanceTo(at(still.body,i));}
      const slide=swell(def,c.bone(def.of).quaternion);
      assert.ok(Math.sign(slide)===sign,`${bodyType} ${id} slides ${slide}`);
      assert.ok(moved>.0008&&moved<.03,`${bodyType} ${id} moves the skin ${(moved*1000).toFixed(1)} mm`);
      pose(c,all);pose(still,all);
    }
  }
});

test('at most four bones hold a point, weights stay whole, and clothes swell with the arm',async()=>{
  const c=createCharacter({rig:'full',muscles:1}),bare=createCharacter({rig:'full'});
  assert.ok(c.fitted.influences.every(({boneIndices,weights})=>boneIndices.length===4&&Math.abs(weights.reduce((a,b)=>a+b)-1)<1e-6&&weights.every(w=>w>=0)));
  assert.equal(bare.fitted.muscles,undefined);
  const {body,links}=person();assert.ok(validFollowers(body.userData.scultaFollowers,body.skeleton.bones));
  const damaged=structuredClone(body.userData.scultaFollowers);damaged.find(d=>d.kind==='flex').belly=0;assert.ok(!validFollowers(damaged,body.skeleton.bones));
  assert.equal(links.filter(l=>l.def.kind==='flex').length,Object.values(MUSCLES).reduce((n,m)=>n+(m.middle?1:2),0));
  assert.throws(()=>createCharacter({rig:'full',muscles:3}),RangeError);
  const again=openCharacter(saveCharacter(animateCharacter(rigCharacter(c))));
  assert.deepEqual(again.followers,rigCharacter(c).followers);assert.deepEqual(again.influences,c.fitted.influences);
});
