import {buildMouthInterior} from './character-mouth-interior.mjs';
import {BASE_LAYER,buildHuman} from './human.mjs';
import {humanHair} from './human-hair.mjs';
import {supportsBlink} from './character-lid-fit.mjs';
import {copySpec} from './character-recipe.mjs';
// Phase 60: original-character production workflow, end to end and without a desktop:
// createCharacter -> rigCharacter -> animateCharacter -> saveCharacter -> openCharacter -> exportCharacterFbx.
// Everything is pure data, so it runs the same in the WebView on Android and in the Node tests.
import { anatomyLandmarks, checkAnatomy, jointsFromMarks, proportionControls } from './anatomy.mjs';
import { connectMouth } from './character-mouth-aperture.mjs';
import { applyFaceFeatures } from './facial.mjs';
import { buildFacialGeometry, originalFaceLandmarks } from './character-face-geometry.mjs';
import { tintSkinRegions, eyeMaterial, skinMaterial, teethMaterial, hexToLinearRgb } from './character-materials.mjs';
import { editGuide, generateCards, growStrands } from './hair.mjs';
import { buildScalpBase, scalpGroom } from './original-groom.mjs';
import { HUMANOID, bindSkeleton, startRigSession, validateSkeleton } from './autorig.mjs';
import { createRig } from './rigging-core.mjs';
import { smoothWeights, toDense, toInfluences, vertexNeighbors } from './weights.mjs';
import { createClip, createEditableTrack, sampleClip, setKeyCurve } from './animation-editor.mjs';
import { createProject, packProject, unpackProject } from './project-core.mjs';
import { exportAsciiFbx } from './fbx-export-core.mjs';
import { buildHead } from './character-head.mjs';

const FORMAT = 'sculta-character', VERSION = 1, RING = 12;
const DEFAULT_HAIR = { strands:80, length:.12, seed:1, curl:0, color:'#6f583e' };

// ---- create ---------------------------------------------------------------------------------------------------

function loft(points,radii,spans,{capEnd=false,omit=null}={}){
  const ring=RING, positions=[],indices=[];
  const stations=spans.reduce((a,b)=>a+b,0);
  for(let span=0;span<spans.length;span++){
    const a=points[span],b=points[span+1],ra=radii[span],rb=radii[span+1],steps=spans[span];
    const [au,av]=Array.isArray(ra)?ra:[ra,ra];
    const [bu,bv]=Array.isArray(rb)?rb:[rb,rb];
    const d=b.map((v,i)=>v-a[i]),length=Math.hypot(...d);
    if(length<1e-9)throw new RangeError('A body part has zero length.');
    const n=d.map(v=>v/length), seed=Math.abs(n[1])<.9?[0,1,0]:[1,0,0];
    const u=[n[1]*seed[2]-n[2]*seed[1],n[2]*seed[0]-n[0]*seed[2],n[0]*seed[1]-n[1]*seed[0]];
    const ul=Math.hypot(...u),U=u.map(v=>v/ul);
    const V=[n[1]*U[2]-n[2]*U[1],n[2]*U[0]-n[0]*U[2],n[0]*U[1]-n[1]*U[0]];
    // The next span supplies the shared ring and its orientation at an internal joint.
    const count=steps+(span===spans.length-1?1:0);
    for(let step=0;step<count;step++){
      const t=step/steps,ru=au+(bu-au)*t,rv=av+(bv-av)*t;
      for(let k=0;k<ring;k++){
        const ang=k/ring*Math.PI*2,cu=Math.cos(ang)*ru,sv=Math.sin(ang)*rv;
        for(let i=0;i<3;i++)positions.push(a[i]+d[i]*t+U[i]*cu+V[i]*sv);
      }
    }
  }
  for(let s=0;s<stations;s++)for(let k=0;k<ring;k++){
    if(omit?.(s,k))continue;
    const p=s*ring+k,q=s*ring+(k+1)%ring;
    indices.push(p,q,p+ring,q,q+ring,p+ring);
  }
  for(let k=1;k<ring-1;k++){
    if(capEnd){
      const end=stations*ring;
      indices.push(end,end+k,end+k+1);
    }
  }
  return {positions,indices};
}
// Edge loops around one knot of a loft (an elbow or knee) at signed
// multiples of the joint radius along the adjacent spans. Radii are
// interpolated along each span, so the rest surface is unchanged; the joint
// gains loops to bend over, and the far part of each span keeps its steps.
function jointLoops(points,radii,spans,knot,multiples){
  const pair=r=>Array.isArray(r)?r:[r,r],lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
  const r=pair(radii[knot]),delta=.6*(r[0]+r[1])/2;
  const P=points.slice(0,knot),R=radii.slice(0,knot),S=spans.slice(0,knot-1);
  const length=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
  const before=multiples.filter(m=>m<0).sort((a,b)=>a-b).map(m=>-m*delta)
    .filter(d=>d<.75*length(points[knot-1],points[knot]));
  const after=multiples.filter(m=>m>0).sort((a,b)=>a-b).map(m=>m*delta)
    .filter(d=>d<.75*length(points[knot],points[knot+1]));
  // span knot-1 -> knot (P already ends with knot-1)
  const lenA=length(points[knot-1],points[knot]);
  before.forEach((d,i)=>{const t=1-d/lenA;P.push(lerp(points[knot-1],points[knot],t));
    R.push(lerp(pair(radii[knot-1]),pair(radii[knot]),t));S.push(i?1:spans[knot-1]);});
  S.push(before.length?1:spans[knot-1]);
  P.push(points[knot]);R.push(radii[knot]);
  const lenB=length(points[knot],points[knot+1]);
  after.forEach(d=>{const t=d/lenB;P.push(lerp(points[knot],points[knot+1],t));
    R.push(lerp(pair(radii[knot]),pair(radii[knot+1]),t));S.push(1);});
  S.push(after.length?Math.max(1,spans[knot]-1):spans[knot]);
  P.push(...points.slice(knot+1));R.push(...radii.slice(knot+1));S.push(...spans.slice(knot+1));
  return {points:P,radii:R,spans:S};
}
function extendThumb(arm,side,height,row,col){
  // The front of a palm is a ten-edge socket shared with its skin. Round the
  // thumb as it leaves that rim, rather than overlapping a separate mesh.
  const rim=[];
  for(let i=0;i<=4;i++)rim.push(row*RING+(col+i)%RING);
  for(let i=4;i>=0;i--)rim.push((row+1)*RING+(col+i)%RING);
  const center=[0,1,2].map(axis=>rim.reduce((sum,id)=>sum+arm.positions[id*3+axis],0)/rim.length);
  let previous=rim;
  for(const [dx,dy,dz,rx,ry] of [[.004,-.003,.012,.009,.010],[.011,-.006,.025,.007,.008],[.016,-.008,.033,.004,.005]]){
    const start=arm.positions.length/3,ring=[];
    for(const id of rim){
      const u=(arm.positions[id*3]-center[0])/(height*.009),v=(arm.positions[id*3+1]-center[1])/(height*.012);
      const length=Math.hypot(u,v);
      ring.push(arm.positions.length/3);
      arm.positions.push(center[0]+height*(side*dx+rx*u/length),
        center[1]+height*(dy+ry*v/length),center[2]+dz*height);
    }
    for(let k=0;k<ring.length;k++){
      const next=(k+1)%ring.length;
      arm.indices.push(previous[k],previous[next],start+k,previous[next],start+next,start+k);
    }
    previous=ring;
  }
  const tip=arm.positions.length/3;
  arm.positions.push(center[0]+side*.017*height,center[1]-.009*height,center[2]+.035*height);
  for(let k=0;k<previous.length;k++)arm.indices.push(previous[k],previous[(k+1)%previous.length],tip);
  return arm;
}

function extendFoot(leg,x,ankle,height,footScale=1){
  // Shared downward-facing ankle ring, then an instep and a beveled flat sole.
  // The forefoot extends forward without tilting the ring through the floor.
  // footScale lengthens the toe/heel reach (Phase 4 feet control); width is unchanged.
  let previous=leg.positions.length/3-RING;
  for(const [y,toe0,heel0,width] of [[.72,.097,.028,.034],[.22,.14,.03,.039],[0,.132,.027,.035]]){
    const toe=toe0*footScale,heel=heel0*footScale;
    const first=leg.positions.length/3;
    for(let k=0;k<RING;k++){
      const theta=2*Math.PI*k/RING,c=Math.cos(theta),w=width*(.94+.09*(c+1)/2);
      leg.positions.push(x-height*w*Math.sin(theta),ankle*y,height*((toe-heel)+(toe+heel)*c)*.5);
      const q=(k+1)%RING;
      leg.indices.push(previous+k,previous+q,first+k,previous+q,first+q,first+k);
    }
    previous=first;
  }
  for(let k=1;k<RING-1;k++)leg.indices.push(previous,previous+k,previous+k+1);
  return leg;
}

function join(parts) {
  const positions = [], indices = [];
  for (const p of parts) { const o = positions.length / 3; positions.push(...p.positions); indices.push(...p.indices.map((i) => i + o)); }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

const ringIds=(start,count,offset=0)=>Array.from({length:count},(_,i)=>start+(i+offset)%count);

// Bridge ordered rim edges. Nonuniform lower ticks align the inner thigh
// edges with the shorter crotch seam rather than twisting the whole ring.
function stitchRings(lower,upper,ticks=Array.from({length:lower.length+1},(_,i)=>i)){
  const indices=[],loCount=lower.length,hiCount=upper.length,span=ticks[loCount];
  const lo=i=>lower[i%loCount],hi=i=>upper[i%hiCount];
  for(let a=0,b=0;a<loCount||b<hiCount;){
    if(a<loCount&&(b===hiCount||ticks[a+1]*hiCount<=(b+1)*span)){
      indices.push(lo(a),lo(a+1),hi(b));a++;
    }else {indices.push(lo(a),hi(b+1),hi(b));b++;}
  }
  return indices;
}

// A T-pose body built from the anatomy landmarks. Heads carry the face, so they get the extra detail.
export function buildBody(marks,{detailHands=false}={}) {
  const H = marks.height, P = (n) => marks[n];
  const parts = [], headH = marks.crown[1] - marks.chin[1], headR = headH * .42, hipX = P('hip.L')[0];
  // Shallower front-to-back cross sections preserve front-view width and joint landmarks.
  const widths=[hipX*1.15,P('waist.L')[0]*1.1,P('chest.L')[0]*1.2,P('shoulder.L')[0]*.85];
  const shoulderY=P('shoulder.L')[1],chinY=marks.chin[1],neckR=H*.04;
  const collarY=shoulderY+Math.min(H*.024,(chinY-shoulderY)*.45);
  const neckTop=chinY-Math.min(headH*.17,(chinY-collarY)*.5);
  // Taper the shoulder into a shared collar, leaving two side sockets.
  const bodySteps=[3,3,2,2,3],socketRow=bodySteps[0]+bodySteps[1]+bodySteps[2]-1;
  const socketCols=[7,1];
  parts.push(loft([...['crotch','waist','chest','shoulder'].map(id=>[0,P(id+'.L')[1],0]),
    [0,collarY,0],[0,neckTop,0]],
    [...widths.map((width,i)=>[width*[.73,.64,.72,.58][i],width]),
      [neckR*.86,neckR],headR*.45],bodySteps,
    {omit:(row,k)=>row===socketRow&&socketCols.some(col=>k>=col&&k<col+4)}));
  const head = { chinY, headH, headR, neckTop };
  const surface=buildHead(head,{capBottom:false});
  head.firstVertex=parts.reduce((n,p)=>n+p.positions.length/3,0);
  head.firstIndex=parts.reduce((n,p)=>n+p.indices.length,0);
  head.segments=surface.segments;
  head.vertexCount=surface.positions.length/3;
  parts.push(surface);
  const armLen=P('shoulder.L')[1]-P('wrist.L')[1],sx=P('shoulder.L')[0],y=P('shoulder.L')[1];
  // Phase 4: hand and foot lengths come from the anatomy landmarks so the
  // hands/feet controls move the mesh. Missing landmarks (legacy marks)
  // fall back to the original fixed fractions.
  const handScale=(P('fingertip.L')?P('wrist.L')[1]-P('fingertip.L')[1]:H*.10)/(H*.10);
  const footScale=(P('toe.L')?P('toe.L')[2]:H*.17)/(H*.17);
  const crotch=P('crotch.L')[1],thighTop=crotch-H*.028,legStarts=[],armStarts=[];
  for (const s of [1, -1]) {
    // Each arm starts beyond the chest and joins the open torso rim.
    armStarts.push(parts.reduce((n,p)=>n+p.positions.length/3,0));
    const shoulderX=Math.max(sx*.94,widths[2]+H*.01);
    const armAt=f=>[s*(sx+armLen*f),y,0],handAt=f=>[s*(sx+armLen+H*handScale*f),y,0];
    // Keep the original joint positions, but model distinct biceps, elbows,
    // forearm bellies, narrow wrists, palms and rounded closed hand ends.
    const armProfile=[[.023,.023],[.027,.029],[.020,.0215],[.024,.026],[.015,.020],
      [.012,.023],[.010,.021],[.006,.015]].map(pair=>pair.map(radius=>radius*H));
    const armKnots=jointLoops([[s*shoulderX,y-H*.004,0],armAt(.20),armAt(.52),armAt(.65),armAt(1),
      handAt(.032),handAt(.066),handAt(.10)],armProfile,[2,2,2,2,1,2,2],2,[-2,-1,1,2]);
    // The thumb grows from the first palm row (the span that starts at handAt(.032)).
    const thumbRow=armKnots.spans.slice(0,armKnots.points.length-3).reduce((a,b)=>a+b,0),thumbCol=s>0?10:4;
    const arm=loft(armKnots.points,armKnots.radii,armKnots.spans,{capEnd:true,
        omit:detailHands?(row,k)=>row===thumbRow&&(k-thumbCol+RING)%RING<4:null});
    parts.push(detailHands?extendThumb(arm,s,H*handScale,thumbRow,thumbCol):arm);
    const hx=s*hipX,knee=P('knee.L')[1],ankle=P('ankle.L')[1];
    const calf=knee+(ankle-knee)*.25;
    const legKnots=jointLoops([[hx,thighTop,0],[hx,knee,0],[hx,calf,0],[hx,ankle,0]],
      [[H*.049,H*.05],[H*.037,H*.04],[H*.047,H*.042],[H*.026,H*.028]],[4,1,3],1,[-2,-1,1,2]);
    const leg=loft(legKnots.points,legKnots.radii,legKnots.spans);
    legStarts.push(parts.reduce((n,p)=>n+p.positions.length/3,0));
    parts.push(extendFoot(leg,hx,ankle,H,footScale));
  }
  const center=parts.reduce((n,p)=>n+p.positions.length/3,0);
  parts.push({positions:[0,thighTop+H*.009,0],indices:[]});
  const {positions,indices}=join(parts);
  const bridge=stitchRings(ringIds(head.firstVertex-RING,RING),ringIds(head.firstVertex,head.segments,head.segments/2));
  const ticks=[0,1,2,3,4,5,6,9,12];
  // One shared front-to-back crotch seam splits the torso rim into two thigh sockets.
  bridge.push(...stitchRings([0,11,10,9,8,7,6,center],ringIds(legStarts[0],RING,6),ticks),
    ...stitchRings([6,5,4,3,2,1,0,center],ringIds(legStarts[1],RING),ticks));
  for(const [i,col] of socketCols.entries()){
    const low=socketRow*RING+col,high=(socketRow+1)*RING+col;
    const socket=[low,low+1,low+2,low+3,low+4,high+4,high+3,high+2,high+1,high];
    bridge.push(...stitchRings(socket,ringIds(armStarts[i],RING,1),[0,1,2,3,4,6,7,8,9,10,12]));
  }
  const skin=new Uint32Array(indices.length+bridge.length);
  skin.set(indices);skin.set(bridge,indices.length);
  return {positions,indices:skin,head};
}

function faceLandmarks({ chinY, headH, headR }) {
  const z = headR * .8, at = (x, f, zf = 1) => [x * headR * .8, chinY + f * headH, z * zf];
  return { eye: at(.4, .55), brow: at(.4, .66), nose: at(0, .4), mouth: at(0, .22), cheek: at(.65, .35, .85), jaw: at(.7, .08, .6), chin: at(0, .02) };
}

function characterSurfaces(spec) {
  const skin = skinMaterial({ tone: spec.skinTone }), eyes = eyeMaterial({ iris: spec.irisColor });
  const teeth = teethMaterial();
  const surface = (name, m) => ({
    name, attachment: 'head', material: { name, color: hexToLinearRgb(m.color), roughness: m.roughness, metallic: 0,
      opacity: m.opacity ?? 1, transparent: m.transparent ?? false }
  });
  if (spec.base === 'human') {
    // Vertex colors can only darken, so the skin material is bright enough for both the tone and the painted base layer.
    const tone = hexToLinearRgb(skin.color), cloth = hexToLinearRgb(spec.baseLayer ?? BASE_LAYER);
    const painted = (name, roughness) => surface(name, { color: '#ffffff', roughness });
    return { materials: { skin, eyes, teeth }, parts: [
      { name: 'Body', material: { name: 'Skin', color: tone.map((v, i) => Math.max(v, cloth[i])), roughness: skin.roughness, metallic: 0 } },
      { name: 'Hair', material: { name: 'Hair', color: [1, 1, 1], roughness: .55, metallic: 0 } },
      painted('Eyes', .22), painted('Teeth', .45), painted('Lashes', .8)
    ] };
  }
  return { materials: { skin, eyes, ...(spec.facialDetails && { teeth }) }, parts: [
    { name: 'Body', material: { name: 'Skin', color: hexToLinearRgb(skin.color), roughness: skin.roughness, metallic: 0 } },
    { name: 'Hair', material: { name: 'Hair', color: spec.hair?.color ? hexToLinearRgb(spec.hair.color) : [.16,.1,.06], roughness: .6, metallic: 0 } },
    ...(spec.facialDetails ? [
      surface('Sclera', eyes.sclera), surface('Iris', eyes.iris),
      surface('Pupil', { color: eyes.iris.extras.pupilColor, roughness: .4 }),
      surface('Cornea', eyes.cornea),
      ...(!spec.connectedLips ? [surface('Lips', { color: skin.extras.subsurfaceColor, roughness: .68 })] : []),
      surface('Mouth', { color: '#281716', roughness: .9 }), surface('Teeth', teeth)
    ] : [])
  ] };
}

// A person from the sculpted base in human.mjs. `loadHuman()` must have finished.
function createHuman(s) {
  const { materials, parts } = characterSurfaces(s);
  const human = buildHuman({ ...s, skinColor: materials.skin.color, skinMaterial: parts[0].material.color });
  const { group, mesh: hair } = humanHair(human.head, s.hair);
  return {
    spec: s, marks: human.marks, anatomyIssues: [], materials, groom: group, facePoints: human.facePoints,
    fitted: { joints: human.joints, influences: human.influences },
    meshes: [human.body, hair, human.eyes, human.teeth, human.lashes].map((mesh, i) => ({ ...parts[i], ...mesh }))
  };
}

export function createCharacter(spec = {}) {
  spec=copySpec(spec);
  const s = { name: 'Character', bodyType: 'average', heightMeters: 1.75, proportions: {}, face: {}, skinTone: 'medium', irisColor: '#4a7a8c', facialDetails: true, ...spec, hair: { ...DEFAULT_HAIR, ...spec.hair } };
  if (typeof s.name !== 'string' || !s.name.trim()) throw new TypeError('A character needs a name.');
  if (!/^#[0-9a-f]{6}$/i.test(s.hair.color)) throw new RangeError('Hair color must be a #rrggbb color.');
  if (!(s.heightMeters > .5 && s.heightMeters < 2.6)) throw new RangeError('Height must be from 0.5 to 2.6 metres.');
  if (s.base === 'human') return createHuman(s);
  const controls = proportionControls(s.bodyType, s.proportions), marks = anatomyLandmarks(controls, s.heightMeters);
  const problems = checkAnatomy(marks);
  if (problems.length) throw new RangeError(`These proportions are not human: ${problems[0]}`);
  const built = buildBody(marks,{detailHands:s.detailHands===true});
  const landmarks = faceLandmarks(built.head);
  const {firstVertex,vertexCount,neckTop,chinY,headH}=built.head;
  const body=applyFaceFeatures(built.positions,landmarks,s.face,headH,id=>id<firstVertex||id>=firstVertex+vertexCount);
  // A shortened chin may approach the collar, but it must not turn the connecting strip over.
  const floor=neckTop+(chinY-neckTop)*.3;
  for(let id=firstVertex;id<firstVertex+vertexCount;id++){
    const y=3*id+1,limit=floor+.25*Math.max(0,built.positions[y]-chinY);
    body[y]=Math.max(body[y],limit);
  }
  const group = scalpGroom(built.head,s.hair);
  const edits=s.hair.edits??[];
  if(!Array.isArray(edits)||edits.length>64)throw new RangeError('Use at most 64 hair-guide edits.');
  for (const {guide,point,delta} of edits) {
    if(!Number.isInteger(guide)||!group.guides[guide])throw new RangeError('Unknown hair guide.');
    group.guides[guide]=editGuide(group.guides[guide],point,delta);
  }
  const strands = growStrands(group, Math.max(1, s.hair.strands), s.hair.seed);
  const scalp=buildScalpBase(built.head,s.hair.style);
  const cards = generateCards(group, strands, { budget: 1500-scalp.indices.length/3, cardWidth: group.width });
  const hair=join([scalp,cards]);
  hair.uvs=Float32Array.from([...scalp.uvs,...cards.uvs.map((v,i)=>i%2?.30+v*.70:v)]);
  const connected=s.facialDetails && s.connectedLips!==false;
  const sample=()=>{
    const points=originalFaceLandmarks(body,built.indices,landmarks,headH,s.face);
    const mesh=connected?connectMouth(body,built.indices,built.head,points.mouth,s.face,points)
      : {positions:body,indices:built.indices};
    return {points,mesh};
  };
  let {points:facePoints,mesh:skin}=sample();
  if(connected&&!supportsBlink(skin,facePoints)){
    // Compound width/chin edits can push the head grid through an aperture.
    // Back off only in-plane head displacement. Keep requested depth, eye
    // spacing, lid and lip dimensions, and leave the neck untouched.
    const requested=body.slice();
    let low=0,high=1;
    let axis='both',region=null;
    const limits=[[.10,.35],[.45,.70]];
    const localized=(id,region)=>{
      const level=(built.positions[3*id+1]-chinY)/headH;
      const [min,max]=limits[region];
      const blend=1-Math.min(1,Math.max(0,min-level,level-max)/.10);
      return blend*blend*(3-2*blend);
    };
    const fit=weight=>{
      for(let id=firstVertex;id<firstVertex+vertexCount;id++){
        for(let i=3*id;i<3*id+2;i++){
          const fixed=axis==='vertical'?i===3*id:axis==='horizontal'&&i===3*id+1;
          const spatial=region===null?1:localized(id,region);
          const influence=1-(1-weight)*spatial;
          body[i]=fixed||spatial===0?requested[i]:built.positions[i]+influence*(requested[i]-built.positions[i]);
        }
      }
      return sample();
    };
    // Prefer a bounded correction around one opening before moving the
    // whole head grid. The global fit remains the fallback for compound conflicts.
    const candidates=[['vertical',1],['vertical',0],['horizontal',1],['horizontal',0],
      ['vertical',null],['horizontal',null],['both',null]];
    for([axis,region] of candidates){
      const {mesh,points}=fit(0);
      if(supportsBlink(mesh,points))break;
    }
    // Six bisections bound the fitting work and resolve 1/64 of the range.
    for(let step=0;step<6;step++){
      const mid=(low+high)/2;
      const {mesh,points}=fit(mid);
      if(supportsBlink(mesh,points))low=mid;
      else high=mid;
    }
    ({points:facePoints,mesh:skin}=fit(low));
    if(!supportsBlink(skin,facePoints))throw new RangeError('Adjust the face controls to keep the eyelids and lips connected.');
    facePoints.gridInfluence=low;
    facePoints.gridAxis=axis;
  }
  tintSkinRegions(skin,marks,s);
  if (skin.colors) s.connectedLips=true;
  else delete s.connectedLips;
  const { materials, parts } = characterSurfaces(s);
  return {
    // Saved geometry, not the procedural recipe, remains authoritative on reopen.
    spec: s, marks, anatomyIssues: problems, materials, groom:group,
    facePoints,
    meshes: [
      { ...parts[0], ...skin },
      { ...parts[1], ...hair, scalpBase:true },
      ...(s.facialDetails ? buildFacialGeometry(body, built.indices, landmarks, built.head.headH, s.face, materials.eyes)
        .filter((_,i)=>!s.connectedLips||i<4).concat(s.connectedLips?buildMouthInterior(body,built.indices,facePoints.mouth,headH,s.face):[])
        .map((mesh, i) => ({ ...parts[i + 2], ...mesh })) : [])
    ]
  };
}

// ---- rig --------------------------------------------------------------------------------------------------------

function blendLocalRigWeight(dense,width,vertex,joint,t){
  const blend=t*t*(3-2*t),base=vertex*width;
  for(let k=0;k<width;k++)dense[base+k]*=1-blend;
  dense[base+joint]+=blend;
}

// The generated palms are one rigid piece, but the wrist still needs a
// transition. Remove stray forearm/body weights only near the hand.
function stabilizeTemplatePalms(character,joints,dense,rig){
  const marks=character.marks,p=character.meshes[0].positions,h=marks?.height;
  if(!Number.isFinite(h)||h<=0||!marks['shoulder.L']||!marks['wrist.L'])return;
  const width=rig.bones.length;
  const [shoulder,y]=marks['shoulder.L'],templateWrist=shoulder+y-marks['wrist.L'][1];
  for(const [side,suffix] of [[1,'L'],[-1,'R']]){
    const id='hand.'+suffix,hand=rig.boneIndexById.get(id),pivot=side*joints[id]?.[0];
    // Respect a substantially relocated joint instead of forcing the
    // procedural hand profile on a custom binding.
    if(hand===undefined||!Number.isFinite(pivot)||Math.abs(pivot-templateWrist)>.07*h)continue;
    const from=Math.min(templateWrist,pivot)-.024*h,to=Math.min(templateWrist+.05*h,pivot+.05*h);
    for(let v=0;v<p.length/3;v++){
      const x=side*p[3*v];
      if(x<=from)continue;
      const thumb=character.spec.detailHands===true&&x>templateWrist+.023*h&&p[3*v+2]>.027*h;
      blendLocalRigWeight(dense,width,v,hand,thumb?1:Math.min(1,(x-from)/(to-from)));
    }
  }
}

// Keep a flat sole from bending with the shin. Dissolve the rigid
// influence through an ankle band rather than locking the joint ring.
function stabilizeTemplateFeet(character,joints,dense,rig){
  const marks=character.marks,p=character.meshes[0].positions,h=marks?.height,ankle=marks?.['ankle.L']?.[1];
  if(!Number.isFinite(h)||h<=0||!Number.isFinite(ankle))return;
  const width=rig.bones.length;
  for(const [side,suffix] of [[1,'L'],[-1,'R']]){
    const id='foot.'+suffix,foot=rig.boneIndexById.get(id),pivot=joints[id]?.[1];
    if(foot===undefined||!Number.isFinite(pivot)||Math.abs(pivot-ankle)>.065*h)continue;
    const lower=Math.max(.013*h,Math.min(.021*h,pivot-.012*h)),upper=Math.max(ankle+.025*h,pivot+.026*h);
    for(let v=0;v<p.length/3;v++){
      const x=side*p[3*v],y=p[3*v+1];
      if(x<=.025*h||y>=upper)continue;
      blendLocalRigWeight(dense,width,v,foot,Math.min(1,(upper-y)/(upper-lower)));
    }
  }
}

// Eyes, teeth, tongue and hair hang rigidly from the head bone, so the skin
// around them must move with the skull too. Above the chin the skin follows
// the head fully; a short band straddling the chin blends into the existing
// neck weights. Only vertices that head and neck already mostly own change.
function rigidHead(positions,influences,rig,marks){
  const head=rig.bones.findIndex(b=>b.id==='head'),neck=rig.bones.findIndex(b=>b.id==='neck');
  if(head<0||neck<0)return;
  const chin=marks.chin[1],hh=marks.crown[1]-chin,low=chin-.10*hh,high=chin+.15*hh;
  influences.forEach((e,i)=>{
    const y=positions[3*i+1];
    // Head and neck must already own most of the vertex: a T-pose hand at
    // chin height, or a shoulder, carries only a trace from smoothing.
    const own=e.boneIndices.reduce((t,b,k)=>t+(b===head||b===neck?e.weights[k]:0),0);
    if(y<=low||own<.5)return;
    const t=Math.min(1,(y-low)/(high-low)),s=t*t*(3-2*t);
    const w=new Map();
    e.boneIndices.forEach((b,k)=>w.set(b,(w.get(b)??0)+(1-s)*e.weights[k]));
    w.set(head,(w.get(head)??0)+s);
    const top=[...w].sort((a,b)=>b[1]-a[1]).slice(0,4),sum=top.reduce((t,[,v])=>t+v,0);
    while(top.length<4)top.push([0,0]);
    e.boneIndices=top.map(([b])=>b);e.weights=top.map(([,v])=>v/sum);
  });
}

// The silhouette fit reads the elevation of the whole arm. Put elbows and wrists on the arm's own axis.
function centerArms(joints,{positions:p,indices}){
  for(const id of ['elbow.L','hand.L','elbow.R','hand.R']){
    const joint=joints[id],lo=[Infinity,Infinity],hi=[-Infinity,-Infinity];
    for(let i=0;i<indices.length;i++){
      const a=3*indices[i],b=3*indices[i%3===2?i-2:i+1],h=p[a]-joint[0],g=p[b]-joint[0];
      if(h<0===g<0) continue;
      for(const k of [1,2]){const v=p[a+k]+h/(h-g)*(p[b+k]-p[a+k]);lo[k-1]=Math.min(lo[k-1],v);hi[k-1]=Math.max(hi[k-1],v);}
    }
    // Small residuals keep the verified bend shapes; correct only what is visibly off the axis.
    const center=[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2],radius=Math.min(hi[0]-lo[0],hi[1]-lo[1])/2;
    if(radius>0&&Math.hypot(joint[1]-center[0],joint[2]-center[1])>radius*.24) joints[id]=[joint[0],...center];
  }
  return joints;
}

export function rigCharacter(character, { smooth = 2, joints } = {}) {
  const body = character.meshes[0];
  if (character.fitted) {
    // The sculpted base brings its own joints and hand-painted weights; a moved joint keeps the weights.
    const fit = structuredClone(joints ?? character.fitted.joints), bad = validateSkeleton(fit, body.positions);
    if (bad.length) throw new RangeError(`Rigging stopped: ${bad[0]}`);
    const rig = createRig(HUMANOID.map(([id, parentId]) => ({ id, name: id, parentId, position: fit[id].map((v, i) => v - (parentId ? fit[parentId][i] : 0)) })));
    return { ...character, rig, joints: fit, influences: character.fitted.influences };
  }
  const session = startRigSession(body.positions);
  // Generated characters carry anatomy landmarks; use them for proportion-
  // sensitive joints while retaining mesh-fit arm bend distribution (Phase 4).
  // Explicitly supplied joints still win.
  if(joints)session.joints=structuredClone(joints);
  else if(character.marks)session.joints=centerArms(jointsFromMarks(character.marks,session.joints),body);
  const issues = validateSkeleton(session.joints, body.positions);
  if (issues.length) throw new RangeError(`Rigging stopped: ${issues[0]}`);
  const { rig, influences } = bindSkeleton(session);
  const B = rig.bones.length, dense = toDense(influences, B);
  smoothWeights(dense, B, vertexNeighbors(body.indices, body.positions.length / 3), { iterations: smooth, factor: .5 });
  stabilizeTemplatePalms(character,session.joints,dense,rig);
  stabilizeTemplateFeet(character,session.joints,dense,rig);
  const final=toInfluences(dense, B);
  if(character.marks?.chin&&character.marks?.crown)rigidHead(body.positions,final,rig,character.marks);
  return { ...character, rig, joints: session.joints, influences: final };
}

// ---- animate ----------------------------------------------------------------------------------------------------

const rot = (axis, angle) => [axis[0] * Math.sin(angle / 2), axis[1] * Math.sin(angle / 2), axis[2] * Math.sin(angle / 2), Math.cos(angle / 2)];

// A two second wave: the left arm lifts and the forearm swings. Bone ids come from the rig, not from a fixed list.
export function animateCharacter(character,{name,duration,preset='wave'}={}){
  if (!character.rig) throw new Error('Rig the character before animating it.');
  if(!['wave','breathing-idle'].includes(preset))throw Error('Unknown sample motion.');
  if(duration===undefined)duration=preset==='breathing-idle'?3.6:2;
  if(!Number.isFinite(duration)||duration<=0)throw new RangeError('Duration must be positive.');
  name??=preset==='breathing-idle'?'breathing idle':'wave';
  const rest = (id) => character.rig.bones[character.rig.boneIndexById.get(id)].restTransform;
  if(preset==='breathing-idle'){
    // Keep pelvis and legs in their bind pose. A slower exhale and small
    // delayed neck/head counter-motion make this a continuous idle loop.
    const motion=(id,axis,samples)=>{
      const base=rest(id);
      const keys=samples.map(([fraction,angle,scale=1])=>({
        time:fraction*duration,transform:{position:base.position,quaternion:rot(axis,angle),
          scale:base.scale.map(v=>v*scale)}
      }));
      return keys.slice(0,-1).reduce((track,key)=>setKeyCurve(track,key.time,'easeInOut'),createEditableTrack(id,keys));
    };
    const tracks=[
      motion('chest',[1,0,0],[[0,0],[.16,-.014,1.004],[.4,-.035,1.012],[.5,-.033,1.011],[.76,-.011,1.004],[1,0]]),
      motion('neck',[1,0,0],[[0,0],[.24,.006],[.48,.022],[.74,.013],[1,0]]),
      motion('head',[0,1,0],[[0,0],[.24,-.008],[.49,-.014],[.73,.008],[1,0]])
    ];
    return {...character,clip:createClip(name,tracks)};
  }
  const key = (id, time, angle, axis = [0, 0, 1]) => ({ time, transform: { position: rest(id).position, quaternion: rot(axis, angle), scale: [1, 1, 1] } });
  const lift = createEditableTrack('shoulder.L', [key('shoulder.L', 0, 0), key('shoulder.L', duration * .25, 1.1), key('shoulder.L', duration * .75, 1.1), key('shoulder.L', duration, 0)]);
  const swing = createEditableTrack('elbow.L', [key('elbow.L', 0, 0), key('elbow.L', duration * .4, .5), key('elbow.L', duration * .6, -.5), key('elbow.L', duration, 0)]);
  const easedLift = [0, duration * .75].reduce((t, time) => setKeyCurve(t, time, 'easeInOut'), lift);
  return { ...character, clip: createClip(name, [easedLift, swing]) };
}

export function poseAt(character, time) {
  if (!Number.isFinite(time)) throw new TypeError('Rig playback time must be finite.');
  const pose = sampleClip(character.clip, time);
  return character.rig.bones.map((bone) => ({
    boneId: bone.id,
    transform: pose[bone.id] ?? structuredClone(bone.restTransform)
  }));
}

// ---- save and reopen --------------------------------------------------------------------------------------------

function glb(meshes, extras) {
  const chunks = [], views = [], accessors = [];
  let offset = 0;
  const push = (bytes) => { chunks.push(bytes); const v = { buffer: 0, byteOffset: offset, byteLength: bytes.byteLength }; offset += bytes.byteLength; views.push(v); return views.length - 1; };
  const primitives = meshes.map((m) => {
    const pos = Float32Array.from(m.positions), idx = Uint32Array.from(m.indices), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], pos[i + a]); hi[a] = Math.max(hi[a], pos[i + a]); }
    accessors.push({ bufferView: push(new Uint8Array(pos.buffer)), componentType: 5126, count: pos.length / 3, type: 'VEC3', min: lo, max: hi });
    accessors.push({ bufferView: push(new Uint8Array(idx.buffer)), componentType: 5125, count: idx.length, type: 'SCALAR' });
    const primitive={attributes:{POSITION:accessors.length-2},indices:accessors.length-1};
    if(m.colors){
      const colors=Float32Array.from(m.colors);
      primitive.attributes.COLOR_0=accessors.length;
      accessors.push({bufferView:push(new Uint8Array(colors.buffer)),componentType:5126,count:colors.length/3,type:'VEC3'});
    }
    if(m.uvs){
      const uv=Float32Array.from(m.uvs);
      primitive.attributes.TEXCOORD_0=accessors.length;
      accessors.push({bufferView:push(new Uint8Array(uv.buffer)),componentType:5126,count:uv.length/2,type:'VEC2'});
    }
    return primitive;
  });
  const bin = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) { bin.set(c, at); at += c.byteLength; }
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'Sculta Mobile', extras },
    scene: 0, scenes: [{ nodes: meshes.map((_, i) => i) }], nodes: meshes.map((m, i) => ({ name: m.name, mesh: i })),
    meshes: meshes.map((m, i) => ({ name: m.name, primitives: [primitives[i]] })), accessors, bufferViews: views, buffers: [{ byteLength: bin.length }]
  });
  const text = new TextEncoder().encode(json), jsonLen = Math.ceil(text.length / 4) * 4, binLen = Math.ceil(bin.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + jsonLen + 8 + binLen).fill(0x20), view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLen, true); view.setUint32(16, 0x4e4f534a, true); out.set(text, 20);
  view.setUint32(20 + jsonLen, binLen, true); view.setUint32(24 + jsonLen, 0x004e4942, true);
  out.fill(0, 28 + jsonLen); out.set(bin, 28 + jsonLen);
  return out;
}

function readGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 28 || view.getUint32(0, true) !== 0x46546c67) throw new Error('Character scene is not a GLB.');
  const jsonLen = view.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  const bin = bytes.subarray(28 + jsonLen);
  function attribute(index, type, layout, ArrayType) {
    const a = json.accessors[index], v = json.bufferViews[a.bufferView];
    const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const length = a.count * (layout === 'VEC3' ? 3 : layout === 'VEC2' ? 2 : 1) * ArrayType.BYTES_PER_ELEMENT;
    if (a.componentType !== type || a.type !== layout || v.buffer !== 0 || v.byteStride ||
        !Number.isSafeInteger(length) || length < 0 || start < 0 || start + length > bin.length ||
        length > v.byteLength - (a.byteOffset ?? 0)) throw new Error('Saved character geometry is invalid.');
    return new ArrayType(bin.slice(start, start + length).buffer);
  }
  function geometry(meshIndex) {
    const primitive = json.meshes[meshIndex].primitives[0];
    const positions = attribute(primitive.attributes.POSITION, 5126, 'VEC3', Float32Array);
    const indices = attribute(primitive.indices, 5125, 'SCALAR', Uint32Array);
    if (!positions.length || !indices.length || indices.length % 3 ||
        positions.some(v => !Number.isFinite(v)) || indices.some(i => i >= positions.length / 3)) {
      throw new Error('Saved character geometry is invalid.');
    }
    const uvIndex=primitive.attributes.TEXCOORD_0;
    const uvs=uvIndex==null?null:attribute(uvIndex,5126,'VEC2',Float32Array);
    if(uvs&&(uvs.length!==positions.length/3*2||uvs.some(v=>!Number.isFinite(v))))throw new Error('Saved hair UVs are invalid.');
    const colorIndex=primitive.attributes.COLOR_0;
    const colors=colorIndex==null?null:attribute(colorIndex,5126,'VEC3',Float32Array);
    if(colors&&(colors.length!==positions.length||colors.some(v=>!Number.isFinite(v)||v<0||v>1)))throw new Error('Saved skin vertex colors are invalid.');
    return {positions,indices,...(uvs?{uvs}:{}),...(colors?{colors}:{})};
  }
  return { json, geometry };
}

export function saveCharacter(character) {
  if (!character.rig || !character.clip) throw new Error('Rig and animate the character before saving.');
  const doc = {
    format: FORMAT, version: VERSION, spec: character.spec, joints: character.joints, influences: character.influences,
    facePoints:character.facePoints,
    hairScalpBase:character.meshes.find(m=>m.name==='Hair')?.scalpBase===true,
    clip: { name: character.clip.name, tracks: character.clip.tracks.map((t) => ({ track: t.track, curves: t.curves })) }
  };
  const project = createProject({
    name: character.spec.name, script: `// ${character.spec.name}: generated by the character workflow`, sceneSnapshot: null,
    rigs: [{ meshObjectId: 'Body', bones: character.rig.bones, tracks: character.clip.tracks.map((t) => t.track) }]
  });
  return packProject(project, glb(character.meshes, doc));
}

export function openCharacter(file) {
  const { project, bytes } = unpackProject(file);
  if (!bytes) throw new Error('This project has no character scene.');
  const { json, geometry } = readGlb(bytes), doc = json.asset?.extras;
  if (doc?.format !== FORMAT) throw new TypeError('This project was not made by the character workflow.');
  if (doc.version !== VERSION) throw new RangeError(`Unsupported character version: ${doc.version}.`);
  const spec = doc.spec;
  const { materials, parts } = characterSurfaces(spec);
  const marks = anatomyLandmarks(proportionControls(spec.bodyType, spec.proportions), spec.heightMeters);
  if (parts.length !== json.meshes.length || parts.some((part, i) => part.name !== json.meshes[i].name)) {
    throw new Error('The saved mesh does not match its description.');
  }
  const meshes = parts.map((part, i) => ({ ...part, ...geometry(i), ...(part.name==='Hair'&&doc.hairScalpBase===true?{scalpBase:true}:{}) }));
  const tracks = doc.clip.tracks.map((t) => createEditableTrack(t.track.objectId, t.track.keyframes, t.curves));
  const bones = project.rigs.find((entry) => entry.meshObjectId === 'Body')?.bones;
  const rig = createRig(bones);
  if (!Array.isArray(doc.influences) || doc.influences.length !== meshes[0].positions.length / 3) {
    throw new Error('Saved skin weights do not fit this mesh.');
  }
  return { spec, marks, anatomyIssues: checkAnatomy(marks), materials, meshes, rig, facePoints:doc.facePoints, influences: doc.influences, joints: doc.joints, clip: createClip(doc.clip.name, tracks), project };
}

// ---- export -----------------------------------------------------------------------------------------------------

// Mesh and materials as ASCII FBX. Bone animation is not written here: the app's binary FBX path needs the live scene.
export function exportCharacterFbx(character) {
  return exportAsciiFbx(character.meshes, { name: character.spec.name });
}

export { sampleClip };
