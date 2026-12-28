// G20.39, 42 and 45: strip cuts, walking on stairs, rigid contacts and torn cloth.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import Jolt from 'jolt-physics/wasm-compat';
import * as N from '../app/src/main/assets/js/nla-core.mjs';
import { replay } from '../app/src/main/assets/js/physics-core.mjs';
import { createTear } from '../app/src/main/assets/js/tear-sim.mjs';
import { createRig, sampleRigPose } from '../app/src/main/assets/js/rigging-core.mjs';
import { transformPoint, worldPoseMatrices } from '../app/src/main/assets/js/rig-contract.mjs';
import { proceduralMotion } from '../app/src/main/assets/js/procedural-motion.mjs';

test('a split strip shows no other pose just before the cut', () => {
  const clips = [new T.AnimationClip('a', 2, [new T.VectorKeyframeTrack('leg.position', [0, 2], [10, 0, 0, 20, 0, 0])])];
  let doc = N.addTrack(N.emptyNla());
  doc = N.addStrip(doc, 't1', { clip: { index: 0, name: 'a' }, out: 2 });
  for (const mode of ['override', 'additive']) {
    doc.tracks.at(-1).mode = mode;
    const id = doc.tracks.at(-1).strips[0].id, cut = N.compileNla(T, N.splitStrip(doc, id, 1.3), clips), same = N.compileNla(T, doc, clips);
    for (const e of [-1e-6, -1e-8, -1e-9, -1e-13, -4e-16, 0, 4e-16, 1e-13, 1e-9])
      assert.ok(Math.abs(cut.evaluate(1.3 + e).get('leg.position')[0] - same.evaluate(1.3 + e).get('leg.position')[0]) < 1e-4, `${mode} ${e}`);
  }
});

const bone = (id, parentId, position) => ({ id, name: id, parentId, restTransform: { position, quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } });
const biped = () => createRig([bone('hips', null, [0, 1, 0]), bone('spine', 'hips', [0, 0.2, 0]), bone('chest', 'spine', [0, 0.2, 0]), bone('neck', 'chest', [0, 0.2, 0]), bone('head', 'neck', [0, 0.1, 0]),
  ...[['.L', 1], ['.R', -1]].flatMap(([s, x]) => [bone('hip' + s, 'hips', [0.1 * x, 0, 0]), bone('knee' + s, 'hip' + s, [0, -0.46, 0.01]), bone('foot' + s, 'knee' + s, [0, -0.46, -0.01]), bone('toes' + s, 'foot' + s, [0, -0.06, 0.14])])]);

test('on stairs no foot enters a step, standing or swinging, and neither feet nor hips jump', () => {
  for (const [rise, run, speed] of [0.5, 0.8, 1.4].flatMap(speed => [[0.12, 0.35], [0.2, 0.25], [0.22, 2], [-0.12, 0.35], [-0.15, 0.3], [-0.2, 0.25]].map(stair => [...stair, speed]))) {
    const rig = biped(), made = proceduralMotion(rig, { segments: [{ duration: 5, speed }], terrain: { kind: 'stairs', rise, run, start: 0.5 } });
    let last, feet = {};
    for (let i = 0; i <= 600; i++) {
      const t = i / 120, m = worldPoseMatrices(rig, new Map(sampleRigPose(rig, made.tracks, t).map(p => [p.boneId, p.transform])));
      const at = (id, v = [0, 0, 0]) => transformPoint(m[rig.boneIndexById.get(id)], v);
      for (const s of ['.L', '.R']) {
        const foot = at('foot' + s), knee = at('knee' + s);
        for (const [id, q] of [['heel', at('foot' + s, [0, -0.07, -0.05])], ['ball', at('toes' + s)], ['tip', at('toes' + s, [0, 0, 0.07])],
          ...[1 / 3, 2 / 3].map(u => ['shin', foot.map((v, k) => v + (knee[k] - v) * u)])]) {
          const inside = made.ground(q[0], q[2]) - q[1];
          assert.ok(inside < 0.02, `rise ${rise} run ${run} at ${speed} m/s: ${id + s} ${inside} inside at ${t}`);
        }
        // Before, a foot could change its foothold in the last frame and jump: over 20 m/s here.
        if (feet[s] !== undefined) assert.ok(Math.abs(foot[1] - feet[s]) * 120 < 7, `rise ${rise} run ${run} at ${speed} m/s: foot${s} jumps at ${t}`);
        feet[s] = foot[1];
      }
      const y = at('hips')[1];
      // Before, the hips fell a whole step within two frames: up to 3.5 m/s here.
      if (last !== undefined) assert.ok(Math.abs(y - last) * 120 < 2.2, `rise ${rise} at ${speed} m/s: hips move ${(y - last) * 120} m/s at ${t}`);
      last = y;
    }
  }
});

test('a fast body stops at a thin wall and a small one does not sink into the floor', async () => {
  const J = await Jolt(), floor = { id: 'Floor', shape: 'box', size: [20, 0.5, 20], motion: 'static', position: [0, -0.5, 0] };
  const wall = { id: 'Wall', shape: 'box', size: [0.05, 3, 3], motion: 'static', position: [5, 3, 0] };
  for (const speed of [20, 50, 200, 400]) {
    const far = Math.max(...replay(J, { bodies: [floor, wall, { id: 'Ball', shape: 'sphere', size: [0.1, 0.1, 0.1], position: [0, 2, 0], linearVelocity: [speed, 0, 0] }] }, 60).map(f => f.get('Ball').position[0]));
    assert.ok(far < 4.87, `${speed} m/s reached ${far}`);
  }
  const y = replay(J, { bodies: [floor, { id: 'Ball', shape: 'sphere', size: [0.05, 0.05, 0.05], position: [0, 1, 0] }] }, 240).at(-1).get('Ball').position[1];
  assert.ok(Math.abs(y - 0.05) < 0.004, `rests at ${y}`);
});

test('torn cloth keeps a valid mesh and tears the same way twice', () => {
  const g = new T.CapsuleGeometry(0.15, 0.6, 8, 20).translate(0, 0.5, 0);
  const parts = [{ positions: Float32Array.from(g.getAttribute('position').array), indices: Uint32Array.from(g.index.array), selected: true }];
  const tear = () => {
    const t = createTear(parts, { fabric: 'cotton', seed: 3 }), p = t.nearest([0, 0.5, 0.16]).point;
    t.grab(1, p);
    for (let i = 0; i < 50; i++) { t.drag(1, [p[0], p[1], p[2] + 0.012 * i]); t.step(1 / 60); }
    return t;
  };
  const a = tear(), { positions, indices } = a.final(), again = tear().final(), edges = new Map();
  assert.ok(a.info().torn > 0);
  assert.deepEqual(again, { positions, indices });
  assert.ok(positions.every(Number.isFinite));
  for (let k = 0; k < indices.length; k += 3) {
    const t = indices.slice(k, k + 3);
    assert.ok(new Set(t).size === 3 && t.every(i => i < positions.length / 3));
    for (let j = 0; j < 3; j++) { const e = [t[j], t[(j + 1) % 3]].sort((x, y) => x - y).join(); edges.set(e, (edges.get(e) ?? 0) + 1); }
  }
  assert.ok([...edges.values()].every(n => n <= 2), 'no edge has three faces');
});
