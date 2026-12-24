// Gap 6 (G6.15): semantic bone maps for common mocap naming, rest-pose alignment, hip-height scaling
// and user overrides, on top of retarget.mjs.
import { retargetPose, buildRetargetMap } from './retarget.mjs';
import { quaternionBetweenDirs } from './ik-solvers.mjs';
import { invert, transformPoint, quatMultiply, quatConjugate, quatNormalize, quatRotateVec } from './rig-contract.mjs';
import { poseSampler, worldOf, timeGrid, tracksFromPoses } from './motion-core.mjs';

function split(name) {
  let s = String(name).replace(/^mixamorig\d*:?/i, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  const tokens = s.split(/[^a-z0-9]+/).filter(Boolean);
  let side = '';
  for (const [i, t] of [...tokens.entries()]) {
    const m = t === 'left' || t === 'l' ? 'L' : t === 'right' || t === 'r' ? 'R' : '';
    if (m) { side = m; tokens.splice(i, 1); break; }
  }
  s = tokens.join('');
  const fused = s.match(/^(left|right)(.+)$/);
  if (fused) { side = fused[1] === 'left' ? 'L' : 'R'; s = fused[2]; }
  return { word: s, side };
}

// Bone id → role such as 'thigh.L'. "shoulder", "leg" and "hip" mean different joints in different
// conventions, so the rest of the rig decides.
export function semanticRoles(rig) {
  const parts = rig.bones.map(b => ({ id: b.id, ...split(b.name) }));
  const has = (...words) => parts.some(p => p.side && words.includes(p.word));
  const hasUpperArm = has('arm', 'upperarm', 'uparm', 'shldr');
  const hasUpLeg = has('upleg', 'thigh', 'upperleg', 'uplg');
  const roles = new Map(), taken = new Set(), spines = [];
  const put = (id, role) => { if (!taken.has(role)) { taken.add(role); roles.set(id, role); } };
  const limb = {
    arm: 'upperarm', upperarm: 'upperarm', uparm: 'upperarm', shldr: 'upperarm',
    forearm: 'forearm', lowerarm: 'forearm', elbow: 'forearm', hand: 'hand', wrist: 'hand',
    clavicle: 'clavicle', collar: 'clavicle', shoulder: hasUpperArm ? 'clavicle' : 'upperarm',
    upleg: 'thigh', thigh: 'thigh', upperleg: 'thigh', uplg: 'thigh', hip: 'thigh', leg: hasUpLeg ? 'shin' : 'thigh',
    shin: 'shin', calf: 'shin', lowerleg: 'shin', lowleg: 'shin', knee: 'shin',
    foot: 'foot', ankle: 'foot', toe: 'toe', toes: 'toe', toebase: 'toe'
  };
  for (const { id, word, side } of parts) {
    if (side) { if (limb[word]) put(id, `${limb[word]}.${side}`); }
    else if (['hips', 'pelvis', 'hip'].includes(word)) put(id, 'hips');
    else if (/^(spine\d*|chest\d?|upperchest|lowerback|abdomen|upperback|torso)$/.test(word)) spines.push(id);
    else if (/^neck1?$/.test(word)) put(id, 'neck');
    else if (word === 'head') put(id, 'head');
  }
  // Parents come first in a rig: first spine bone is the waist, last is the chest.
  if (spines.length) put(spines[0], 'spine');
  if (spines.length > 1) put(spines.at(-1), 'chest');
  return roles;
}

const byRole = rig => new Map([...semanticRoles(rig)].map(([id, role]) => [role, id]));

// overrides: {sourceBoneId: targetBoneId, or null to leave the source bone unused}.
export function mapSkeletons(source, target, overrides = {}) {
  const src = byRole(source), dst = byRole(target), pairs = [];
  for (const [role, id] of src) if (dst.has(role)) pairs.push({ sourceId: id, targetId: dst.get(role), method: role });
  const names = new Map(target.bones.map(b => [b.name.toLowerCase(), b.id]));
  for (const b of source.bones) {
    const hit = names.get(b.name.toLowerCase());
    if (hit && !pairs.some(p => p.sourceId === b.id || p.targetId === hit)) pairs.push({ sourceId: b.id, targetId: hit, method: 'name' });
  }
  // Rigs with no recognisable names fall back to the Gap 5 matcher.
  let mappings = pairs.length >= 3 ? pairs : buildRetargetMap(source, target).value.mappings;
  for (const [sourceId, targetId] of Object.entries(overrides)) {
    if (!source.boneIndexById.has(sourceId)) throw new Error('Override names an unknown source bone: ' + sourceId);
    if (targetId !== null && !target.boneIndexById.has(targetId)) throw new Error('Override names an unknown target bone: ' + targetId);
    mappings = mappings.filter(m => m.sourceId !== sourceId && m.targetId !== targetId);
    if (targetId !== null) mappings.push({ sourceId, targetId, method: 'override' });
  }
  const used = new Set(mappings.map(m => m.sourceId)), filled = new Set(mappings.map(m => m.targetId));
  return { mappings, sourceRootId: source.rootId, targetRootId: target.rootId, scaleRatio: 1,
    unmappedSource: source.bones.filter(b => !used.has(b.id)).map(b => b.id),
    unmappedTarget: target.bones.filter(b => !filled.has(b.id)).map(b => b.id) };
}

// World rotation per target bone that lays its rest direction along the source's, so A-pose and
// T-pose skeletons agree. A bone with no single mapped child inherits its parent's correction,
// except where the skeleton branches (hips, chest).
export function restAlignment(source, target, mappings) {
  const sw = worldOf(source).positions, tw = worldOf(target).positions;
  const toSource = new Map(mappings.map(m => [m.targetId, m.sourceId]));
  const children = new Map(mappings.map(m => [m.targetId, []]));
  const parents = new Map(target.bones.map(b => [b.id, b.parentId]));
  for (const { targetId } of mappings) {
    let p = parents.get(targetId);
    while (p && !toSource.has(p)) p = parents.get(p);
    if (p) children.get(p).push(targetId);
  }
  const align = new Map();
  for (const b of target.bones) {
    if (!toSource.has(b.id)) continue;
    const kids = children.get(b.id);
    if (kids.length === 1) {
      const dir = (world, a, c) => world.get(c).map((v, k) => v - world.get(a)[k]);
      align.set(b.id, quaternionBetweenDirs(dir(tw, b.id, kids[0]), dir(sw, toSource.get(b.id), toSource.get(kids[0]))));
    } else if (!kids.length) {
      let p = b.parentId;
      while (p && !align.has(p)) p = parents.get(p);
      if (p) align.set(b.id, align.get(p));
    }
  }
  return align;
}

export function hipsOf(rig) {
  return byRole(rig).get('hips') ?? rig.rootId;
}

export const restFloor = rig => Math.min(...[...worldOf(rig).positions.values()].map(p => p[1]));

const axisAngle = (axis, angle) => [...axis.map(v => v * Math.sin(angle / 2)), Math.cos(angle / 2)];
const TWISTED = { upperarm: 'forearm', forearm: 'hand', thigh: 'shin', shin: 'foot' };

// Unmapped bones named "twist" or "roll" on a limb segment take their share of the twist, by how far along
// the segment they sit. Forearm and shin follow the hand or foot; upper arm and thigh unwind their own roll.
// The twist bone is a child of the segment, either beside the next joint or between the two.
export function distributeTwist(rig, poses, mapped = new Set()) {
  const roles = semanticRoles(rig), byId = new Map(rig.bones.map(b => [b.id, b]));
  const world = worldOf(rig), twisted = [];
  for (const bone of rig.bones) {
    const segment = byId.get(bone.parentId), [kind, side] = (roles.get(segment?.id) ?? '').split('.');
    if (mapped.has(bone.id) || !TWISTED[kind] || !/twist|roll/i.test(bone.name)) continue;
    const end = rig.bones.find(b => roles.get(b.id) === `${TWISTED[kind]}.${side}` &&
      (b.parentId === segment.id || byId.get(b.parentId)?.parentId === segment.id));
    if (!end || (end.parentId !== segment.id && end.parentId !== bone.id)) continue;
    const back = quatConjugate(world.rotations.get(segment.id));
    const local = id => quatRotateVec(back, world.positions.get(id).map((v, k) => v - world.positions.get(segment.id)[k]));
    const along = local(end.id), length = Math.hypot(...along);
    if (!(length > 1e-9)) continue;
    const axis = along.map(v => v / length);
    const share = Math.min(1, Math.max(0, local(bone.id).reduce((s, v, k) => s + v * axis[k], 0) / length));
    const distal = kind === 'forearm' || kind === 'shin';
    let previous = 0;
    for (const pose of poses) {
      const driver = distal ? end : segment, rest = driver.restTransform.quaternion, now = pose.get(driver.id).quaternion;
      // Rotation away from rest, expressed in the segment's own frame.
      let delta = distal ? quatMultiply(now, quatConjugate(rest)) : quatMultiply(quatConjugate(rest), now);
      if (distal && end.parentId === bone.id) {
        const q = bone.restTransform.quaternion;
        delta = quatMultiply(quatMultiply(q, delta), quatConjugate(q));
      }
      let angle = 2 * Math.atan2(delta[0] * axis[0] + delta[1] * axis[1] + delta[2] * axis[2], delta[3]);
      angle -= 2 * Math.PI * Math.round((angle - previous) / (2 * Math.PI)); // no flips past 180°
      previous = angle;
      const t = pose.get(bone.id), old = t.quaternion;
      t.quaternion = quatNormalize(quatMultiply(axisAngle(axis, angle * (distal ? share : share - 1)), bone.restTransform.quaternion));
      if (end.parentId === bone.id) { // keep the hand or foot where retargeting put it
        const child = pose.get(end.id);
        child.quaternion = quatNormalize(quatMultiply(quatMultiply(quatConjugate(t.quaternion), old), child.quaternion));
      }
    }
    twisted.push(bone.id);
  }
  return twisted;
}

// rootPolicy: 'scaled' keeps travel scaled by hip height, 'inPlace' keeps only height, 'none' holds the hips.
export function retargetMotion(motion, target, { overrides, align = true, rootPolicy = 'scaled', twist = true } = {}) {
  const map = mapSkeletons(motion.rig, target, overrides);
  if (!map.mappings.length) throw new Error('No bones could be matched. Set the bone map by hand.');
  const restAlign = align ? restAlignment(motion.rig, target, map.mappings) : undefined;
  const hipsMap = map.mappings.find(m => m.targetId === hipsOf(target));
  const sourceHips = hipsMap?.sourceId ?? hipsOf(motion.rig), targetHips = hipsMap?.targetId ?? hipsOf(target);
  const sourceRest = worldOf(motion.rig).positions, targetRest = worldOf(target).positions.get(targetHips);
  const sourceHeight = sourceRest.get(sourceHips)[1] - restFloor(motion.rig);
  const targetHeight = targetRest[1] - restFloor(target);
  const scale = sourceHeight > 1e-6 && targetHeight > 1e-6 ? targetHeight / sourceHeight : 1;
  const sample = poseSampler(motion), times = timeGrid(motion.duration, motion.fps);
  const poses = times.map(sample), worlds = poses.map(p => worldOf(motion.rig, p).positions);
  const floor = Math.min(...worlds.flatMap(w => [...w.values()].map(p => p[1])));
  const first = worlds[0].get(sourceHips);
  const out = times.map((_, i) => {
    const solved = retargetPose(motion.rig, target, poses[i], map, { rootPolicy: 'none', restAlign });
    if (!solved.ok) throw new Error(solved.issues.map(x => x.message).join(' '));
    const pose = new Map(Object.entries(solved.value));
    if (rootPolicy !== 'none') {
      const hips = worlds[i].get(sourceHips);
      const travel = rootPolicy === 'inPlace' ? 0 : scale;
      const world = [targetRest[0] + (hips[0] - first[0]) * travel,
        targetRest[1] + (hips[1] - floor - sourceHeight) * scale,
        targetRest[2] + (hips[2] - first[2]) * travel];
      const parent = target.bones[target.boneIndexById.get(targetHips)].parentId;
      pose.get(targetHips).position = parent ? transformPoint(invert(worldOf(target, pose).matrices.get(parent)), world) : world;
    }
    return pose;
  });
  const twisted = twist ? distributeTwist(target, out, new Set(map.mappings.map(m => m.targetId))) : [];
  const resting = map.unmappedTarget.length - twisted.length;
  return { rig: target, tracks: tracksFromPoses(target, times, out), duration: motion.duration, fps: motion.fps,
    map, scale, hips: targetHips, twisted, warnings: resting ? [`${resting} target bones stay at rest relative to their parent.`] : [] };
}

