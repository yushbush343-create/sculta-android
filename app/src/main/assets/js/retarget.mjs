// Gap 5 (G5.12): General animation retargeting across arbitrary skeletons.
// Handles differing bone lengths, rest orientations, global scale, root policies,
// missing intermediate bones, fingers/appendages, preview metrics, and live vs baked comparison.

import {
  makeIssue,
  okResult,
  failResult,
  quatIdentity,
  quatNormalize,
  quatConjugate,
  quatMultiply,
  quatRotateVec,
  quatDot,
  worldRestMatrices,
  worldPoseMatrices
} from './rig-contract.mjs';
import { createRig, validateRigAnimationTracks } from './rigging-core.mjs';
import { sampleAnimationTrack, animationDuration } from './animation-core.mjs';

const CANONICAL_ALIASES = [
  ['hips', ['hips', 'pelvis', 'root', 'humaroot', 'humanoidrootnode', 'lower_torso', 'lowertorso', 'cog', 'body']],
  ['spine', ['spine', 'spine1', 'spine_01', 'torso', 'upper_torso', 'uppertorso', 'abdomen', 'waist']],
  ['chest', ['chest', 'spine2', 'spine_02', 'ribcage', 'upperchest', 'upper_chest']],
  ['neck', ['neck', 'neck1', 'neck_01']],
  ['head', ['head', 'skull', 'cranium']],
  ['jaw', ['jaw', 'chin', 'mandible']],
  ['shoulder', ['shoulder', 'upperarm', 'upper_arm', 'clavicle', 'arm', 'bicep']],
  ['elbow', ['elbow', 'lowerarm', 'lower_arm', 'forearm']],
  ['hand', ['hand', 'wrist', 'palm']],
  ['hip', ['hip', 'upperleg', 'upper_leg', 'thigh', 'leg']],
  ['knee', ['knee', 'lowerleg', 'lower_leg', 'shin', 'calf']],
  ['foot', ['foot', 'ankle']],
  ['toe', ['toe', 'toes', 'ball', 'foot_end']],
  ['thumb', ['thumb']],
  ['index', ['index']],
  ['middle', ['middle']],
  ['ring', ['ring']],
  ['pinky', ['pinky', 'little']]
];

function extractSide(str) {
  const s = String(str || '').toLowerCase();
  if (/(?:[._\-\s]|^)l$/.test(s) || /^left/.test(s) || /(?:[._\-\s])left(?:[._\-\s]|$)/.test(s) || /_l_/.test(s)) return 'L';
  if (/(?:[._\-\s]|^)r$/.test(s) || /^right/.test(s) || /(?:[._\-\s])right(?:[._\-\s]|$)/.test(s) || /_r_/.test(s)) return 'R';
  return 'C';
}

function normalizeToken(str) {
  let s = String(str || '').toLowerCase().trim();
  // Remove common prefixes/suffixes for side
  s = s.replace(/^(left|right)[._\-\s]*/, '');
  s = s.replace(/[._\-\s]*(left|right|l|r)$/, '');
  s = s.replace(/[^a-z0-9]/g, '');
  return s;
}

function canonicalKey(bone) {
  const idSide = extractSide(bone.id);
  const nameSide = extractSide(bone.name);
  const side = idSide !== 'C' ? idSide : nameSide;
  const tokens = [normalizeToken(bone.id), normalizeToken(bone.name)];
  for (const tok of tokens) {
    if (!tok) continue;
    for (const [canon, aliases] of CANONICAL_ALIASES) {
      if (aliases.includes(tok)) return `${canon}:${side}`;
    }
    // Check numbered appendage chains like tail1, wing2, seg3, leg1
    const m = tok.match(/^(tail|wing|seg|finger|tentacle|leg|arm|spine|neck|toe)(\d+)$/);
    if (m) return `${m[1]}${m[2]}:${side}`;
  }
  return null;
}

function getWorldRotations(rig, poseTransformsById = null) {
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  const cache = new Map();
  const compute = (id) => {
    if (cache.has(id)) return cache.get(id);
    const bone = byId.get(id);
    if (!bone) return quatIdentity();
    const tr = poseTransformsById
      ? (poseTransformsById instanceof Map ? poseTransformsById.get(id) : poseTransformsById[id])
      : null;
    const localQ = quatNormalize((tr ?? bone.restTransform)?.quaternion ?? quatIdentity());
    const worldQ = bone.parentId ? quatNormalize(quatMultiply(compute(bone.parentId), localQ)) : localQ;
    cache.set(id, worldQ);
    return worldQ;
  };
  const out = new Map();
  for (const b of rig.bones) out.set(b.id, compute(b.id));
  return out;
}

const failure=(code,message)=>failResult([makeIssue(code,'error',message)]);
const MAX_RETIME_KEYS=120000;
const MAX_RETIME_FRAMES=10000;
const validVector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
function validateRetargetRig(rig){
  // Imported callers may bypass createRig; validate the complete hierarchy and
  // exact transforms, not just the existence of a bones array.
  const canonical=createRig(rig?.bones);
  for(const b of rig.bones){
    const tr=b.restTransform;
    if(!tr||!validVector(tr.position,3)||!validVector(tr.quaternion,4)||!validVector(tr.scale,3)||
      !tr.scale.every(x=>x>0)||Math.hypot(...tr.quaternion)<1e-8||['__proto__','prototype','constructor'].includes(b.id))
      throw Error('Invalid retarget bone transform or ID: '+b.id+'.');
  }
  return canonical;
}
function validateRetargetInputs(sourceRig,targetRig,map,options){
  const src=validateRetargetRig(sourceRig),dst=validateRetargetRig(targetRig);
  if(!Array.isArray(map?.mappings)||map.mappings.length>Math.min(src.bones.length,dst.bones.length))throw Error('Invalid retarget map.');
  if(map.sourceRootId!==src.rootId||map.targetRootId!==dst.rootId)throw Error('Retarget root does not match the current rig.');
  if(!Number.isFinite(map.scaleRatio)||map.scaleRatio<=0)throw Error('Invalid retarget scale ratio.');
  const sources=new Set(),targets=new Set();
  for(const m of map.mappings){
    if(!src.boneIndexById.has(m?.sourceId)||!dst.boneIndexById.has(m?.targetId)||sources.has(m.sourceId)||targets.has(m.targetId))throw Error('Retarget map contains an unknown or duplicate bone.');
    // 'none' leaves travel to the caller, so a hips-to-hips map needs no root pair.
    if(options.rootPolicy!=='none'&&(m.sourceId===src.rootId)!==(m.targetId===dst.rootId))throw Error('Retarget root must map to the target root.');
    sources.add(m.sourceId);targets.add(m.targetId);
  }
  if(options.basisCorrection!=null&&(!validVector(options.basisCorrection,4)||Math.hypot(...options.basisCorrection)<1e-8))throw Error('Invalid retarget basis quaternion.');
  if(options.scaleRatio!==undefined&&(!Number.isFinite(options.scaleRatio)||options.scaleRatio<=0))throw Error('Invalid retarget scale ratio.');
  if(options.rootPolicy!==undefined&&!['scaled','proportional','inPlace','preserveSource','none'].includes(options.rootPolicy))throw Error('Invalid retarget root policy.');
  return {src,dst};
}
function preparedTrackSampler(rig,tracks){
  const byId=new Map(tracks.map(t=>[t.objectId,t]));
  return time=>rig.bones.map(b=>({boneId:b.id,transform:byId.get(b.id)?.keyframes.length?sampleAnimationTrack(byId.get(b.id),time):b.restTransform}));
}
function sampleCountFor(options,fallback){
  const count=options.sampleCount??fallback;
  if(!Number.isInteger(count)||count<2||count>10000)throw Error('Retarget sample count must be an integer from 2 to 10000.');
  return count;
}

function estimateRigHeight(rig) {
  const world = worldRestMatrices(rig);
  let minY = Infinity, maxY = -Infinity;
  for (const m of world) {
    if (m[13] < minY) minY = m[13];
    if (m[13] > maxY) maxY = m[13];
  }
  const span = maxY - minY;
  return span > 1e-4 ? span : 1;
}

/**
 * Build a retargeting bone map between two arbitrary skeletons.
 */
export function buildRetargetMap(sourceRig, targetRig, options = {}) {
  if (!sourceRig?.bones?.length || !targetRig?.bones?.length) {
    return failResult([makeIssue('RETARGET_INVALID_RIG', 'error', 'Both source and target rigs must contain bones.')]);
  }
  try{validateRetargetRig(sourceRig);validateRetargetRig(targetRig);}catch(error){return failure('RETARGET_INVALID_RIG',error.message);}
  const overrides = options.overrides ?? {};
  if(typeof overrides!=='object'||Array.isArray(overrides)||Object.keys(overrides).length>sourceRig.bones.length)return failure('RETARGET_INVALID_MAP','Invalid explicit bone mapping.');
  const mappings = [];
  const usedSource = new Set();
  const usedTarget = new Set();
  const dstById = new Map(targetRig.bones.map((b) => [b.id, b]));
  const srcById = new Map(sourceRig.bones.map((b) => [b.id, b]));

  const addMap = (sourceId, targetId, method, confidence) => {
    if (usedSource.has(sourceId) || usedTarget.has(targetId)) return;
    if (!srcById.has(sourceId) || !dstById.has(targetId)) return;
    usedSource.add(sourceId);
    usedTarget.add(targetId);
    mappings.push({ sourceId, targetId, method, confidence });
  };

  // Root is a structural mapping, never an inferred limb. Validate explicit
  // overrides before auto-matching so an invalid override is not silently ignored.
  const srcRoot=sourceRig.bones.find(b=>!b.parentId).id,dstRoot=targetRig.bones.find(b=>!b.parentId).id;
  addMap(srcRoot,dstRoot,'root',1.0);
  for (const [srcId, dstId] of Object.entries(overrides)) {
    if(!srcById.has(srcId)||!dstById.has(dstId)||(srcId===srcRoot)!==(dstId===dstRoot)||
      (srcId!==srcRoot&&usedTarget.has(dstId)))return failure('RETARGET_INVALID_MAP','Invalid or duplicate explicit bone mapping.');
    if(srcId!==srcRoot)addMap(srcId, dstId, 'override', 1.0);
  }

  // 2. Exact stable bone ID match
  for (const sb of sourceRig.bones) {
    if (dstById.has(sb.id)) addMap(sb.id, sb.id, 'id', 1.0);
  }

  // 3. Exact lowercased display name match
  const dstByName = new Map();
  for (const tb of targetRig.bones) {
    const key = String(tb.name || tb.id).toLowerCase().trim();
    if (!dstByName.has(key)) dstByName.set(key, tb.id);
  }
  for (const sb of sourceRig.bones) {
    if (usedSource.has(sb.id)) continue;
    const key = String(sb.name || sb.id).toLowerCase().trim();
    if (dstByName.has(key)) addMap(sb.id, dstByName.get(key), 'name', 0.95);
  }

  // 4. Canonical anatomical alias match
  const dstByCanon = new Map();
  for (const tb of targetRig.bones) {
    if (usedTarget.has(tb.id)) continue;
    const ck = canonicalKey(tb);
    if (ck && !dstByCanon.has(ck)) dstByCanon.set(ck, tb.id);
  }
  for (const sb of sourceRig.bones) {
    if (usedSource.has(sb.id)) continue;
    const ck = canonicalKey(sb);
    if (ck && dstByCanon.has(ck)) addMap(sb.id, dstByCanon.get(ck), 'alias', 0.85);
  }

  // 5. Optional landmark proximity match (normalized space)
  if (options.useLandmarks !== false) {
    const srcWorld = worldRestMatrices(sourceRig);
    const dstWorld = worldRestMatrices(targetRig);
    const srcH = estimateRigHeight(sourceRig);
    const dstH = estimateRigHeight(targetRig);
    const srcMinY = Math.min(...srcWorld.map((m) => m[13]));
    const dstMinY = Math.min(...dstWorld.map((m) => m[13]));

    for (let si = 0; si < sourceRig.bones.length; si++) {
      const sb = sourceRig.bones[si];
      if (usedSource.has(sb.id)) continue;
      const sm = srcWorld[si];
      const sp = [sm[12] / srcH, (sm[13] - srcMinY) / srcH, sm[14] / srcH];
      const sSide = extractSide(sb.id) !== 'C' ? extractSide(sb.id) : extractSide(sb.name);
      let bestId = null;
      let bestDist = options.landmarkThreshold ?? 0.14;
      for (let di = 0; di < targetRig.bones.length; di++) {
        const tb = targetRig.bones[di];
        if (usedTarget.has(tb.id)) continue;
        const tSide = extractSide(tb.id) !== 'C' ? extractSide(tb.id) : extractSide(tb.name);
        if (sSide !== tSide) continue;
        const dm = dstWorld[di];
        const dp = [dm[12] / dstH, (dm[13] - dstMinY) / dstH, dm[14] / dstH];
        const d = Math.hypot(sp[0] - dp[0], sp[1] - dp[1], sp[2] - dp[2]);
        if (d < bestDist) { bestDist = d; bestId = tb.id; }
      }
      if (bestId) {
        addMap(sb.id, bestId, 'landmark', Math.max(0.1, 1 - bestDist / 0.25));
      }
    }
  }

  const unmappedSource = sourceRig.bones.filter((b) => !usedSource.has(b.id)).map((b) => b.id);
  const unmappedTarget = targetRig.bones.filter((b) => !usedTarget.has(b.id)).map((b) => b.id);

  const rootMapping = mappings.find((m) => m.sourceId === srcRoot) ?? { sourceId: srcRoot, targetId: dstRoot };

  const srcH = estimateRigHeight(sourceRig);
  const dstH = estimateRigHeight(targetRig);
  const scaleRatio = Number.isFinite(options.scaleRatio) && options.scaleRatio > 0
    ? options.scaleRatio
    : dstH / srcH;

  const warnings = [];
  if (unmappedSource.length) {
    warnings.push(`${unmappedSource.length} source bone(s) unmapped: ${unmappedSource.slice(0, 6).join(', ')}${unmappedSource.length > 6 ? '...' : ''}`);
  }
  if (unmappedTarget.length) {
    warnings.push(`${unmappedTarget.length} target bone(s) unmapped: ${unmappedTarget.slice(0, 6).join(', ')}${unmappedTarget.length > 6 ? '...' : ''}`);
  }

  return okResult({
    id: options.id ?? 'retarget_map_1',
    sourceRootId: srcRoot,
    targetRootId: dstRoot,
    rootMapping,
    scaleRatio,
    mappings,
    unmappedSource,
    unmappedTarget,
    warnings
  });
}

function getSourcePoseMap(sourceRig, sourcePose) {
  const map = new Map();
  if (Array.isArray(sourcePose)) {
    for (const entry of sourcePose) if (entry?.boneId) map.set(entry.boneId, entry.transform);
  } else if (sourcePose instanceof Map) {
    for (const [k, v] of sourcePose) map.set(k, v);
  } else if (sourcePose && typeof sourcePose === 'object') {
    for (const [k, v] of Object.entries(sourcePose)) map.set(k, v);
  }
  for (const b of sourceRig.bones) {
    if (!map.has(b.id)) map.set(b.id, b.restTransform);
  }
  return map;
}

/**
 * Retarget a single pose from sourceRig to targetRig using world-space rotation delta conjugation.
 * Rest pose always maps exactly to target rest pose regardless of differing rest orientations.
 */
export function retargetPose(sourceRig, targetRig, sourcePose, map, options = {}) {
  if (!sourceRig?.bones?.length || !targetRig?.bones?.length || !map?.mappings) {
    return failResult([makeIssue('RETARGET_INVALID_INPUT', 'error', 'Valid sourceRig, targetRig, and map are required.')]);
  }
  try{
    validateRetargetInputs(sourceRig,targetRig,map,options);
    const known=new Set(sourceRig.bones.map(b=>b.id));
    for(const [id,transform] of getSourcePoseMap(sourceRig,sourcePose)){
      if(!known.has(id)||!transform||typeof transform!=='object'||
        (transform.position!==undefined&&!validVector(transform.position,3))||
        (transform.quaternion!==undefined&&(!validVector(transform.quaternion,4)||Math.hypot(...transform.quaternion)<1e-8))||
        (transform.scale!==undefined&&(!validVector(transform.scale,3)||transform.scale.some(x=>x<=0))))throw Error('Invalid source pose transform: '+id+'.');
    }
  }catch(error){return failure('RETARGET_INVALID_INPUT',error.message);}
  return retargetPoseUnchecked(sourceRig,targetRig,sourcePose,map,options);
}

function retargetPoseUnchecked(sourceRig,targetRig,sourcePose,map,options){
  const rootPolicy = options.rootPolicy ?? 'scaled';
  const basisQ = options.basisCorrection ? quatNormalize(options.basisCorrection) : quatIdentity();
  const basisInv = quatConjugate(basisQ);
  const scaleRatio = Number.isFinite(options.scaleRatio) ? options.scaleRatio : (map.scaleRatio ?? 1);

  const srcPoseMap = getSourcePoseMap(sourceRig, sourcePose);
  const srcRestW = getWorldRotations(sourceRig, null);
  const srcPoseW = getWorldRotations(sourceRig, srcPoseMap);
  const dstRestW = getWorldRotations(targetRig, null);

  const targetToSource = new Map();
  for (const m of map.mappings) targetToSource.set(m.targetId, m.sourceId);

  const dstById = new Map(targetRig.bones.map((b) => [b.id, b]));
  const dstPoseW = new Map();
  const result = {};

  // Compute target bones in parent-first order
  const computeTarget = (id) => {
    if (dstPoseW.has(id)) return dstPoseW.get(id);
    const tb = dstById.get(id);
    const parentWorld = tb.parentId ? computeTarget(tb.parentId) : quatIdentity();
    const restLocal = tb.restTransform;
    const srcId = targetToSource.get(id);

    let targetWorldQ;
    let targetPos = [...restLocal.position];
    const targetScale = [...restLocal.scale];

    if (srcId) {
      const sRest = srcRestW.get(srcId);
      const sPose = srcPoseW.get(srcId);
      // deltaWorld = sPose * inverse(sRest)
      let deltaW = quatMultiply(sPose, quatConjugate(sRest));
      // Optional coordinate basis conjugation
      if (options.basisCorrection) {
        deltaW = quatMultiply(quatMultiply(basisQ, deltaW), basisInv);
      }
      const align = options.restAlign?.get(id); // Gap 6: rest-pose alignment
      targetWorldQ = quatNormalize(quatMultiply(deltaW, align ? quatMultiply(align, dstRestW.get(id)) : dstRestW.get(id)));

      // Root translation handling
      if (!tb.parentId || id === map.targetRootId) {
        const sBone = sourceRig.bones.find((b) => b.id === srcId);
        if (sBone) {
          const sp = srcPoseMap.get(srcId)?.position ?? sBone.restTransform.position;
          const sr = sBone.restTransform.position;
          const [dx,dy,dz]=quatRotateVec(basisQ,[sp[0]-sr[0],sp[1]-sr[1],sp[2]-sr[2]]);
          if (rootPolicy === 'none') {
            targetPos = [...restLocal.position];
          } else if (rootPolicy === 'inPlace') {
            targetPos = [restLocal.position[0], restLocal.position[1] + dy * scaleRatio, restLocal.position[2]];
          } else if (rootPolicy === 'preserveSource') {
            targetPos = [restLocal.position[0] + dx, restLocal.position[1] + dy, restLocal.position[2] + dz];
          } else {
            // 'scaled' / 'proportional'
            targetPos = [
              restLocal.position[0] + dx * scaleRatio,
              restLocal.position[1] + dy * scaleRatio,
              restLocal.position[2] + dz * scaleRatio
            ];
          }
        }
      }
    } else {
      // Unmapped bone keeps its rest rotation relative to its parent
      targetWorldQ = quatNormalize(quatMultiply(parentWorld, restLocal.quaternion));
    }

    const localQ = quatNormalize(quatMultiply(quatConjugate(parentWorld), targetWorldQ));
    dstPoseW.set(id, targetWorldQ);
    result[id] = {
      position: targetPos,
      quaternion: localQ,
      scale: targetScale
    };
    return targetWorldQ;
  };

  for (const b of targetRig.bones) computeTarget(b.id);

  // Optional floor clamp so lowest mapped foot doesn't sink below lockFloorY
  if (Number.isFinite(options.lockFloorY)) {
    const world = worldPoseMatrices(targetRig, result);
    const footIndices = targetRig.bones
      .map((b, i) => ({ id: b.id, i }))
      .filter(({ id }) => /foot|toe|ankle/i.test(id));
    if (footIndices.length) {
      let minFootY = Infinity;
      for (const { i } of footIndices) minFootY = Math.min(minFootY, world[i][13]);
      if (minFootY < options.lockFloorY) {
        const lift = options.lockFloorY - minFootY;
        const rootId = targetRig.bones.find((b) => !b.parentId)?.id;
        if (rootId && result[rootId]) {
          result[rootId].position[1] += lift;
        }
      }
    }
  }

  return okResult(result);
}

/**
 * Retarget an animation clip (array of tracks) from sourceRig to targetRig.
 * Never mutates sourceTracks.
 */
export function retargetClip(sourceRig, targetRig, sourceTracks, map, options = {}) {
  if (!sourceRig?.bones?.length || !targetRig?.bones?.length || !Array.isArray(sourceTracks) || !map?.mappings) {
    return failResult([makeIssue('RETARGET_INVALID_INPUT', 'error', 'Valid sourceRig, targetRig, sourceTracks, and map are required.')]);
  }
  let validTracks;
  try{validateRetargetInputs(sourceRig,targetRig,map,options);validTracks=validateRigAnimationTracks(sourceRig,sourceTracks);}catch(error){return failure('RETARGET_INVALID_INPUT',error.message);}
  if(options.sampleRate!==undefined&&(!Number.isFinite(options.sampleRate)||options.sampleRate<1||options.sampleRate>120))return failure('RETARGET_INVALID_INPUT','Retarget sample rate must be 1 to 120 fps.');
  const sampleRate = options.sampleRate ?? 30;
  const duration = Math.max(0, animationDuration(validTracks));
  const frameCount = Math.max(1, Math.ceil(duration * sampleRate) + 1);
  const targetCount=options.includeUnmapped?targetRig.bones.length:map.mappings.length;
  if(frameCount>MAX_RETIME_FRAMES||frameCount*targetCount>MAX_RETIME_KEYS)return failure('RETARGET_BUDGET','Retarget bake exceeds the 10000-frame or 120000-key budget; shorten the clip or lower the sample rate.');
  const samplePose=preparedTrackSampler(sourceRig,validTracks);
  const active=validTracks.filter(t=>t.keyframes.length>1);
  const allStepped=active.length>0&&active.every(t=>t.step);
  // Preserve authored keys, including off-grid hold transitions. Mixed hold and
  // curved/linear tracks are baked together because FK can mix interpolation
  // through the hierarchy; encode the representable instant immediately before
  // every hold jump to avoid a one-frame pre-transition smear.
  const timeSet=new Set([0,duration]);
  for(let f=0;f<frameCount;f++)timeSet.add(Math.min(duration,f/sampleRate));
  for(const track of active)for(const [i,key] of track.keyframes.entries()){
    timeSet.add(key.time);
    if(!track.step&&key.ease&&track.keyframes[i+1]){
      const span=track.keyframes[i+1].time-key.time;
      const subdivisions=Math.ceil(span*sampleRate*4);
      if(subdivisions>MAX_RETIME_FRAMES)return failure('RETARGET_BUDGET','Retarget cubic interval exceeds the bake budget.');
      for(let j=1;j<subdivisions;j++)timeSet.add(key.time+span*j/subdivisions);
    }
    if(!allStepped&&track.step&&i>0){
      const at=Math.fround(key.time),bits=new DataView(new ArrayBuffer(4));
      bits.setFloat32(0,at,true);bits.setUint32(0,bits.getUint32(0,true)-1,true);
      const before=bits.getFloat32(0,true);
      if(before>track.keyframes[i-1].time&&before<key.time)timeSet.add(before);
    }
    if(timeSet.size>MAX_RETIME_FRAMES||timeSet.size*targetCount>MAX_RETIME_KEYS)return failure('RETARGET_BUDGET','Retarget authored keys exceed the bake budget.');
  }
  const times=[...timeSet].sort((a,b)=>a-b);

  const mappedTargets = new Set(map.mappings.map((m) => m.targetId));
  const trackMap = new Map();
  for (const id of targetRig.bones.map((b) => b.id)) {
    if (mappedTargets.has(id) || options.includeUnmapped) {
      trackMap.set(id, { objectId: id, keyframes: [], ...(allStepped?{step:true}:{}) });
    }
  }

  for (const time of times) {
    const srcPose = samplePose(time);
    const ret = retargetPoseUnchecked(sourceRig, targetRig, srcPose, map, options);
    if (!ret.ok) return ret;
    for (const [id, trObj] of trackMap) {
      trObj.keyframes.push({
        time,
        transform: ret.value[id]
      });
    }
  }

  let tracks;try{tracks=validateRigAnimationTracks(targetRig,[...trackMap.values()]);}catch(error){return failure('RETARGET_INVALID_OUTPUT',error.message);}
  return okResult({
    duration,
    sampleRate,
    frameCount: times.length,
    tracks
  });
}

function getWorldPositions(rig, pose) {
  const world = worldPoseMatrices(rig, pose);
  const out = new Map();
  rig.bones.forEach((b, i) => out.set(b.id, [world[i][12], world[i][13], world[i][14]]));
  return out;
}

/**
 * Preview retargeting quality metrics without altering source clip or target rig.
 */
export function previewRetarget(sourceRig, targetRig, sourceTracks, map, options = {}) {
  if (!sourceRig?.bones?.length || !targetRig?.bones?.length || !Array.isArray(sourceTracks) || !map?.mappings) {
    return failResult([makeIssue('RETARGET_INVALID_INPUT', 'error', 'Valid sourceRig, targetRig, sourceTracks, and map are required.')]);
  }
  let validTracks,sampleCount;
  try{validateRetargetInputs(sourceRig,targetRig,map,options);validTracks=validateRigAnimationTracks(sourceRig,sourceTracks);sampleCount=sampleCountFor(options,16);}catch(error){return failure('RETARGET_INVALID_INPUT',error.message);}
  if(sampleCount*targetRig.bones.length>MAX_RETIME_KEYS)return failure('RETARGET_BUDGET','Retarget preview exceeds the sample budget.');
  const samplePose=preparedTrackSampler(sourceRig,validTracks),basisQ=options.basisCorrection?quatNormalize(options.basisCorrection):quatIdentity();
  const duration = Math.max(0, animationDuration(validTracks));
  const srcH = estimateRigHeight(sourceRig);
  const dstH = estimateRigHeight(targetRig);
  const scaleRatio = Number.isFinite(options.scaleRatio) ? options.scaleRatio : (map.scaleRatio ?? (dstH / srcH));

  const srcRestW = getWorldPositions(sourceRig, null);
  const dstRestW = getWorldPositions(targetRig, null);
  const footPairs = map.mappings.filter((m) => /foot|toe|ankle/i.test(m.targetId));

  let maxEndpointError = 0;
  let sumEndpointError = 0;
  let sampleTotal = 0;
  let footSlidingDistance = 0;
  let prevFootPos = new Map();

  for (let i = 0; i < sampleCount; i++) {
    const t = duration === 0 ? 0 : (duration * i) / (sampleCount - 1);
    const srcPose = samplePose(t);
    const ret = retargetPoseUnchecked(sourceRig, targetRig, srcPose, map, options);
    if (!ret.ok) return ret;

    const srcPosW = getWorldPositions(sourceRig, new Map(srcPose.map((p) => [p.boneId, p.transform])));
    const dstPosW = getWorldPositions(targetRig, ret.value);

    for (const m of map.mappings) {
      const sp = srcPosW.get(m.sourceId);
      const sr = srcRestW.get(m.sourceId);
      const dp = dstPosW.get(m.targetId);
      const dr = dstRestW.get(m.targetId);
      if (!sp || !sr || !dp || !dr) continue;
      // Compare normalized displacement vector from rest pose
      const [sdx,sdy,sdz]=quatRotateVec(basisQ,[(sp[0]-sr[0])*scaleRatio,(sp[1]-sr[1])*scaleRatio,(sp[2]-sr[2])*scaleRatio]);
      const ddx = dp[0] - dr[0];
      const ddy = dp[1] - dr[1];
      const ddz = dp[2] - dr[2];
      const err = Math.hypot(sdx - ddx, sdy - ddy, sdz - ddz);
      if (err > maxEndpointError) maxEndpointError = err;
      sumEndpointError += err;
      sampleTotal++;
    }

    for (const fm of footPairs) {
      const dp = dstPosW.get(fm.targetId);
      const prev = prevFootPos.get(fm.targetId);
      if (prev && dp) {
        // Measure horizontal drift when foot is near lowest stance height
        if (dp[1] < dstRestW.get(fm.targetId)[1] + 0.03 * dstH) {
          footSlidingDistance += Math.hypot(dp[0] - prev[0], dp[2] - prev[2]);
        }
      }
      if (dp) prevFootPos.set(fm.targetId, dp);
    }
  }

  return okResult({
    duration,
    sampleCount,
    mappedCount: map.mappings.length,
    unmappedSourceCount: map.unmappedSource?.length ?? 0,
    unmappedTargetCount: map.unmappedTarget?.length ?? 0,
    scaleRatio,
    maxEndpointError,
    meanEndpointError: sampleTotal ? sumEndpointError / sampleTotal : 0,
    footSlidingDistance
  });
}

/**
 * Quantify numerical difference between live retargetPose evaluation and baked target tracks.
 */
export function compareLiveVsBaked(sourceRig, targetRig, sourceTracks, bakedTracks, map, options = {}) {
  if (!sourceRig?.bones?.length || !targetRig?.bones?.length || !Array.isArray(sourceTracks) || !Array.isArray(bakedTracks) || !map?.mappings) {
    return failResult([makeIssue('RETARGET_INVALID_INPUT', 'error', 'Valid rigs, tracks, and map are required.')]);
  }
  let validTracks,validBaked,sampleCount;
  try{validateRetargetInputs(sourceRig,targetRig,map,options);validTracks=validateRigAnimationTracks(sourceRig,sourceTracks);validBaked=validateRigAnimationTracks(targetRig,bakedTracks);sampleCount=sampleCountFor(options,15);}catch(error){return failure('RETARGET_INVALID_INPUT',error.message);}
  if(sampleCount*targetRig.bones.length>MAX_RETIME_KEYS)return failure('RETARGET_BUDGET','Retarget comparison exceeds the sample budget.');
  const samplePose=preparedTrackSampler(sourceRig,validTracks);
  const duration = Math.max(0, animationDuration(validTracks));
  const bakedByBone = new Map(validBaked.map((t) => [t.objectId, t]));

  let maxPosError = 0;
  let maxAngleDeg = 0;
  let worstBoneId = null;

  for (let i = 0; i < sampleCount; i++) {
    const t = duration === 0 ? 0 : (duration * i) / (sampleCount - 1);
    const srcPose = samplePose(t);
    const live = retargetPoseUnchecked(sourceRig, targetRig, srcPose, map, options);
    if (!live.ok) return live;

    for (const m of map.mappings) {
      const bt = bakedByBone.get(m.targetId);
      if (!bt) continue;
      const bakedTr = sampleAnimationTrack(bt, t);
      const liveTr = live.value[m.targetId];
      if (!bakedTr || !liveTr) continue;
      const pe = Math.hypot(
        bakedTr.position[0] - liveTr.position[0],
        bakedTr.position[1] - liveTr.position[1],
        bakedTr.position[2] - liveTr.position[2]
      );
      if (pe > maxPosError) { maxPosError = pe; worstBoneId = m.targetId; }
      const d = Math.min(1, Math.abs(quatDot(bakedTr.quaternion, liveTr.quaternion)));
      const ang = (2 * Math.acos(d) * 180) / Math.PI;
      if (ang > maxAngleDeg) { maxAngleDeg = ang; worstBoneId = m.targetId; }
    }
  }

  return okResult({
    sampleCount,
    maxPosError,
    maxAngleDeg,
    worstBoneId
  });
}
