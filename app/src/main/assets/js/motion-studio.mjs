// Gap 6 (G6.13–18) editor panel: load motion, bind it to the selected rigged character, clean it up and check it.
import { GLTFExporter } from '../vendor/three/examples/jsm/exporters/GLTFExporter.js';
import { loadMotion, motionFromObject, turnMotion } from './motion-import.mjs';
import { retargetMotion, mapSkeletons, restFloor } from './motion-retarget.mjs';
import { removeRange, fillGaps, filterMotion, reduceKeys, resampleMotion } from './motion-repair.mjs';
import { keyStamp, STALE_UNDO } from './channel-ownership.mjs';
import { closeLoop, extractRootMotion, trajectoryOf } from './motion-root.mjs';
import { retravel, installPathEditor } from './motion-path.mjs';
import { lockFeet } from './motion-feet.mjs';
import { findDropouts, repairDropouts } from './motion-dropout.mjs';
import { compareMotion } from './motion-core.mjs';
import { motionToObject } from './motion-export.mjs';
import { validateRigAnimationTracks } from './rigging-core.mjs';

const fixed = (v, n = 4) => Number(v.toFixed(n));

export function describeDropouts(found, verb) {
  if (!found.length) return 'No dropouts found.';
  const list = some => {
    const lines = some.slice(0, 12).map(g => `${g.boneId} ${fixed(g.start, 2)}–${fixed(g.end, 2)} s (${g.reason})`);
    if (some.length > lines.length) lines.push(`and ${some.length - lines.length} more`);
    return lines.join('; ');
  };
  const fix = found.filter(g => g.repair !== false), left = found.filter(g => g.repair === false);
  return [fix.length && `${verb} ${fix.length} dropouts: ${list(fix)}.`,
    left.length && `Not repairable (too long, or no good key on one side), left unchanged: ${list(left)}.`]
    .filter(Boolean).join(' ');
}

// Source cleanup → retarget → loop → travel path → foot lock → root → key reduction. Never changes its inputs.
export function buildPerformance(source, rig, options = {}) {
  const { overrides, align = true, dropouts = null, repair, spike = 0, smooth = 0, loopBlend = 0, footLock = false,
    slopePercent = 0, contact = {}, path = null, fps = 0, root = 'keep', reduce = false } = options;
  const report = [];
  let contactReport = [];
  let motion = source;
  if (dropouts) {
    const found = findDropouts(motion, dropouts);
    if (found.length) motion = repairDropouts(motion, found);
    report.push(describeDropouts(found, 'Repaired'));
  }
  if (repair) {
    const filled = fillGaps(removeRange(motion, repair[0], repair[1]), { maxGap: repair[1] - repair[0] + 2 / motion.fps });
    motion = filled.motion;
    report.push(`Interpolated ${filled.filled} samples${filled.unfilled.length ? `; ${filled.unfilled.length} holes left` : ''}.`);
  }
  if (spike || smooth) {
    const filtered = filterMotion(motion, { spike, smooth });
    const change = compareMotion(motion, filtered);
    motion = filtered;
    report.push(`Filtering moved joints by at most ${fixed(change.maxPosition)} source units.`);
  }
  if (fps) {
    const resampled = resampleMotion(motion, fps);
    motion = resampled.motion;
    report.push(`Resampled to ${fixed(motion.fps, 2)} fps; joints differ from the source by at most ` +
      `${fixed(resampled.maxPosition)} source units, ${fixed(resampled.maxAngleDeg, 2)}°.`);
  }
  let result = retargetMotion(motion, rig, { overrides, align });
  const { map, hips, scale } = result;
  report.push(`Matched ${map.mappings.length} of ${rig.bones.length} bones; travel scaled by ${fixed(scale, 3)}.`);
  if (result.twisted.length) report.push(`Twist shared with: ${result.twisted.join(', ')}.`);
  const resting = map.unmappedTarget.filter(id => !result.twisted.includes(id));
  if (resting.length) report.push(`At rest: ${resting.join(', ')}.`);
  if (loopBlend) {
    const closed = closeLoop(result, hips, { blend: loopBlend });
    result = closed.motion;
    report.push(`Loop gap ${fixed(closed.before.angleDeg, 2)}° → ${fixed(closed.after.angleDeg, 2)}°.`);
  }
  if (path) {
    // Before the foot lock, so planted feet are planted on the edited path.
    result = retravel(result, hips, path);
    const end = trajectoryOf(result, hips).at(-1).position;
    report.push(`Travel path edited; it now ends ${fixed(end[0], 3)} X, ${fixed(end[2], 3)} Z from the start.`);
  }
  if (footLock) {
    const floor = restFloor(rig), slope = (slopePercent || 0) / 100;
    const locked = lockFeet(result, { ...contact, ground: (x, z) => floor + slope * z });
    result = locked.motion;
    contactReport = locked.report;
    const minimum = contact.minDuration ?? 0.1;
    for (const foot of locked.report) for (const part of [foot, foot.toe]) if (part)
      report.push(`${part.boneId}: ${part.contacts.length} contacts, slide ${fixed(part.before.drift)} → ${fixed(part.after.drift)}.` +
        (part.contacts.length ? '' : ` Longest time inside the height and speed limits was ${fixed(part.longestRun, 2)} s; ` +
          `a contact needs ${fixed(minimum, 2)} s. Raise the limits under Cleanup if this foot should plant.`));
    report.push(`Pelvis lowered up to ${fixed(locked.maxPelvisDrop)}${locked.unreachedFrames ? `; ${locked.unreachedFrames} frames out of reach` : ''}.`);
  }
  if (root !== 'keep') {
    result = extractRootMotion(result, hips, { mode: root }).motion;
    report.push(root === 'bone' ? 'Travel moved to the root bone.' : 'Travel removed (in place).');
  }
  if (reduce) {
    const reduced = reduceKeys(result, { position: 0.001, angleDeg: 0.5 });
    result = reduced.motion;
    report.push(`Keys ${reduced.before} → ${reduced.after}; max error ${fixed(reduced.maxPosition)} units, ${fixed(reduced.maxAngleDeg, 2)}°.`);
  }
  return { ...result, map, report, contactReport };
}

// Export to GLB, read it back and compare world transforms; also the project JSON form.
export async function checkRoundTrip(motion) {
  const { object, clip, ids } = motionToObject(motion);
  const bytes = new Uint8Array(await new GLTFExporter().parseAsync(object, { binary: true, animations: [clip] }));
  const glb = compareMotion(motion, await loadMotion('check.glb', bytes, { fps: motion.fps }), { idMap: ids });
  const tracks = validateRigAnimationTracks(motion.rig, JSON.parse(JSON.stringify(motion.tracks)));
  const project = compareMotion(motion, { ...motion, tracks });
  return { glb, project };
}

// Hand corrections are kept on the character (mesh.userData), so the project file carries them. The data
// comes from a file: take only {source bone: target bone or null} pairs that name bones of these two rigs.
export function savedOverrides(userData, source, target) {
  const saved = userData?.scultaBoneMap;
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).slice(0, 1024).filter(([from, to]) =>
    source.boneIndexById.has(from) && (to === null || (typeof to === 'string' && target.boneIndexById.has(to)))));
}

const HTML = `
  <summary>Motion capture</summary>
  <p>Load BVH, FBX or GLB motion, then apply it to the selected rigged character.</p>
  <label>Motion file <input type="file" data-m="file" accept=".bvh,.glb,.gltf,.fbx,.c3d"></label>
  <button type="button" data-m="capture">Use the selected scene clip</button>
  <label>Distance multiplier <input type="number" data-m="scale" value="1" min="0.000001" step="any"></label>
  <label>Up axis <select data-m="up"><option>Y</option><option>Z</option><option>X</option></select></label>
  <label>Turn (degrees) <input type="number" data-m="yaw" value="0" step="15"></label>
  <details><summary>Bone map</summary><button type="button" data-m="map">Match bones</button><button type="button" data-m="automap">Forget hand corrections</button><div data-m="bones"></div></details>
  <details><summary>Cleanup</summary>
    <label><input type="checkbox" data-m="dropouts"> Repair dropouts automatically</label>
    <label>Dropout jump (degrees per frame) <input type="number" data-m="jump" value="15" min="1" step="any"></label>
    <label>Longest dropout to repair (s) <input type="number" data-m="dmax" value="0.5" min="0.05" step="any"></label>
    <button type="button" data-m="find">Find dropouts</button>
    <label>Repair from (s) <input type="number" data-m="from" min="0" step="any"></label>
    <label>Repair to (s) <input type="number" data-m="to" min="0" step="any"></label>
    <label>Spike threshold (source units) <input type="number" data-m="spike" value="0" min="0" step="any"></label>
    <label>Smoothing (0–1) <input type="number" data-m="smooth" value="0" min="0" max="1" step="0.1"></label>
    <label>Resample to fps (0 = keep) <input type="number" data-m="fps" value="0" min="0" max="240" step="1"></label>
    <label>Loop blend (s, 0 = off) <input type="number" data-m="loop" value="0" min="0" step="0.1"></label>
    <label><input type="checkbox" data-m="feet"> Lock planted feet</label>
    <label><input type="checkbox" data-m="toes" checked> Lock planted toes (needs toe bones)</label>
    <label>Contact height (% of body height) <input type="number" data-m="cheight" value="5" min="0" step="any"></label>
    <label>Contact speed (body heights per second) <input type="number" data-m="cspeed" value="0.5" min="0" step="any"></label>
    <label>Shortest contact (s) <input type="number" data-m="cmin" value="0.1" min="0" step="any"></label>
    <label>Ground slope (% rise forward) <input type="number" data-m="slope" value="0" step="1"></label>
    <label>Travel <select data-m="root"><option value="keep">Keep on hips</option><option value="inPlace">In place</option><option value="bone">Move to root bone</option></select></label>
    <label><input type="checkbox" data-m="align" checked> Match rest pose directions</label>
    <label><input type="checkbox" data-m="reduce"> Reduce keys (0.001 units, 0.5°)</label>
  </details>
  <div data-m="path"></div>
  <button type="button" data-m="apply">Apply to selected character</button>
  <button type="button" data-m="undo" disabled>Undo apply</button>
  <button type="button" data-m="check" disabled>Check GLB round trip</button>
  <output data-m="status" role="status"></output>`;

export function installMotionStudio({ root, getView, save }) {
  const panel = document.createElement('details');
  panel.id = 'motion-studio';
  panel.innerHTML = HTML;
  root.after(panel);
  const get = name => panel.querySelector(`[data-m="${name}"]`);
  // After every child panel exists, so their controls are touch-sized too.
  const size = () => {
    for (const el of panel.querySelectorAll('summary,button,select,input,label')) el.style.minHeight = '44px';
    for (const el of panel.querySelectorAll('label')) el.style.display = 'block';
  };
  const status = text => { get('status').textContent = text; };
  // file: kept so units, axis and turn can be changed without picking it again.
  let file = null, captured = null, applied = null;

  const target = () => {
    const view = getView(), rigs = view?.riggedMeshes;
    const mesh = rigs?.has(view.selectedObject) ? view.selectedObject : rigs?.size === 1 ? [...rigs.keys()][0] : null;
    if (!mesh) throw new Error('Select a rigged character first (Rigging workspace → Auto rig).');
    return { view, mesh, state: rigs.get(mesh) };
  };
  const source = async () => {
    const options = { scale: get('scale').valueAsNumber, up: get('up').value, yaw: get('yaw').valueAsNumber };
    if (file) return loadMotion(file.name, file.bytes, options);
    if (captured) return turnMotion(captured, options.yaw);
    throw new Error('Load a motion first.');
  };
  const describe = m => `${m.name}: ${m.rig.bones.length} joints, ${fixed(m.duration, 2)} s at ${fixed(m.fps, 1)} fps.` +
    m.warnings.map(w => '\n' + w).join('');
  const run = action => async () => {
    try { await action(); } catch (error) { status(error.message); }
  };
  const dropoutLimits = () => ({ jumpDeg: get('jump').valueAsNumber, maxSeconds: get('dmax').valueAsNumber });
  // Everything that shapes the motion before the travel path is edited.
  const shaping = (motion, mesh, state) => {
    const from = get('from').value, to = get('to').value;
    if ((from === '') !== (to === '')) throw new Error('Give both repair times, or neither.');
    return { overrides: savedOverrides(mesh.userData, motion.rig, state.rig), align: get('align').checked,
      dropouts: get('dropouts').checked ? dropoutLimits() : null, fps: get('fps').valueAsNumber,
      repair: from === '' ? null : [Number(from), Number(to)], spike: get('spike').valueAsNumber,
      smooth: get('smooth').valueAsNumber, loopBlend: get('loop').valueAsNumber };
  };
  const paths = installPathEditor({ parent: get('path'), onError: status, source: async () => {
    const motion = await source(), { mesh, state } = target();
    const out = buildPerformance(motion, state.rig, shaping(motion, mesh, state));
    return trajectoryOf(out, out.hips);
  } });
  async function load(name, bytes) {
    file = { name, bytes };
    captured = null;
    paths.reset();
    get('bones').replaceChildren();
    status(describe(await source()));
  }
  function show(view, state, tracks) {
    state.tracks = tracks;
    view.animationPlaying = false;
    view.animationCurrentTime = 0;
    // Bones without a key in the restored set must not keep the previous pose.
    for (const bone of state.rig.bones) {
      const node = state.bones.get(bone.id);
      node.position.fromArray(bone.restTransform.position);
      node.quaternion.fromArray(bone.restTransform.quaternion);
      node.scale.fromArray(bone.restTransform.scale);
    }
    view.applyAnimationPose(0);
    view.onAnimationChange(view.describeAnimation());
    view.hasEdits = true;
    save();
  }

  function keep(view, mesh, overrides) {
    if (overrides) mesh.userData.scultaBoneMap = overrides;
    else delete mesh.userData.scultaBoneMap;
    view.hasEdits = true;
    save();
  }

  get('file').onchange = run(async () => {
    const picked = get('file').files[0];
    if (!picked) return;
    if (picked.size > 25 * 1024 * 1024) throw new Error('Motion files are limited to 25 MiB.');
    await load(picked.name, new Uint8Array(await picked.arrayBuffer()));
  });
  for (const name of ['scale', 'up', 'yaw']) get(name).onchange = run(async () => status(describe(await source())));
  get('capture').onclick = run(async () => {
    const view = getView(), clip = view?.importedClips?.[view.importedClip];
    if (!clip) throw new Error('This scene has no animation clip.');
    view.importedMixer.stopAllAction(); // read the rest pose, not the current frame
    try { captured = { ...motionFromObject(view.modelRoot, clip), name: clip.name }; }
    finally { view.bindImportedClip(view.importedClip); view.applyAnimationPose(view.animationCurrentTime); }
    file = null;
    paths.reset();
    get('bones').replaceChildren();
    status(describe(captured));
  });
  get('map').onclick = run(async () => {
    const motion = await source(), { view, mesh, state } = target();
    const overrides = savedOverrides(mesh.userData, motion.rig, state.rig);
    const map = mapSkeletons(motion.rig, state.rig, overrides);
    get('bones').replaceChildren(...state.rig.bones.map(bone => {
      const label = document.createElement('label'), select = document.createElement('select');
      label.textContent = bone.name + ' ';
      label.style.display = 'block';
      select.style.minHeight = '44px';
      select.dataset.bone = bone.id;
      select.add(new Option('— at rest —', ''));
      for (const s of motion.rig.bones) select.add(new Option(s.name, s.id));
      select.value = map.mappings.find(m => m.targetId === bone.id)?.sourceId ?? '';
      select.onchange = () => {
        // One source drives one target: release this target's old source, then assign.
        const old = mapSkeletons(motion.rig, state.rig, overrides).mappings.find(m => m.targetId === bone.id)?.sourceId;
        const next = { ...mesh.userData.scultaBoneMap };
        if (old) next[old] = null;
        if (select.value) next[select.value] = bone.id;
        keep(view, mesh, next);
        get('map').click();
      };
      label.append(select);
      return label;
    }));
    status(`Matched ${map.mappings.length} of ${state.rig.bones.length} bones.`);
  });
  get('automap').onclick = run(async () => {
    const { view, mesh } = target();
    keep(view, mesh, null);
    get('bones').replaceChildren();
    status('Hand corrections removed. Match bones shows the automatic map.');
  });
  get('find').onclick = run(async () =>
    status(describeDropouts(findDropouts(await source(), dropoutLimits()), 'Found')));
  get('apply').onclick = run(async () => {
    const motion = await source(), { view, mesh, state } = target();
    const out = buildPerformance(motion, state.rig, {
      ...shaping(motion, mesh, state), path: paths.value(),
      footLock: get('feet').checked, slopePercent: get('slope').valueAsNumber,
      contact: { toes: get('toes').checked, heightFraction: get('cheight').valueAsNumber / 100,
        speedFraction: get('cspeed').valueAsNumber, minDuration: get('cmin').valueAsNumber }, root: get('root').value, reduce: get('reduce').checked });
    const tracks = new Map(validateRigAnimationTracks(state.rig, out.tracks).map(t => [t.objectId, t]));
    applied = { state, previous: state.tracks, made: keyStamp(tracks), result: out };
    show(view, state, tracks);
    const paused = view.releaseBakedClip();
    get('undo').disabled = get('check').disabled = false;
    status([`Applied to the character. Press Play in the timeline.`,
      ...(paused ? [`Switched the timeline from “${paused}” to authored keys; pick it again to see it.`] : []), ...out.report].join('\n'));
  });
  get('undo').onclick = run(async () => {
    const view = getView(), state = [...view.riggedMeshes.values()].find(s => s === applied?.state);
    if (!state) throw new Error('That character is no longer in the scene.');
    if (keyStamp(state.tracks) !== applied.made) throw new Error(STALE_UNDO);
    show(view, state, applied.previous);
    applied = null;
    get('undo').disabled = get('check').disabled = true;
    status('Previous bone keys restored.');
  });
  get('check').onclick = run(async () => {
    if (!applied) throw new Error('Apply a motion first.');
    // Compare what the character holds now, not the value computed before storing it.
    const { state, result } = applied;
    const held = { rig: state.rig, tracks: [...state.tracks.values()], duration: result.duration, fps: result.fps };
    const { glb, project } = await checkRoundTrip(held);
    status(`GLB round trip over ${glb.samples} samples: ${glb.maxPosition.toExponential(1)} units, ${fixed(glb.maxAngleDeg, 4)}°.\n` +
      `Project form: ${project.maxPosition.toExponential(1)} units. Bone motion only; morphs and skinning are not compared here.`);
  });

  size();
  return {
    element: panel,
    // Returns false when there is no rigged character, so the caller keeps its own import path.
    async offer(name, bytes) {
      if (!getView()?.riggedMeshes?.size) return false;
      panel.open = true;
      try { await load(name, bytes); } catch (error) { status(error.message); }
      panel.scrollIntoView({ block: 'nearest' });
      return true;
    }
  };
}
