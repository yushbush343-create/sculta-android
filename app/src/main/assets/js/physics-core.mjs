// Rigid-body authoring and replay on top of JoltPhysics. The Jolt module is injected so this file
// stays testable and the app can load the 2 MB WASM lazily.
export const SHAPES = ['box', 'sphere', 'capsule'];
export const MOTIONS = ['static', 'dynamic', 'kinematic'];
export const JOINTS = ['fixed', 'point', 'hinge', 'distance'];
export const LIMITS = { bodies: 256, constraints: 128, frames: 1800 };

const vec = (v, name, n = 3) => {
  if (!Array.isArray(v) || v.length !== n || v.some(x => !Number.isFinite(x) || Math.abs(x) > 1e6)) {
    throw Error(`Invalid ${name}.`);
  }
  return [...v];
};
const range = (v, name, lo, hi) => {
  if (!Number.isFinite(v) || v < lo || v > hi) throw Error(`Invalid ${name}.`);
  return v;
};

export function body(input) {
  const o = {
    id: String(input.id ?? ''), target: input.target == null ? null : String(input.target),
    shape: input.shape ?? 'box', size: input.size ?? [.5, .5, .5], motion: input.motion ?? 'dynamic',
    mass: input.mass ?? 1, friction: input.friction ?? .5, restitution: input.restitution ?? .1,
    position: input.position ?? [0, 0, 0], rotation: input.rotation ?? [0, 0, 0, 1]
  };
  if (!/^[\w .-]{1,40}$/.test(o.id)) throw Error('Body names use letters, digits, spaces, dots and dashes.');
  if (!SHAPES.includes(o.shape) || !MOTIONS.includes(o.motion)) throw Error('Invalid body type.');
  o.size = vec(o.size, 'collider size');
  if (o.size.some(x => x <= 0)) throw Error('Collider size must be positive.');
  o.position = vec(o.position, 'position');
  o.rotation = vec(o.rotation, 'rotation', 4);
  const length = Math.hypot(...o.rotation);
  if (length < 1e-6) throw Error('Invalid rotation.');
  o.rotation = o.rotation.map(x => x / length);
  o.mass = range(o.mass, 'mass', .001, 1e5);
  o.friction = range(o.friction, 'friction', 0, 2);
  o.restitution = range(o.restitution, 'restitution', 0, 1);
  return o;
}

export function joint(input) {
  const o = {
    id: String(input.id ?? ''), type: input.type ?? 'point', a: String(input.a ?? ''), b: input.b == null ? null : String(input.b),
    point: input.point ?? [0, 0, 0], axis: input.axis ?? [0, 0, 1], limits: input.limits ?? [-Math.PI / 2, Math.PI / 2],
    distance: input.distance ?? [0, 1]
  };
  if (!/^[\w .-]{1,40}$/.test(o.id)) throw Error('Constraint names use letters, digits, spaces, dots and dashes.');
  if (!JOINTS.includes(o.type)) throw Error('Invalid constraint type.');
  o.point = vec(o.point, 'constraint point');
  o.axis = vec(o.axis, 'constraint axis');
  if (Math.hypot(...o.axis) < 1e-6) throw Error('Constraint axis cannot be zero.');
  o.limits = vec(o.limits, 'hinge limits', 2);
  if (o.limits[0] > o.limits[1] || o.limits[0] < -Math.PI || o.limits[1] > Math.PI) throw Error('Invalid hinge limits.');
  o.distance = vec(o.distance, 'distance limits', 2);
  if (o.distance[0] < 0 || o.distance[0] > o.distance[1]) throw Error('Invalid distance limits.');
  return o;
}

export function settings(input = {}) {
  const gravity = vec(input.gravity ?? [0, -9.81, 0], 'gravity');
  const fps = input.fps ?? 60;
  if (![30, 60, 120].includes(fps)) throw Error('Physics rate must be 30, 60 or 120.');
  const bodies = (input.bodies ?? []).map(body), joints = (input.constraints ?? []).map(joint);
  if (bodies.length > LIMITS.bodies) throw Error(`Use at most ${LIMITS.bodies} rigid bodies.`);
  if (joints.length > LIMITS.constraints) throw Error(`Use at most ${LIMITS.constraints} constraints.`);
  const ids = new Set(bodies.map(b => b.id));
  if (ids.size !== bodies.length) throw Error('Body names must be unique.');
  if (new Set(joints.map(j => j.id)).size !== joints.length) throw Error('Constraint names must be unique.');
  for (const j of joints) {
    if (!ids.has(j.a) || (j.b !== null && !ids.has(j.b)) || j.a === j.b) throw Error(`Constraint ${j.id} needs two existing bodies, or one body and the world.`);
    if (bodies.find(b => b.id === j.a).motion !== 'dynamic' && (j.b === null || bodies.find(b => b.id === j.b).motion !== 'dynamic')) {
      throw Error(`Constraint ${j.id} needs at least one dynamic body.`);
    }
  }
  return { gravity, fps, bodies, constraints: joints };
}

// Replay builds a fresh Jolt system every time, so Reset is exact and leaves no hidden velocity.
export function createWorld(J, config) {
  const cfg = settings(config);
  const owned = [];
  const keep = x => (owned.push(x), x);
  const NON = 0, MOVING = 1;
  const filter = new J.ObjectLayerPairFilterTable(2); // layer tables are never destroyed: Jolt WASM traps on it
  filter.EnableCollision(MOVING, MOVING);
  filter.EnableCollision(NON, MOVING);
  const layers = new J.BroadPhaseLayerInterfaceTable(2, 2);
  layers.MapObjectToBroadPhaseLayer(NON, new J.BroadPhaseLayer(0));
  layers.MapObjectToBroadPhaseLayer(MOVING, new J.BroadPhaseLayer(1));
  const js = keep(new J.JoltSettings());
  js.mObjectLayerPairFilter = filter;
  js.mBroadPhaseLayerInterface = layers;
  js.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(layers, 2, filter, 2); // owned by the interface
  const iface = new J.JoltInterface(js);
  const system = iface.GetPhysicsSystem(), bodies = system.GetBodyInterface();
  system.SetGravity(new J.Vec3(...cfg.gravity));
  const live = new Map();
  const motion = { static: J.EMotionType_Static, dynamic: J.EMotionType_Dynamic, kinematic: J.EMotionType_Kinematic };
  for (const b of cfg.bodies) {
    const [x, y, z] = b.size;
    const shape = b.shape === 'box' ? new J.BoxShape(new J.Vec3(x, y, z), Math.min(.05, x/2, y/2, z/2))
      : b.shape === 'sphere' ? new J.SphereShape(x)
      : new J.CapsuleShape(Math.max(1e-3, y), x);
    const s = new J.BodyCreationSettings(shape, new J.RVec3(...b.position), new J.Quat(...b.rotation), motion[b.motion], b.motion === 'static' ? NON : MOVING);
    s.mFriction = b.friction;
    s.mRestitution = b.restitution;
    if (b.motion === 'dynamic') {
      s.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
      s.mMassPropertiesOverride.mMass = b.mass;
    }
    const made = bodies.CreateBody(s);
    bodies.AddBody(made.GetID(), b.motion === 'static' ? J.EActivation_DontActivate : J.EActivation_Activate);
    live.set(b.id, made);

  }
  // The world anchor is a static body at the origin; constraints reference it when b is null.
  let anchor = null;
  const world = () => anchor ??= (() => {
    const a = bodies.CreateBody(new J.BodyCreationSettings(new J.SphereShape(.01), new J.RVec3(0, 0, 0), new J.Quat(0, 0, 0, 1), J.EMotionType_Static, NON));
    // Keep the anchor out of the broad phase so it cannot collide.
    return a;
  })();
  for (const c of cfg.constraints) {
    const p = new J.RVec3(...c.point), ax = new J.Vec3(...c.axis).Normalized();
    let s;
    if (c.type === 'fixed') { s = new J.FixedConstraintSettings(); s.mAutoDetectPoint = true; }
    else if (c.type === 'point') { s = new J.PointConstraintSettings(); s.mPoint1 = p; s.mPoint2 = p; }
    else if (c.type === 'distance') { s = new J.DistanceConstraintSettings(); s.mPoint1 = p; s.mPoint2 = p; s.mMinDistance = c.distance[0]; s.mMaxDistance = c.distance[1]; }
    else {
      s = new J.HingeConstraintSettings(); s.mPoint1 = p; s.mPoint2 = p;
      const normal = Math.abs(ax.GetY()) < .9 ? new J.Vec3(0, 1, 0) : new J.Vec3(1, 0, 0);
      const n = ax.Cross(normal).Cross(ax).Normalized();
      s.mHingeAxis1 = ax; s.mHingeAxis2 = ax; s.mNormalAxis1 = n; s.mNormalAxis2 = n;
      s.mLimitsMin = c.limits[0]; s.mLimitsMax = c.limits[1];
    }
    s.mSpace = J.EConstraintSpace_WorldSpace;
    system.AddConstraint(s.Create(live.get(c.a), c.b === null ? world() : live.get(c.b)));
  }
  let steps = 0,bodyReads=0,wasmCalls=0;
  // Read only requested body state; one snapshot is two Jolt object getters
  // plus seven scalar getters. This avoids unused static-floor reads and
  // Map/object allocation in the actual single-body film worker.
  const readBody = id => {
    const b=live.get(id);
    if(!b)throw Error('Unknown physics body: '+id);
    const p=b.GetPosition(),q=b.GetRotation();
    const result={position:[p.GetX(),p.GetY(),p.GetZ()],rotation:[q.GetX(),q.GetY(),q.GetZ(),q.GetW()]};
    bodyReads++;wasmCalls+=9;
    return result;
  };
  const readAll=()=>new Map([...live.keys()].map(id=>[id,readBody(id)]));
  return {
    config: cfg,
    get steps() { return steps; },
    step(dt = 1 / cfg.fps) {
      if (!(dt > 0 && dt <= .1)) throw Error('Invalid physics step.');
      iface.Step(dt, dt > 1 / 55 ? 2 : 1);
      steps++;
    },
    transforms: readAll,
    transform: readBody,
    readMetrics: ()=>({bodyReads,wasmCalls}),
    dispose() {
      // Only the interface and settings are destroyed. Destroying the layer/filter wrappers traps in
      // Jolt's WASM ("table index is out of bounds"), so those few bytes are left to the interface.
      J.destroy(iface);
      for (const x of owned.reverse()) J.destroy(x);
      live.clear();
    }
  };
}

// Run a simulation from the authored pose and return one transform map per frame.
export function replay(J, config, frames) {
  if (!Number.isInteger(frames) || frames < 1 || frames > LIMITS.frames) throw Error(`Replay 1 to ${LIMITS.frames} frames.`);
  const world = createWorld(J, config);
  try {
    const out = [world.transforms()];
    for (let i = 0; i < frames; i++) { world.step(); out.push(world.transforms()); }
    return out;
  } finally { world.dispose(); }
}

export function reset(config) {
  return new Map(settings(config).bodies.map(b => [b.id, { position: [...b.position], rotation: [...b.rotation] }]));
}
