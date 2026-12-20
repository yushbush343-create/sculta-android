import { bindSkeleton, moveJoint, startRigSession } from '../app/src/main/assets/js/autorig.mjs';
import { sampleEditable } from '../app/src/main/assets/js/animation-editor.mjs';
import { sampleAnimationTrack } from '../app/src/main/assets/js/animation-core.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { animateCharacter, buildBody, createCharacter, exportCharacterFbx, openCharacter, poseAt, rigCharacter, saveCharacter } from '../app/src/main/assets/js/character-workflow.mjs';
import { unpackProject } from '../app/src/main/assets/js/project-core.mjs';

const spec = { name: 'Mira', bodyType: 'athletic', face: { eyeSize: .4, noseWidth: -.3, lipFullness: .5 }, skinTone: 'tan' };
const made = () => animateCharacter(rigCharacter(createCharacter(spec)));
const width = (c) => { const p = c.meshes[0].positions; let lo = Infinity, hi = -Infinity; for (let i = 0; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); } return hi - lo; };

test('a character has a valid body and hair mesh in human proportions', () => {
  const c = createCharacter(spec);
  assert.deepEqual(c.anatomyIssues, []);
  assert.deepEqual(c.meshes.map((m) => m.name), ['Body', 'Hair', 'Sclera', 'Iris', 'Pupil', 'Cornea', 'Mouth', 'Teeth']);
  for (const m of c.meshes) {
    assert.ok(m.positions.every(Number.isFinite));
    assert.ok(Math.max(...m.indices) < m.positions.length / 3);
    assert.equal(m.indices.length % 3, 0);
  }
  let top = -Infinity, bottom = Infinity;
  for (let i = 1; i < c.meshes[0].positions.length; i += 3) {
    top = Math.max(top, c.meshes[0].positions[i]); bottom = Math.min(bottom, c.meshes[0].positions[i]);
  }
  assert.ok(Math.abs(bottom) < 1e-6, 'heels rest on the floor');
  assert.ok(Math.abs(top - 1.75 * c.marks.crown[1] / c.marks.height) < .05, 'the figure stands as tall as asked');
});

test('body type, face settings and skin tone change the result', () => {
  assert.ok(width(createCharacter({ bodyType: 'slim' })) !== width(createCharacter({ bodyType: 'heavy' })));
  const plain = createCharacter({}), styled = createCharacter({ face: { eyeSize: 1, noseLength: 1 } });
  assert.ok(plain.meshes[0].positions.some((v, i) => v !== styled.meshes[0].positions[i]));
  assert.notDeepEqual(createCharacter({ skinTone: 'fair' }).meshes[0].material.color, createCharacter({ skinTone: 'deep' }).meshes[0].material.color);
});

test('face features keep the head symmetric', () => {
  const p = createCharacter(spec).meshes[0].positions;
  let sum = 0; for (let i = 0; i < p.length; i += 3) sum += p[i];
  assert.ok(Math.abs(sum / (p.length / 3)) < 1e-3, `mean x is ${sum / (p.length / 3)}`);
});

test('bad specs are refused with a clear reason', () => {
  assert.throws(() => createCharacter({ name: ' ' }), TypeError);
  assert.throws(() => createCharacter({ heightMeters: 5 }), RangeError);
  assert.throws(() => createCharacter({ bodyType: 'giant' }), /Unknown body type/);
  assert.throws(() => createCharacter({ face: { eyeSize: 9 } }), RangeError);
});

test('rigging finds a valid humanoid skeleton and normalized skin weights', () => {
  const c = rigCharacter(createCharacter(spec));
  assert.equal(c.rig.bones.length, 17);
  assert.equal(c.influences.length, c.meshes[0].positions.length / 3);
  for (const inf of c.influences) assert.ok(Math.abs(inf.weights.reduce((a, b) => a + b, 0) - 1) < 1e-5);
  const ids = c.rig.bones.map((b) => b.id);
  const dominant = (v) => ids[c.influences[v].boneIndices[c.influences[v].weights.indexOf(Math.max(...c.influences[v].weights))]];
  const p = c.meshes[0].positions;
  let hand = 0; for (let v = 0; v < p.length / 3; v++) if (p[v * 3] > p[hand * 3]) hand = v;
  assert.ok(['hand.L', 'elbow.L'].includes(dominant(hand)), `fingertip vertex is driven by ${dominant(hand)}`);
});

test('animating needs a rig, and the wave raises the arm', () => {
  assert.throws(() => animateCharacter(createCharacter(spec)), /Rig the character/);
  const c = made();
  const at = (t) => poseAt(c, t).find((p) => p.boneId === 'shoulder.L').transform.quaternion;
  assert.deepEqual(at(0).map((v) => Math.round(v * 1e6) / 1e6), [0, 0, 0, 1]);
  assert.ok(Math.abs(at(1)[2]) > .4, 'arm is raised at the midpoint');
  assert.throws(() => animateCharacter(rigCharacter(createCharacter(spec)), { duration: 0 }), RangeError);
});

test('saving and reopening restores the same character, weights and animation', () => {
  const c = made(), file = saveCharacter(c), back = openCharacter(file);
  assert.equal(new DataView(file.buffer).getUint32(0, true), 0x35504353, 'a real Sculta project package');
  assert.deepEqual([...back.meshes[0].positions], [...c.meshes[0].positions]);
  assert.deepEqual(back.influences, c.influences);
  assert.equal(JSON.stringify(back.clip.tracks.map((t) => t.track)), JSON.stringify(c.clip.tracks.map((t) => t.track))); // JSON drops the sign of -0
  assert.deepEqual(poseAt(back, 1), poseAt(c, 1));
  const { project } = unpackProject(file);
  assert.equal(project.name, 'Mira');
  assert.equal(project.rigs[0].bones.length, 17);
  assert.equal(project.rigs[0].tracks.length, 2);
});

test('saving requires a finished character and damaged or foreign files are rejected', () => {
  assert.throws(() => saveCharacter(createCharacter(spec)), /Rig and animate/);
  const file = saveCharacter(made());
  const flipped = Uint8Array.from(file); flipped[flipped.length - 20] ^= 0xff;
  assert.throws(() => openCharacter(flipped), /damaged/);
  assert.throws(() => openCharacter(file.subarray(0, 40)), Error);
});

test('exporting writes every mesh and material to FBX', () => {
  const c = made(), fbx = exportCharacterFbx(c);
  assert.match(fbx, /Geometry::Body/);
  assert.match(fbx, /Geometry::Hair/);
  assert.match(fbx, /Material::Skin/);
  assert.ok(fbx.includes(`Vertices: *${c.meshes[0].positions.length}`));
});

test('the whole pipeline: create, rig, animate, save, reopen, export', () => {
  const reopened = openCharacter(saveCharacter(made()));
  const fbx = exportCharacterFbx(reopened);
  assert.ok(fbx.includes(`Vertices: *${reopened.meshes[0].positions.length}`));
  assert.equal(poseAt(reopened, .5).length, 17);
});

test('character playback respects editable curves before and after reopening', () => {
  const c = made(), time = .125;
  const track = c.clip.tracks[0];
  const expected = sampleEditable(track, time);
  const linear = sampleAnimationTrack(track.track, time);
  assert.notDeepEqual(expected.quaternion, linear.quaternion);
  for (const character of [c, openCharacter(saveCharacter(c))]) {
    const pose = poseAt(character, time);
    assert.deepEqual(pose.find(p => p.boneId === track.track.objectId).transform, expected);
    const rest = character.rig.bones.find(b => !character.clip.tracks.some(t => t.track.objectId === b.id));
    assert.deepEqual(pose.find(p => p.boneId === rest.id).transform, rest.restTransform);
  }
});

test('reopening keeps a manually corrected bind pose and does not infer it again', () => {
  const c = createCharacter(spec);
  const session = startRigSession(c.meshes[0].positions);
  const hand = session.joints['hand.L'].slice();
  hand[0] -= .04;
  moveJoint(session, 'hand.L', hand, { mirror: true });
  const customized = animateCharacter({ ...c, ...bindSkeleton(session), joints: session.joints });
  const stored = openCharacter(saveCharacter(customized));
  assert.deepEqual(stored.joints, customized.joints);
  assert.equal(stored.rig.bones[stored.rig.boneIndexById.get('hand.L')].restTransform.position[0],
    customized.rig.bones[customized.rig.boneIndexById.get('hand.L')].restTransform.position[0]);
  assert.deepEqual(stored.influences, customized.influences);
});

test('saved geometry stays authoritative if a character is reopened after the generator changes', () => {
  const c = made();
  c.meshes[0].positions[1] += .012;
  c.meshes[1].positions[4] -= .003;
  const restored = openCharacter(saveCharacter(c));
  assert.deepEqual(restored.meshes[0].positions, c.meshes[0].positions);
  assert.deepEqual(restored.meshes[1].positions, c.meshes[1].positions);
});

test('all original-character body presets still bind at the slider limits', () => {
  for (const bodyType of ['average', 'slim', 'athletic', 'heavy', 'petite', 'child']) {
    for (const value of [75, 125]) {
      const proportions = { height: 100, legs: Math.min(value, 122), arms: Math.min(value, 113),
        neck: value, shoulders: value, hips: value, waist: value };
      const c = rigCharacter(createCharacter({ bodyType, proportions }));
      assert.equal(c.rig.bones.length, 17, `${bodyType} at ${value}%`);
    }
  }
});

test('generated head, hands and shoes have faces over the exposed ends', () => {
  const marks = createCharacter(spec).marks, body = buildBody(marks), pos = body.positions, indices = body.indices;
  let xMax = 0, yMax = 0;
  for (let i = 0; i < pos.length; i += 3) {
    xMax = Math.max(xMax, pos[i]);
    yMax = Math.max(yMax, pos[i+1]);
  }
  const cap = (axis, plane) => {
    for (let i = 0; i < indices.length; i += 3) {
      if ([indices[i],indices[i+1],indices[i+2]].every(v=>Math.abs(pos[v*3+axis]-plane)<1e-6)) return true;
    }
    return false;
  };
  assert.equal(Array.from(pos).filter((v,i)=>i%3===1&&v===yMax).length,1,'crown apex');
  assert.ok(cap(0,xMax)&&cap(0,-xMax),'hands');
  assert.ok(!cap(1,body.head.neckTop),'the connected neck has no internal cap');
  assert.ok(cap(1,0),'flat soles');
});

test('hair guide edits change the generated cards and UVs survive the project round trip',()=>{
  const options={bodyType:'athletic',hair:{strands:20,length:.15}};
  const before=createCharacter(options);
  const after=createCharacter({...options,hair:{...options.hair,edits:[{guide:1,point:3,delta:[.025,-.04,0]}]}});
  assert.notDeepEqual(after.meshes[1].positions,before.meshes[1].positions);
  assert.deepEqual(after.groom.guides[1].points[0],before.groom.guides[1].points[0]);
  assert.equal(after.meshes[1].uvs.length,after.meshes[1].positions.length/3*2);
  const file=saveCharacter(animateCharacter(rigCharacter(after)));
  const loaded=openCharacter(file);
  assert.deepEqual(loaded.meshes[1].positions,after.meshes[1].positions);
  assert.deepEqual(loaded.meshes[1].uvs,after.meshes[1].uvs);
  assert.equal(loaded.meshes[1].scalpBase,true);
});

test('face layers track presets, survive save and keep legacy two-part saves readable', () => {
  const base = createCharacter();
  const styled = createCharacter({ irisColor: '#914527', face: { eyeSpacing: 1, eyeSize: 1, mouthWidth: 1 } });
  const part = (c, name) => c.meshes.find(m => m.name === name);
  assert.notDeepEqual(part(styled, 'Iris').material.color, part(base, 'Iris').material.color);
  assert.notDeepEqual(part(styled, 'Sclera').positions, part(base, 'Sclera').positions);
  assert.notDeepEqual(part(styled, 'Body').positions, part(base, 'Body').positions);
  assert.equal(part(styled, 'Cornea').material.transparent, true);
  assert.equal(part(styled, 'Cornea').material.opacity, .12);
  const roundTrip = c => openCharacter(saveCharacter(animateCharacter(rigCharacter(c))));
  assert.deepEqual(roundTrip(styled).meshes, styled.meshes);
  const legacy = createCharacter({ facialDetails: false });
  delete legacy.spec.facialDetails; // Reproduce the metadata and mesh list stored before this feature.
  assert.deepEqual(roundTrip(legacy).meshes.map(m => m.name), ['Body', 'Hair']);
  assert.match(exportCharacterFbx(styled), /Geometry::Teeth/);
});

test('original skin swatches enter the renderer in linear light exactly once', async () => {
  const { SKIN_TONES, hexToLinearRgb } = await import('../app/src/main/assets/js/character-materials.mjs');
  for (const tone of ['porcelain', 'medium', 'deep']) {
    const body = createCharacter({ skinTone: tone }).meshes[0];
    assert.deepEqual(body.material.color, hexToLinearRgb(SKIN_TONES[tone]));
  }
});

test('generated torso and limb stations meet at shared manifold rings',()=>{
 for(const bodyType of ['average','heavy','petite']){
  const {marks}=createCharacter({bodyType,hair:{strands:2}});
  const {positions,indices}=buildBody(marks),edges=new Map();
  for(let i=0;i<indices.length;i+=3)for(let j=0;j<3;j++){
   const a=indices[i+j],b=indices[i+(j+1)%3],k=[Math.min(a,b),Math.max(a,b)].join(',');
   const uses=edges.get(k)??[];uses.push([a,b]);edges.set(k,uses);
  }
  assert.ok([...edges.values()].every(e=>e.length<3&&
    (e.length===1||e[0][0]===e[1][1]&&e[0][1]===e[1][0])),bodyType+' edge orientation and incidence');
  const check=(axis,where,label,include=()=>true)=>{
   let n=0;
   for(const uses of edges.values()){
    const [a,b]=uses[0],range=v=>Math.abs(positions[v*3+axis]-where)<1e-6&&include(v);
    if(!range(a)||!range(b))continue;
    n++;
    assert.equal(uses.length,2,bodyType+' '+label+' seam has an open edge');
   }
   assert.ok(n>=12,bodyType+' '+label+' needs a real 12-edge ring');
  };
  check(1,marks['waist.L'][1],'waist');
  check(1,marks['chest.L'][1],'chest');
  check(1,marks['shoulder.L'][1],'torso to neck collar');
  check(1,marks['knee.L'][1],'knees');
  check(1,marks['ankle.L'][1],'ankles');
  const [shoulder,y]=marks['shoulder.L'],arm=y-marks['wrist.L'][1];
  for(const sign of [1,-1]){
   check(0,sign*(shoulder+arm*.52),'elbow');
   check(0,sign*(shoulder+arm),'wrist');
  }
 }
});

test('body templates have a shallower torso and a tapered calf instead of round pipes',()=>{
 const c=createCharacter({...spec,hair:{strands:2}}), {marks}=c,p=buildBody(marks).positions;
 const section=(height,side=0)=>{
  const points=[];
  for(let i=0;i<p.length;i+=3)if(Math.abs(p[i+1]-height)<1e-6&&(!side||Math.sign(p[i])===side))
    points.push([p[i],p[i+2]]);
  assert.ok(points.length>=12);
  return [0,1].map(k=>Math.max(...points.map(v=>v[k]))-Math.min(...points.map(v=>v[k])));
 };
 for(const part of ['waist','chest']){
  const [width,depth]=section(marks[part+'.L'][1]);
  assert.ok(depth<width*.82&&depth>width*.51,part+' should be shallower than it is wide');
 }
 const knee=marks['knee.L'][1],ankle=marks['ankle.L'][1];
 const calf=section(knee+(ankle-knee)*.25,1),nearAnkle=section(ankle,1);
 assert.ok(calf[1]>nearAnkle[1]*1.4,'calf profile should broaden above the ankle');
});

test('each jaw rim edge shares skin with the neck below rather than an internal cap',()=>{
 for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
  const {marks}=createCharacter({bodyType,hair:{strands:2}});
  const {head,positions,indices}=buildBody(marks);
  const rim=new Map();
  for(let k=0;k<head.segments;k++){
   const a=head.firstVertex+k,b=head.firstVertex+(k+1)%head.segments;
   rim.set(Math.min(a,b)+':'+Math.max(a,b),[]);
  }
  for(let i=0;i<indices.length;i+=3)for(let j=0;j<3;j++){
   const a=indices[i+j],b=indices[i+(j+1)%3],c=indices[i+(j+2)%3];
   rim.get(Math.min(a,b)+':'+Math.max(a,b))?.push({direction:Math.sign(b-a),height:positions[c*3+1]});
  }
  for(const pair of rim.values()){
   assert.equal(pair.length,2);
   assert.equal(pair[0].direction,-pair[1].direction);
   assert.ok(pair.some(face=>face.height<head.chinY-1e-5),bodyType+' jaw rim needs a skin face below it');
   assert.ok(pair.some(face=>face.height>head.chinY+1e-5),bodyType+' jaw rim needs a skin face above it');
  }
 }
});

test('extreme face sliders do not move the neck ring or collapse its jaw bridge',()=>{
 for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
  const character=createCharacter({bodyType,hair:{strands:2},facialDetails:false,
   face:{chinLength:-1,jawWidth:-1,cheekFullness:1,mouthWidth:-1,lipFullness:1}});
  const raw=buildBody(character.marks),body=character.meshes[0];
  const {firstVertex,segments,neckTop}=raw.head;
  for(let i=firstVertex-12;i<firstVertex;i++)
   assert.deepEqual(body.positions.slice(3*i,3*i+3),raw.positions.slice(3*i,3*i+3));
  for(let i=firstVertex;i<firstVertex+segments;i++)
   assert.ok(body.positions[3*i+1]>neckTop,bodyType+' chin must remain above the neck ring');
  for(let slot=0;slot<body.indices.length;slot+=3){
   const corners=Array.from(body.indices.slice(slot,slot+3));
   if(!corners.some(id=>id>=firstVertex-12&&id<firstVertex)||!corners.some(id=>id>=firstVertex&&id<firstVertex+segments))continue;
   const [a,b,c]=corners.map(id=>body.positions.slice(3*id,3*id+3));
   const u=b.map((v,i)=>v-a[i]),v=c.map((v,i)=>v-a[i]);
   const area=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
   assert.ok(area>1e-8,bodyType+' bridge triangles must retain nonzero area');
  }
 }
});

test('both generated feet rest on connected flat soles without overrunning the leg profile',()=>{
 for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
  const {marks}=createCharacter({bodyType,hair:{strands:2}}),{positions,indices}=buildBody(marks);
  const soles=[0,0],zBounds=[Infinity,-Infinity];
  for(let i=0;i<indices.length;i+=3){
   const [a,b,c]=Array.from(indices.slice(i,i+3),id=>positions.slice(id*3,id*3+3));
   if(![a,b,c].every(v=>Math.abs(v[1])<1e-6))continue;
   const signedY=(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]);
   assert.ok(signedY<0,bodyType+' floor faces should point down');
   const left=a[0]>0;
   assert.ok([b,c].every(v=>(v[0]>0)===left));
   soles[+left]++;
  }
  for(let i=0;i<positions.length;i+=3){
   assert.ok(positions[i+1]>=-1e-7);
   if(positions[i+1]<=marks['ankle.L'][1]){
    zBounds[0]=Math.min(zBounds[0],positions[i+2]);zBounds[1]=Math.max(zBounds[1],positions[i+2]);
   }
  }
  assert.deepEqual(soles,[10,10],bodyType+' two closed polygonal soles');
  assert.ok(zBounds[0]<=-.029*marks.height&&zBounds[1]>=.139*marks.height);
 }
});

test('the neutral pelvis joins both legs to one closed head-torso skin component',async()=>{
 const {buildSculptConnectivity}=await import('../app/src/main/assets/js/sculpt-connectivity.mjs');
 for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
  const {marks}=createCharacter({bodyType,hair:{strands:2}}),{positions,indices,head}=buildBody(marks);
  const topo=buildSculptConnectivity(positions,indices);
  assert.equal(topo.boundaryCount,0,bodyType+' pelvis must not leave torso or thigh holes');
  const root=topo.faces.findIndex(f=>f.includes(head.firstVertex));
  const visited=new Set([root]),ids=new Set(),queue=[root];
  for(let i=0;i<queue.length;i++)for(let j=0;j<3;j++){
   ids.add(topo.faces[queue[i]][j]);
   const neighbor=Math.floor(topo.twin[queue[i]*3+j]/3);
   if(!visited.has(neighbor)){visited.add(neighbor);queue.push(neighbor);}
  }
  assert.ok([...ids].some(id=>positions[id*3+1]===0&&positions[id*3]>0));
  assert.ok([...ids].some(id=>positions[id*3+1]===0&&positions[id*3]<0));
 }
});

test('the six templates have one closed neutral skin through both shoulders',async()=>{
 const {buildSculptConnectivity}=await import('../app/src/main/assets/js/sculpt-connectivity.mjs');
 for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
  const {marks}=createCharacter({bodyType,hair:{strands:2}}),{positions,indices,head}=buildBody(marks);
  const topology=buildSculptConnectivity(positions,indices);
  assert.equal(topology.boundaryCount,0);
  const start=topology.vertexFaces[head.firstVertex][0],visited=new Set([start]),queue=[start];
  for(let i=0;i<queue.length;i++)for(let j=0;j<3;j++){
   const neighbor=Math.floor(topology.twin[queue[i]*3+j]/3);
   if(!visited.has(neighbor)){visited.add(neighbor);queue.push(neighbor);}
  }
  assert.equal(visited.size,topology.faces.length,bodyType+' both arms must share the torso skin');
 }
});

test('the six body templates taper the forearm into a broad thin palm and rounded hand tip',async()=>{
 const {anatomyLandmarks,proportionControls,BODY_TYPES}=await import('../app/src/main/assets/js/anatomy.mjs');
 const {buildBody}=await import('../app/src/main/assets/js/character-workflow.mjs');
 for(const type of Object.keys(BODY_TYPES)){
  const m=anatomyLandmarks(proportionControls(type)),{height:h}=m;
  const {positions}=buildBody(m),[shoulder,y]=m['shoulder.L'],length=y-m['wrist.L'][1];
  const size=(x,sign)=>{
   const yz=[];
   for(let i=0;i<positions.length;i+=3)if(Math.abs(positions[i]-sign*x)<1e-6)yz.push([positions[i+1],positions[i+2]]);
   assert.equal(yz.length,12,type+' arm station at '+x);
   const extent=k=>Math.max(...yz.map(p=>p[k]))-Math.min(...yz.map(p=>p[k]));
   return [extent(0),extent(1)];
  };
  for(const sign of [1,-1]){
   const elbow=size(shoulder+length*.52,sign),forearm=size(shoulder+length*.65,sign);
   const wrist=size(shoulder+length,sign),palm=size(shoulder+length+h*.032,sign);
   const tip=size(shoulder+length+h*.10,sign);
   assert.ok(forearm[0]>elbow[0]&&forearm[0]>wrist[0]*1.2);
   assert.ok(palm[0]>wrist[0]&&palm[0]>palm[1]*1.7);
   assert.ok(tip[0]<palm[0]&&tip[1]<palm[1]);
  }
 }
});

test('profiled palms follow their hand joints rigidly while wrists retain a transition on every body preset',()=>{
 for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
  const c=rigCharacter(createCharacter({bodyType,facialDetails:false,hair:{strands:2}})),p=c.meshes[0].positions;
  const [shoulder,y]=c.marks['shoulder.L'],wrist=shoulder+y-c.marks['wrist.L'][1],h=c.marks.height;
  for(const [sign,suffix] of [[1,'L'],[-1,'R']]){
   const hand=c.rig.boneIndexById.get('hand.'+suffix);
   const weight=i=>{const a=c.influences[i];return a.weights[a.boneIndices.indexOf(hand)]??0;};
   const palm=[],transition=[],opposite=[];
   for(let i=0;i<p.length/3;i++){
    const x=p[3*i]*sign;
    if(x>wrist+h*.055)palm.push(weight(i));
    if(Math.abs(x-wrist)<h*.005)transition.push(weight(i));
    if(x<-wrist-h*.055)opposite.push(weight(i));
   }
   assert.ok(palm.length>=20&&palm.every(w=>w===1),bodyType+' palm '+suffix);
   assert.ok(transition.length>=10&&transition.every(w=>w>0&&w<1),bodyType+' wrist '+suffix);
   assert.ok(opposite.length>=20&&opposite.every(w=>w===0),bodyType+' opposite hand '+suffix);
  }
 }
});

test('generated soles follow only their own foot joints while ankles blend into the lower leg',()=>{
 for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
  const c=rigCharacter(createCharacter({bodyType,facialDetails:false,hair:{strands:2}})),p=c.meshes[0].positions,h=c.marks.height;
  const ankle=c.marks['ankle.L'][1];
  for(const [sign,suffix] of [[1,'L'],[-1,'R']]){
   const foot=c.rig.boneIndexById.get('foot.'+suffix),sole=[],joint=[];
   for(let i=0;i<p.length/3;i++){
    if(p[3*i]*sign<=.025*h)continue;
    const y=p[3*i+1],a=c.influences[i],w=a.weights[a.boneIndices.indexOf(foot)]??0;
    if(y<.012*h)sole.push(w);
    if(Math.abs(y-ankle)<.003*h)joint.push(w);
   }
   assert.ok(sole.length>=24&&sole.every(w=>w===1),bodyType+' sole '+suffix);
   assert.ok(joint.length>=10&&joint.every(w=>w>0&&w<1),bodyType+' ankle '+suffix);
  }
 }
});

test('optional modeled thumbs branch from both palms and remain on the 17-bone hand rig',async()=>{
 const {createCharacter,rigCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildSculptConnectivity}=await import('../app/src/main/assets/js/sculpt-connectivity.mjs');
 for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
  const options={bodyType,facialDetails:false,hair:{strands:1}};
  const base=createCharacter(options),character=createCharacter({...options,detailHands:true});
  const {positions,indices}=character.meshes[0],h=character.marks.height;
  assert.ok(positions.length>base.meshes[0].positions.length,bodyType);
  const t=buildSculptConnectivity(positions,indices);
  assert.equal(t.boundaryCount,0);
  assert.ok(t.vertexFaces.every(ids=>ids.length),bodyType+' orphan');
  const r=rigCharacter(character);
  assert.equal(r.rig.bones.length,17);
  const wrist=base.marks['shoulder.L'][0]+base.marks['shoulder.L'][1]-base.marks['wrist.L'][1];
  for(const sign of [-1,1]){
   const thumb=[];
   for(let i=0;i<positions.length;i+=3)if(sign*positions[i]>wrist+.025*h&&positions[i+2]>.032*h)thumb.push(i);
   assert.ok(thumb.length>=10,bodyType+' thumb silhouette');
   const hand=r.rig.boneIndexById.get(sign>0?'hand.L':'hand.R');
   assert.ok(thumb.every(i=>{
    const influence=r.influences[i/3];
    return influence.weights[influence.boneIndices.indexOf(hand)]===1;
   }),bodyType+' thumb hand binding');
  }
 }
});
