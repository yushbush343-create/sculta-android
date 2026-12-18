import test from 'node:test';
import assert from 'node:assert/strict';
import { HUMANOID, bindSkeleton, inferJoints, moveJoint, previewSkeleton, startRigSession, templateJoints, validateSkeleton } from '../app/src/main/assets/js/autorig.mjs';

import { createCharacter } from '../app/src/main/assets/js/character-workflow.mjs';

const TRUE = {
  hips: [0, .9, 0], spine: [0, 1.08, 0], chest: [0, 1.3, 0], neck: [0, 1.53, 0], head: [0, 1.66, 0],
  'shoulder.L': [.2, 1.42, 0], 'elbow.L': [.55, 1.42, 0], 'hand.L': [.88, 1.42, 0],
  'hip.L': [.13, .9, 0], 'knee.L': [.13, .5, 0], 'foot.L': [.13, .08, 0]
};
const mirrorName = (n) => n.replace('.L', '.R');

// A point-cloud T-pose with a pelvis, hands and feet, sampled densely on the surface.
function figure() {
  const pts = [];
  const tube = (a, b, r) => {
    for (let t = 0; t <= 1.0001; t += .02) for (let k = 0; k < 48; k++) {
      const ang = k * Math.PI / 24;
      pts.push(a[0] + (b[0] - a[0]) * t + Math.cos(ang) * r, a[1] + (b[1] - a[1]) * t + Math.sin(ang) * r * .6, a[2] + (b[2] - a[2]) * t + Math.sin(ang) * r);
    }
  };
  const J = { ...TRUE };
  for (const [n, p] of Object.entries(TRUE)) if (n.endsWith('.L')) J[mirrorName(n)] = [-p[0], p[1], p[2]];
  tube(J.hips, J.chest, .16); tube(J.chest, J.neck, .17); tube(J.neck, [0, 1.8, 0], .1);
  for (const s of ['.L', '.R']) {
    const out = s === '.L' ? 1 : -1;
    tube(J['shoulder' + s], J['elbow' + s], .05); tube(J['elbow' + s], J['hand' + s], .045);
    tube(J['hand' + s], [out * 1.06, 1.42, 0], .04); // the hand reaches past the wrist
    tube(J['hip' + s], J['knee' + s], .08); tube(J['knee' + s], J['foot' + s], .06);
    tube([out * .13, .04, -.06], [out * .13, .04, .16], .04); // the foot lies on the floor
  }
  return { positions: Float32Array.from(pts), joints: J };
}
const error = (joints, truth) => Object.entries(truth).reduce((n, [k, p]) => n + Math.hypot(...p.map((v, i) => v - joints[k][i])), 0);

test('inference returns every humanoid joint, finite and left/right symmetric', () => {
  const { positions } = figure(), joints = inferJoints(positions);
  assert.equal(Object.keys(joints).length, HUMANOID.length);
  for (const [n, p] of Object.entries(joints)) assert.ok(p.every(Number.isFinite), n);
  for (const [n] of HUMANOID) if (n.endsWith('.L')) {
    const l = joints[n], r = joints[mirrorName(n)];
    assert.ok(Math.abs(l[0] + r[0]) < 1e-5 && Math.abs(l[1] - r[1]) < 1e-5, n);
  }
});

test('inferred joints land on the true joints and clearly beat the template alone', () => {
  const { positions, joints } = figure(), inferred = inferJoints(positions);
  const H = 1.8, worst = Object.entries(joints).map(([k, p]) => [k, Math.hypot(...p.map((v, i) => v - inferred[k][i]))]).sort((a, b) => b[1] - a[1])[0];
  assert.ok(worst[1] < .05 * H, Object.entries(joints).map(([k, p]) => `${k} true ${p.map((v) => v.toFixed(2))} got ${inferred[k].map((v) => v.toFixed(2))}`).join('\n'));
  const a = error(inferred, joints), b = error(templateJoints(positions), joints);
  assert.ok(a < b * .6, `inferred ${a.toFixed(3)} should clearly beat template ${b.toFixed(3)}`);
});

test('inference rejects empty or non-finite meshes', () => {
  assert.throws(() => inferJoints(Float32Array.from([0, 0, 0])), TypeError);
  assert.throws(() => inferJoints(Float32Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0])), RangeError);
  assert.throws(() => inferJoints(Float32Array.from([0, 0, 0, 1, NaN, 0, 0, 1, 1])), TypeError);
});

test('the preview lists every bone with a positive length', () => {
  const bones = previewSkeleton(inferJoints(figure().positions));
  assert.equal(bones.length, HUMANOID.length - 1);
  assert.ok(bones.every((b) => b.length > 0));
});

test('validation accepts an inferred skeleton and flags a broken one', () => {
  const { positions } = figure(), joints = inferJoints(positions);
  assert.deepEqual(validateSkeleton(joints, positions), []);
  assert.ok(validateSkeleton({ ...joints, 'knee.L': [.13, 1.5, 0] }, positions).length > 0);
  assert.ok(validateSkeleton({ ...joints, head: [0, 9, 0] }, positions).some((m) => /outside/.test(m)));
  const missing = { ...joints }; delete missing.hips;
  assert.ok(validateSkeleton(missing, positions).some((m) => /missing/.test(m)));
});

test('manual correction can mirror and carry children, and rejects bad input', () => {
  const s = startRigSession(figure().positions), before = s.joints['hand.L'].slice();
  moveJoint(s, 'elbow.L', [s.joints['elbow.L'][0] + .1, s.joints['elbow.L'][1], 0], { mirror: true, children: true });
  assert.ok(Math.abs(s.joints['elbow.R'][0] + s.joints['elbow.L'][0] - 2 * s.joints.hips[0]) < 1e-9);
  assert.ok(Math.abs(s.joints['hand.L'][0] - (before[0] + .1)) < 1e-9, 'the hand follows its parent');
  assert.throws(() => moveJoint(s, 'tail', [0, 0, 0]), /Unknown joint/);
  assert.throws(() => moveJoint(s, 'head', [0, 0]), TypeError);
});

test('binding produces normalized weights, favouring the nearest bone, and mirrors', () => {
  const { positions } = figure(), s = startRigSession(positions);
  const { rig, influences } = bindSkeleton(s);
  assert.equal(influences.length, positions.length / 3);
  for (const inf of influences) {
    assert.ok(Math.abs(inf.weights.reduce((a, b) => a + b, 0) - 1) < 1e-6);
    assert.equal(inf.boneIndices.length, 4);
  }
  const nearest = (p) => {
    let best = 0, d = Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const e = Math.hypot(positions[i] - p[0], positions[i + 1] - p[1], positions[i + 2] - p[2]);
      if (e < d) { d = e; best = i / 3; }
    }
    return best;
  };
  const dominant = (v) => rig.bones[influences[v].boneIndices[influences[v].weights.indexOf(Math.max(...influences[v].weights))]].id;
  assert.equal(dominant(nearest([.7, 1.42, 0])), 'elbow.L', 'forearm vertex');
  assert.equal(dominant(nearest([.13, .3, 0])), 'knee.L', 'shin vertex');
  assert.equal(dominant(nearest([-.13, .3, 0])), 'knee.R', 'mirrored shin vertex');
});

test('a skeleton is bound once and cannot be edited afterwards', () => {
  const s = startRigSession(figure().positions);
  bindSkeleton(s);
  assert.throws(() => bindSkeleton(s), /already bound/);
  assert.throws(() => moveJoint(s, 'head', [0, 1.7, 0]), /already bound/);
});

test('an invalid skeleton cannot be bound and the session stays editable', () => {
  const s = startRigSession(figure().positions);
  moveJoint(s, 'knee.L', [.13, 1.6, 0]);
  assert.throws(() => bindSkeleton(s), /Cannot bind/);
  assert.equal(s.bound, false);
  moveJoint(s, 'knee.L', [.13, .5, 0]);
  assert.doesNotThrow(() => bindSkeleton(s));
});

test('arms-down starter keeps hands and elbows below shoulders and within an upright body', () => {
  const { positions } = figure();
  const narrow = positions.map((value, i) => i % 3 === 0 ? value * .48 + 3 : value);
  const draft = startRigSession(narrow, 'a');
  assert.deepEqual(validateSkeleton(draft.joints, narrow), []);
  for (const s of ['.L', '.R']) {
    assert.ok(draft.joints['hand' + s][1] < draft.joints['elbow' + s][1]);
    assert.ok(draft.joints['elbow' + s][1] < draft.joints['shoulder' + s][1]);
  }
  assert.throws(() => startRigSession(narrow, 'bad'), /pose/i);
});


function loweredCharacter(bodyType, angles, offset=[0,0,0]) {
  const { marks, meshes } = createCharacter({ bodyType });
  const height = marks.height, start = marks['shoulder.L'], sx = start[0], sy = start[1];
  const convert = ([x,y,z], sd) => {
    const angle = angles[sd === 1 ? 0 : 1] * Math.PI / 180;
    const delta = (sd * x - sx), dy = y - sy;
    return [sd * (sx + delta * Math.cos(angle) + dy * Math.sin(angle)), sy - delta * Math.sin(angle) + dy * Math.cos(angle), z + delta * .13];
  };
  const points = meshes[0].positions.slice();
  for (let i = 0; i < points.length; i += 3) {
    const p = Array.from(points.subarray(i,i+3));
    const q = p[1] >= sy - height * .034 && Math.abs(p[0]) >= sx - .001 ? convert(p, Math.sign(p[0])) : p;
    points.set(q.map((v,a)=>v+offset[a]),i);
  }
  const length = sy - marks['wrist.L'][1], arms = {};
  for (const sd of [1,-1]) for (const [name,along] of [['shoulder',0],['elbow',.52],['hand',1]]) {
    arms[name + (sd === 1 ? '.L' : '.R')] = convert([sd * (sx + along * length),sy,0],sd).map((v,a)=>v+offset[a]);
  }
  return { positions: points, arms, height };
}

test('detects lowered arms from the generated mesh, including depth and different side angles', () => {
  for (const [body,angles,offset] of [['average',[38,45],[3,-2,1]],['slim',[48,54],[0,0,0]],['heavy',[42,49],[-2,4,-1]]]) {
    const { positions, arms, height } = loweredCharacter(body,angles,offset);
    const session = startRigSession(positions,'a');
    assert.equal(session.fit,'arms-inferred',body);
    assert.deepEqual(validateSkeleton(session.joints,positions),[]);
    for(const [joint,goal] of Object.entries(arms)){
      const point = session.joints[joint];
      assert.ok(Math.hypot(...point.map((v,i)=>v-goal[i])) < .055 * height,
        `${body} ${joint} expected ${goal.map(x=>x.toFixed(3))}, got ${point.map(x=>x.toFixed(3))}`);
    }
  }
});

test('uncertain arms-down silhouette keeps an editable template instead of inferring a false pose', () => {
  for(const angles of [[0,0],[0,49],[82,82]]) {
    const { positions } = loweredCharacter('average',angles);
    const session = startRigSession(positions,'a');
    assert.equal(session.fit,'arms-template',angles.join(', '));
    assert.deepEqual(validateSkeleton(session.joints,positions),[]);
    const point = session.joints['hand.R'];
    moveJoint(session,'hand.R',[point[0],point[1]-.01,point[2]]);
    assert.doesNotThrow(()=>bindSkeleton(session));
  }
});

test('arms-down preview fits the separated stance instead of leaving legs at full-width template offsets', () => {
  const { positions, height } = loweredCharacter('average',[42,42]);
  // Arms and body keep their original width; open the stance and offset each
  // shin differently in depth, like an imported figure standing at rest.
  function offset(x,y) {
    const drop = Math.max(0,.52 - y / height);
    return [Math.sign(x) * drop * .22 * height,(x > 0 ? -.20 : .28) * drop * height];
  }
  for(let i=0;i<positions.length;i+=3) {
    const [x,y,z] = positions.subarray(i,i+3);
    if(y > height * .52 || Math.abs(x) < .015 * height || Math.abs(x) > .24*height) continue;
    const [dx,dz] = offset(x,y);
    positions[i] += dx; positions[i+2] += dz;
  }
  const session = startRigSession(positions,'a');
  assert.equal(session.lowerFit,'legs-inferred');
  assert.deepEqual(validateSkeleton(session.joints,positions),[]);
  for (const suffix of ['.L','.R']) for (const [name,level] of [['knee',.28],['foot',.06]]) {
    const x = (suffix === '.L' ? 1 : -1) * .095 * height;
    const [dx,dz] = offset(x,height*level), p = session.joints[name+suffix];
    assert.ok(Math.abs(p[0] - x - dx) < height*.024 && Math.abs(p[2]-dz) < height*.026,name+suffix+': '+p.join(','));
  }
});

test('where the legs meet the centerline the lower fit keeps editable template joints', () => {
  const { positions, height } = loweredCharacter('average',[42,42]);
  for(let i=0;i<positions.length;i+=3) if(positions[i+1]<height*.49) positions[i]*=.22;
  const session = startRigSession(positions,'a');
  assert.equal(session.lowerFit,'legs-template');
  assert.deepEqual(session.joints['knee.L'],templateJoints(positions)['knee.L']);
  assert.ok(!session.bound);
});

test('toe slices never stand in for the pelvis of the six original body presets',()=>{
  for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
    const {meshes,marks}=createCharacter({bodyType});
    const positions=meshes[0].positions,joints=inferJoints(positions);
    assert.deepEqual(validateSkeleton(joints,positions),[],bodyType);
    assert.ok(Math.abs(joints.hips[1]-marks['hip.L'][1])<.04*marks.height,`${bodyType}: hips landed at ${joints.hips[1]}`);
    assert.ok(Math.abs(joints['knee.L'][1]-marks['knee.L'][1])<.025*marks.height,`${bodyType}: knee landed at ${joints['knee.L'][1]}`);
  }
});

test('an off-center hand does not move the pelvis centerline used for stance fitting', () => {
  const positions=[];
  const ring=(x,y,r)=>{
    for(let i=0;i<16;i++) {
      const a=i*Math.PI/8;
      positions.push(x+r*Math.cos(a),y,r*Math.sin(a));
    }
  };
  for(const y of [.03,.115,.27,.44]) for(const x of [.11,-.11]) ring(x,y,.047);
  for(const y of [.5,.6,.72,.8]) ring(0,y,.12);
  for(const y of [.9,.95,1]) ring(0,y,.065);
  ring(.64,.64,.02);
  ring(-.49,.64,.02);
  const draft=startRigSession(positions,'a');
  assert.equal(draft.lowerFit,'legs-inferred');
  assert.deepEqual(validateSkeleton(draft.joints,positions),[]);
  assert.ok(Math.abs(draft.joints.hips[0])<.001);
  assert.ok(Math.abs(draft.joints['knee.L'][0]-.11)<.001);
  assert.ok(Math.abs(draft.joints['knee.R'][0]+.11)<.001);
});

test('dense separated bent arms fit their actual elbows and wrists',()=>{
  const positions=[];
  const ring=(x,y,z,r)=>{
    for(let i=0;i<24;i++){
      const a=i*Math.PI/12;
      positions.push(x+r*Math.cos(a),y,z+r*Math.sin(a));
    }
  };
  for(const y of [.04,.11,.27,.44]){ring(.1,y,0,.045);ring(-.1,y,0,.045);}
  for(const y of [.51,.58,.64,.71,.75,.79])ring(0,y,0,.118);
  for(const y of [.88,.95,1])ring(0,y,0,.055);
  for(const side of [-1,1]){
    for(const [start,end,r] of [[[.124,.818,0],[.288,.654,.04],.018],[[.288,.654,.04],[.37,.454,.208],.016]]){
      for(let i=0;i<=45;i++){
        const t=i/45,q=start.map((p,j)=>p+(end[j]-p)*t);
        ring(side*q[0],q[1],q[2],r);
      }
    }
  }
  const s=startRigSession(positions,'a');
  assert.equal(s.fit,'arms-inferred');
  for (const [side,suffix] of [[1,'.L'],[-1,'.R']]){
    for (const [j,wanted,tolerance] of [['elbow',[side*.288,.654,.04],.02],['hand',[side*.347,.511,.161],.025]]){
      const got=s.joints[j+suffix];
      assert.ok(Math.hypot(...got.map((v,i)=>v-wanted[i]))<tolerance,`${j+suffix}: ${got}`);
    }
  }
  assert.deepEqual(validateSkeleton(s.joints,positions),[]);
});
