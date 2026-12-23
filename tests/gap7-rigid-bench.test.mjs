import test from 'node:test';
import assert from 'node:assert/strict';
import Jolt from 'jolt-physics/wasm-compat';
import { createWorld } from '../app/src/main/assets/js/physics-core.mjs';
import { createRigidWorld } from '../app/src/main/assets/js/physics-world.mjs';

const J = await Jolt();

function joltMomentum(bodies, steps) {
  const NON = 0, MOVING = 1;
  const filter = new J.ObjectLayerPairFilterTable(2);
  filter.EnableCollision(MOVING, MOVING);
  filter.EnableCollision(NON, MOVING);
  const layers = new J.BroadPhaseLayerInterfaceTable(2, 2);
  layers.MapObjectToBroadPhaseLayer(NON, new J.BroadPhaseLayer(0));
  layers.MapObjectToBroadPhaseLayer(MOVING, new J.BroadPhaseLayer(1));
  const js = new J.JoltSettings();
  js.mObjectLayerPairFilter = filter;
  js.mBroadPhaseLayerInterface = layers;
  js.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(layers, 2, filter, 2);
  const iface = new J.JoltInterface(js);
  const system = iface.GetPhysicsSystem();
  const bi = system.GetBodyInterface();
  system.SetGravity(new J.Vec3(0, 0, 0));
  const live = bodies.map((b) => {
    const s = new J.BodyCreationSettings(new J.SphereShape(b.radius), new J.RVec3(...b.position), new J.Quat(0, 0, 0, 1), J.EMotionType_Dynamic, MOVING);
    s.mFriction = 0;
    s.mRestitution = b.restitution;
    s.mLinearDamping = 0;
    s.mAngularDamping = 0;
    s.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
    s.mMassPropertiesOverride.mMass = b.mass;
    const made = bi.CreateBody(s);
    bi.AddBody(made.GetID(), J.EActivation_Activate);
    bi.SetLinearVelocity(made.GetID(), new J.Vec3(...b.linearVelocity));
    return { mass: b.mass, body: made };
  });
  const totalP = () => {
    let px = 0;
    for (const it of live) px += it.mass * it.body.GetLinearVelocity().GetX();
    return px;
  };
  const p0 = totalP();
  const t0 = performance.now();
  for (let i = 0; i < steps; i++) iface.Step(1 / 60, 1);
  const ms = performance.now() - t0;
  const p1 = totalP();
  const vx = live.map((it) => it.body.GetLinearVelocity().GetX());
  J.destroy(iface);
  J.destroy(js);
  return { ms, p0, p1, vx };
}

test('G7.02 benchmark: Jolt 1.1.2 vs pure-JS baseline (falling, stacking, momentum)', () => {
  const floor = { id: 'floor', motion: 'static', mode: 'static', shape: 'box', size: [20, 0.5, 20], halfExtents: [20, 0.5, 20], position: [0, -0.5, 0] };

  // 1. Falling (20 boxes, 180 steps = 3s)
  const fallJolt = [floor, ...Array.from({ length: 20 }, (_, i) => ({ id: 'f' + i, shape: 'box', size: [0.5, 0.5, 0.5], mass: 1 + (i % 5), position: [(i % 5) * 2 - 4, 3 + Math.floor(i / 5) * 2, 0] }))];
  const fallJs = [floor, ...Array.from({ length: 20 }, (_, i) => ({ id: 'f' + i, shape: 'box', halfExtents: [0.5, 0.5, 0.5], mass: 1 + (i % 5), position: [(i % 5) * 2 - 4, 3 + Math.floor(i / 5) * 2, 0] }))];

  const tFJ0 = performance.now();
  const wFJ = createWorld(J, { bodies: fallJolt });
  for (let i = 0; i < 180; i++) wFJ.step(1 / 60);
  const fallJoltMs = performance.now() - tFJ0;
  const fallJoltY = wFJ.transforms().get('f0').position[1];
  wFJ.dispose();

  const tFJs0 = performance.now();
  const wFJs = createRigidWorld({ bodies: fallJs });
  wFJs.stepN(180);
  const fallJsMs = performance.now() - tFJs0;
  const fallJsY = wFJs.getBody('f0').position[1];

  assert.ok(Math.abs(fallJoltY - 0.5) < 0.05, `Jolt fall y=${fallJoltY}`);
  assert.ok(Math.abs(fallJsY - 0.5) < 0.05, `JS fall y=${fallJsY}`);

  // 2. Stacking (5-box stack, 300 steps = 5s)
  const stackJolt = [floor, ...Array.from({ length: 5 }, (_, i) => ({ id: 's' + i, shape: 'box', size: [0.5, 0.5, 0.5], mass: 1, position: [0, 0.51 + i, 0] }))];
  const stackJs = [floor, ...Array.from({ length: 5 }, (_, i) => ({ id: 's' + i, shape: 'box', halfExtents: [0.5, 0.5, 0.5], mass: 1, position: [0, 0.51 + i, 0] }))];

  const tSJ0 = performance.now();
  const wSJ = createWorld(J, { bodies: stackJolt });
  for (let i = 0; i < 300; i++) wSJ.step(1 / 60);
  const stackJoltMs = performance.now() - tSJ0;
  const stackJoltTop = wSJ.transforms().get('s4').position[1];
  wSJ.dispose();

  const tSJs0 = performance.now();
  const wSJs = createRigidWorld({ bodies: stackJs });
  wSJs.stepN(300);
  const stackJsMs = performance.now() - tSJs0;
  const stackJsTop = wSJs.getBody('s4').position[1];

  assert.ok(Math.abs(stackJoltTop - 4.5) < 0.05, `Jolt stack top=${stackJoltTop}`);
  assert.ok(Math.abs(stackJsTop - 4.5) < 0.06, `JS stack top=${stackJsTop}`);

  // 3. Momentum conservation (zero-g elastic sphere collision, 240 steps = 4s)
  const momBodies = [
    { id: 'a', shape: 'sphere', radius: 0.5, mass: 2, position: [-3, 0, 0], linearVelocity: [4, 0, 0], restitution: 1, angularDamping: 0 },
    { id: 'b', shape: 'sphere', radius: 0.5, mass: 5, position: [3, 0, 0], linearVelocity: [-1, 0, 0], restitution: 1, angularDamping: 0 }
  ];
  const mJ = joltMomentum(momBodies, 240);
  const wMJs = createRigidWorld({ gravity: [0, 0, 0], bodies: momBodies });
  const pJs0 = wMJs.totalMomentum()[0];
  const tMJs0 = performance.now();
  wMJs.stepN(240);
  const momJsMs = performance.now() - tMJs0;
  const pJs1 = wMJs.totalMomentum()[0];

  const joltDrift = Math.abs(mJ.p1 - mJ.p0);
  const jsDrift = Math.abs(pJs1 - pJs0);
  assert.ok(joltDrift < 1e-4, `Jolt momentum drift=${joltDrift}`);
  assert.ok(jsDrift < 1e-6, `JS momentum drift=${jsDrift}`);
  assert.ok(mJ.vx[0] < 0 && mJ.vx[1] > 0, 'Jolt spheres bounced');

  console.log(JSON.stringify({
    falling_20x180: { jolt_ms: +fallJoltMs.toFixed(2), js_ms: +fallJsMs.toFixed(2), jolt_y: +fallJoltY.toFixed(4), js_y: +fallJsY.toFixed(4) },
    stacking_5x300: { jolt_ms: +stackJoltMs.toFixed(2), js_ms: +stackJsMs.toFixed(2), jolt_top: +stackJoltTop.toFixed(4), js_top: +stackJsTop.toFixed(4) },
    momentum_2x240: { jolt_ms: +mJ.ms.toFixed(2), js_ms: +momJsMs.toFixed(2), jolt_drift: +joltDrift.toExponential(2), js_drift: +jsDrift.toExponential(2) }
  }));
});
