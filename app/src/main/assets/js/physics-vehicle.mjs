// Gap 7 (G7.26) raycast vehicle dynamics: chassis rigid body, configurable
// wheels (2/4/6+), suspension, Ackermann/direct steering, Pacejka-lite tire
// traction with slip clamp, braking, drive forces, and pluggable raycasts.
// Pure JS, deterministic (no Math.random, no clocks).
// Conventions: right-handed, +Y up, quaternions xyzw, local -Z forward, +X right.
import { M } from './physics-constraints.mjs';
import {
  assertPhysicsScene, makePhysicsIssue, okResult, failResult
} from './physics-contract.mjs';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isVec = (v, n = 3) => Array.isArray(v) && v.length === n && v.every(isNum);

export const VEHICLE_LOCAL_FORWARD = Object.freeze([0, 0, -1]);
export const VEHICLE_LOCAL_RIGHT = Object.freeze([1, 0, 0]);
export const VEHICLE_LOCAL_UP = Object.freeze([0, 1, 0]);

export const TIRE_DEFAULTS = Object.freeze({
  peakLong: 1.05,
  peakLat: 1.0,
  stiffnessLong: 10.0,
  stiffnessLat: 8.5,
  shapeLong: 1.65,
  shapeLat: 1.5,
  maxSlipRatio: 1.5,
  maxSlipAngle: Math.PI / 3
});

// ---------- Tire curve (Pacejka-lite) ----------
/**
 * Simplified Pacejka Magic Formula factor in [-peak, peak].
 * B = stiffness factor, C = shape factor, D = peak factor.
 */
export function pacejkaLite(slip, B = 10, C = 1.6, D = 1.0) {
  if (!isNum(slip) || !isNum(B) || !isNum(C) || !isNum(D)) {
    throw new RangeError('pacejkaLite inputs must be finite numbers.');
  }
  return D * Math.sin(C * Math.atan(B * slip));
}

// ---------- Ground raycast helpers ----------
export function createFlatGround(y = 0, friction = 1.0) {
  if (!isNum(y) || !isNum(friction) || friction < 0) {
    throw new RangeError('Flat ground requires finite y and friction >= 0.');
  }
  return (origin, dir, maxDist) => {
    if (Math.abs(dir[1]) < 1e-9) return null;
    const t = (y - origin[1]) / dir[1];
    if (t < 0 || t > maxDist) return null;
    return {
      hit: true,
      distance: t,
      point: M.add(origin, M.scale(dir, t)),
      normal: [0, 1, 0],
      friction
    };
  };
}

/**
 * Inclined plane passing through [0, y0, 0], rising as -z goes forward (default)
 * so a vehicle facing -Z climbs uphill when angle > 0.
 */
export function createSlopeGround({ angle = 0, y0 = 0, friction = 1.0, axis = 'z' } = {}) {
  if (!isNum(angle) || Math.abs(angle) >= Math.PI / 2 || !isNum(y0) || !isNum(friction) || friction < 0) {
    throw new RangeError('Slope ground requires |angle| < PI/2, finite y0, friction >= 0.');
  }
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  // axis 'z': rises along -z (forward). axis 'x': rises along +x (right).
  const normal = axis === 'x' ? [-s, c, 0] : [0, c, s];
  const p0 = [0, y0, 0];
  return (origin, dir, maxDist) => {
    const denom = M.dot(dir, normal);
    if (Math.abs(denom) < 1e-9) return null;
    const t = M.dot(M.sub(p0, origin), normal) / denom;
    if (t < 0 || t > maxDist) return null;
    return {
      hit: true,
      distance: t,
      point: M.add(origin, M.scale(dir, t)),
      normal: [...normal],
      friction
    };
  };
}

/**
 * Raycast against an uneven heightfield `heightAt(x, z) -> y` using coarse
 * marching + bisection refinement for deterministic contacts.
 */
export function createHeightfieldGround({ heightAt, friction = 1.0, eps = 0.05, samples = 24 } = {}) {
  if (typeof heightAt !== 'function') throw new TypeError('heightAt must be a function.');
  if (!isNum(friction) || friction < 0 || !isNum(eps) || eps <= 0) {
    throw new RangeError('Heightfield ground requires friction >= 0 and eps > 0.');
  }
  const steps = Math.max(4, Math.min(128, Math.floor(samples)));
  const normalAt = (x, z) => {
    const hx = (heightAt(x + eps, z) - heightAt(x - eps, z)) / (2 * eps);
    const hz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
    return M.norm([-hx, 1, -hz], [0, 1, 0]);
  };
  return (origin, dir, maxDist) => {
    let prevT = 0;
    let prevP = origin;
    let prevH = prevP[1] - heightAt(prevP[0], prevP[2]);
    if (prevH <= 0) {
      return {
        hit: true,
        distance: 0,
        point: [origin[0], heightAt(origin[0], origin[2]), origin[2]],
        normal: normalAt(origin[0], origin[2]),
        friction
      };
    }
    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * maxDist;
      const p = M.add(origin, M.scale(dir, t));
      const h = p[1] - heightAt(p[0], p[2]);
      if (h <= 0) {
        let lo = prevT;
        let hi = t;
        for (let b = 0; b < 10; b++) {
          const mid = 0.5 * (lo + hi);
          const pm = M.add(origin, M.scale(dir, mid));
          if (pm[1] - heightAt(pm[0], pm[2]) <= 0) hi = mid;
          else lo = mid;
        }
        const hitP = M.add(origin, M.scale(dir, hi));
        return {
          hit: true,
          distance: hi,
          point: hitP,
          normal: normalAt(hitP[0], hitP[2]),
          friction
        };
      }
      prevT = t;
      prevH = h;
    }
    return null;
  };
}

// ---------- Wheel & vehicle specs ----------
export function createDefaultWheels(count = 4, opts = {}) {
  const n = Math.floor(count);
  if (!Number.isInteger(n) || n < 2 || n % 2 !== 0 && n !== 3) {
    if (n < 2) throw new RangeError('Vehicle requires at least 2 wheels.');
  }
  const halfTrack = opts.halfTrack ?? (n === 2 ? 0 : 0.85);
  const halfBase = opts.halfBase ?? 1.3;
  const hardY = opts.hardPointY ?? -0.15;
  const radius = opts.radius ?? 0.35;
  const restLength = opts.restLength ?? 0.4;
  const maxTravel = opts.maxTravel ?? 0.25;
  const mass = opts.chassisMass ?? 1200;
  // Critically-ish damped default per wheel so static sag is small (~0.08-0.12 m).
  const stiffness = opts.stiffness ?? ((mass * 9.81) / n) / 0.1;
  const damping = opts.damping ?? 2 * 0.7 * Math.sqrt(stiffness * (mass / n));

  const mk = (id, x, z, steerable, driven, handbrake) => ({
    id,
    hardPoint: [x, hardY, z],
    direction: [0, -1, 0],
    radius,
    restLength,
    maxTravel,
    stiffness,
    damping,
    steerable,
    driven,
    handbrake,
    grip: opts.grip ?? 1.0,
    steerAngle: 0,
    compression: 0,
    contact: null,
    spinAngle: 0,
    spinSpeed: 0,
    slipRatio: 0,
    slipAngle: 0
  });

  if (n === 2) {
    return [
      mk('front', 0, -halfBase, true, false, false),
      mk('rear', 0, halfBase, false, true, true)
    ];
  }
  const axles = Math.ceil(n / 2);
  const wheels = [];
  for (let a = 0; a < axles; a++) {
    const t = axles === 1 ? 0 : a / (axles - 1);
    const z = -halfBase + t * 2 * halfBase;
    const isFront = a === 0;
    const isRear = a === axles - 1;
    const driven = opts.drive === 'fwd' ? isFront : opts.drive === 'rwd' ? isRear : true;
    const leftId = `w${a}_L`;
    const rightId = `w${a}_R`;
    wheels.push(mk(leftId, -halfTrack, z, isFront, driven, isRear));
    if (wheels.length < n) wheels.push(mk(rightId, halfTrack, z, isFront, driven, isRear));
  }
  return wheels;
}

function boxInertia(mass, hx, hy, hz) {
  const k = mass / 3;
  return [k * (hy * hy + hz * hz), k * (hx * hx + hz * hz), k * (hx * hx + hy * hy)];
}

export function validateVehicleSpec(spec) {
  const issues = [];
  const push = (code, msg, field) => issues.push(makePhysicsIssue(code, 'error', msg, { field, id: spec?.id }));
  if (!isObj(spec)) return failResult([makePhysicsIssue('VEH_NOT_OBJECT', 'error', 'Vehicle spec must be an object.')]);
  if (typeof spec.id !== 'string' || !spec.id.trim() || spec.id.length > 128) push('VEH_ID_INVALID', 'Vehicle id must be a non-empty string <= 128 chars.', 'id');
  const mass = spec.mass ?? 1200;
  if (!isNum(mass) || mass <= 0) push('VEH_MASS_INVALID', 'Vehicle mass must be finite > 0.', 'mass');
  if (spec.halfExtents !== undefined && (!isVec(spec.halfExtents) || spec.halfExtents.some((x) => x <= 0))) {
    push('VEH_EXTENTS_INVALID', 'halfExtents must be 3 positive finite numbers.', 'halfExtents');
  }
  for (const k of ['position', 'linearVelocity', 'angularVelocity', 'centerOfMassOffset']) {
    if (spec[k] !== undefined && !isVec(spec[k])) push('VEH_VEC_INVALID', `${k} must be 3 finite numbers.`, k);
  }
  if (spec.rotation !== undefined && (!isVec(spec.rotation, 4) || Math.hypot(...spec.rotation) < 1e-9)) {
    push('VEH_QUAT_INVALID', 'rotation must be a finite non-zero quaternion.', 'rotation');
  }
  if (spec.maxSteerAngle !== undefined && (!isNum(spec.maxSteerAngle) || spec.maxSteerAngle <= 0 || spec.maxSteerAngle > Math.PI / 2)) {
    push('VEH_STEER_INVALID', 'maxSteerAngle must be in (0, PI/2].', 'maxSteerAngle');
  }
  if (spec.steeringMode !== undefined && !['ackermann', 'direct'].includes(spec.steeringMode)) {
    push('VEH_STEER_MODE', 'steeringMode must be "ackermann" or "direct".', 'steeringMode');
  }
  for (const k of ['maxDriveForce', 'maxBrakeForce', 'maxHandbrakeForce', 'antiRollStiffness', 'dragCoeff', 'rollingResistance']) {
    if (spec[k] !== undefined && (!isNum(spec[k]) || spec[k] < 0)) push('VEH_PARAM_INVALID', `${k} must be finite >= 0.`, k);
  }
  if (spec.wheels !== undefined) {
    if (!Array.isArray(spec.wheels) || spec.wheels.length < 2) {
      push('VEH_WHEELS_INVALID', 'wheels must be an array of at least 2 wheels.', 'wheels');
    } else {
      const seen = new Set();
      spec.wheels.forEach((w, i) => {
        if (!isObj(w)) { push('VEH_WHEEL_INVALID', `wheels[${i}] must be an object.`, `wheels[${i}]`); return; }
        if (typeof w.id !== 'string' || !w.id) push('VEH_WHEEL_ID', `wheels[${i}].id must be a non-empty string.`, `wheels[${i}].id`);
        else if (seen.has(w.id)) push('VEH_WHEEL_DUP', `Duplicate wheel id "${w.id}".`, `wheels[${i}].id`);
        else seen.add(w.id);
        if (!isVec(w.hardPoint)) push('VEH_WHEEL_VEC', `wheels[${i}].hardPoint must be 3 finite numbers.`, `wheels[${i}].hardPoint`);
        if (w.direction !== undefined && (!isVec(w.direction) || M.len(w.direction) < 1e-9)) push('VEH_WHEEL_DIR', `wheels[${i}].direction must be non-zero finite vec3.`, `wheels[${i}].direction`);
        for (const k of ['radius', 'restLength', 'stiffness']) {
          if (!isNum(w[k]) || w[k] <= 0) push('VEH_WHEEL_PARAM', `wheels[${i}].${k} must be finite > 0.`, `wheels[${i}].${k}`);
        }
        for (const k of ['maxTravel', 'damping', 'grip']) {
          if (w[k] !== undefined && (!isNum(w[k]) || w[k] < 0)) push('VEH_WHEEL_PARAM', `wheels[${i}].${k} must be finite >= 0.`, `wheels[${i}].${k}`);
        }
      });
    }
  }
  return issues.some((i) => i.severity === 'error') ? failResult(issues, null) : okResult(null, issues);
}

export function createVehicle(spec = {}) {
  const mass = spec.mass ?? 1200;
  const halfExtents = spec.halfExtents ? [...spec.halfExtents] : [0.9, 0.45, 2.0];
  const wheels = spec.wheels
    ? spec.wheels.map((w) => ({
      id: w.id,
      hardPoint: [...w.hardPoint],
      direction: M.norm(w.direction ?? [0, -1, 0], [0, -1, 0]),
      radius: w.radius,
      restLength: w.restLength,
      maxTravel: w.maxTravel ?? w.restLength * 0.65,
      stiffness: w.stiffness,
      damping: w.damping ?? 0,
      steerable: Boolean(w.steerable),
      driven: w.driven !== false,
      handbrake: Boolean(w.handbrake),
      grip: w.grip ?? 1.0,
      steerAngle: 0,
      compression: 0,
      contact: null,
      spinAngle: 0,
      spinSpeed: 0,
      slipRatio: 0,
      slipAngle: 0
    }))
    : createDefaultWheels(spec.wheelCount ?? 4, { chassisMass: mass, drive: spec.drive ?? 'awd' });

  const full = {
    id: spec.id ?? 'vehicle0',
    mass,
    halfExtents,
    wheels,
    steeringMode: spec.steeringMode ?? 'ackermann',
    maxSteerAngle: spec.maxSteerAngle ?? 0.55,
    maxDriveForce: spec.maxDriveForce ?? 8000,
    maxBrakeForce: spec.maxBrakeForce ?? 12000,
    maxHandbrakeForce: spec.maxHandbrakeForce ?? 9000,
    antiRollStiffness: spec.antiRollStiffness ?? 4000,
    dragCoeff: spec.dragCoeff ?? 0.45,
    rollingResistance: spec.rollingResistance ?? 0.015,
    position: spec.position ?? [0, 0.9, 0],
    rotation: spec.rotation ?? [0, 0, 0, 1],
    linearVelocity: spec.linearVelocity ?? [0, 0, 0],
    angularVelocity: spec.angularVelocity ?? [0, 0, 0],
    centerOfMassOffset: spec.centerOfMassOffset ?? [0, -0.15, 0]
  };
  const v = validateVehicleSpec(full);
  if (!v.ok) throw new RangeError(v.issues.find((i) => i.severity === 'error').message);

  // Derive wheelbase / trackWidth from wheel layout for Ackermann steering.
  const zs = wheels.map((w) => w.hardPoint[2]);
  const xs = wheels.map((w) => w.hardPoint[0]);
  const wheelbase = Math.max(0.5, Math.max(...zs) - Math.min(...zs));
  const trackWidth = Math.max(0, Math.max(...xs) - Math.min(...xs));
  const inertia = spec.inertia ? [...spec.inertia] : boxInertia(mass, ...halfExtents);
  if (!isVec(inertia) || inertia.some((x) => x <= 0)) throw new RangeError('Vehicle inertia must be 3 positive finite numbers.');

  return {
    id: full.id,
    chassis: {
      mass: full.mass,
      inertia,
      halfExtents: full.halfExtents,
      position: [...full.position],
      rotation: M.qnorm(full.rotation),
      linearVelocity: [...full.linearVelocity],
      angularVelocity: [...full.angularVelocity],
      centerOfMassOffset: [...full.centerOfMassOffset]
    },
    steeringMode: full.steeringMode,
    maxSteerAngle: full.maxSteerAngle,
    maxDriveForce: full.maxDriveForce,
    maxBrakeForce: full.maxBrakeForce,
    maxHandbrakeForce: full.maxHandbrakeForce,
    antiRollStiffness: full.antiRollStiffness,
    dragCoeff: full.dragCoeff,
    rollingResistance: full.rollingResistance,
    wheelbase,
    trackWidth,
    tire: { ...TIRE_DEFAULTS, ...(spec.tire ?? {}) },
    wheels,
    gravity: spec.gravity ? [...spec.gravity] : [0, -9.81, 0],
    time: 0,
    stepCount: 0,
    rolledOver: false
  };
}

export const snapshotVehicle = (v) => structuredClone(v);
export const restoreVehicle = (s) => structuredClone(s);

export function vehicleDigest(v) {
  let h = 0x811c9dc5;
  const feed = (x) => {
    const s = Number(x).toFixed(8);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  };
  v.chassis.position.forEach(feed);
  v.chassis.rotation.forEach(feed);
  v.chassis.linearVelocity.forEach(feed);
  v.chassis.angularVelocity.forEach(feed);
  for (const w of v.wheels) feed(w.compression);
  return (h >>> 0).toString(16).padStart(8, '0');
}

// ---------- Steering (Ackermann / direct) ----------
/**
 * Compute wheel steering angles (radians, + = steer left around +Y).
 * `steerInput` in [-1, 1]; positive steers left (CCW from above).
 */
export function computeSteeringAngles(vehicle, steerInput) {
  if (!isNum(steerInput)) throw new RangeError('steerInput must be finite.');
  const s = M.clamp(steerInput, -1, 1);
  const delta = s * vehicle.maxSteerAngle;
  const L = vehicle.wheelbase;
  const T = vehicle.trackWidth;
  return vehicle.wheels.map((w) => {
    if (!w.steerable) return 0;
    if (vehicle.steeringMode === 'direct' || Math.abs(delta) < 1e-6 || T < 1e-3) return delta;
    const R = L / Math.tan(Math.abs(delta));
    const inner = Math.atan(L / Math.max(0.25, R - T * 0.5));
    const outer = Math.atan(L / (R + T * 0.5));
    const isLeft = w.hardPoint[0] < 0;
    const sign = delta > 0 ? 1 : -1;
    // Left turn (delta > 0): left wheel is inner (larger angle).
    const mag = delta > 0 ? (isLeft ? inner : outer) : (isLeft ? outer : inner);
    return sign * Math.min(mag, vehicle.maxSteerAngle * 1.25);
  });
}

function invInertiaWorld(chassis, v) {
  const l = M.qrot(M.qconj(chassis.rotation), v);
  return M.qrot(chassis.rotation, [l[0] / chassis.inertia[0], l[1] / chassis.inertia[1], l[2] / chassis.inertia[2]]);
}

/**
 * Step the vehicle forward by `dt`.
 * `input`: { throttle: [-1,1], brake: [0,1], steer: [-1,1], handbrake: boolean|0..1 }
 * `raycast`: (origin, dir, maxDist) => { hit, distance, point, normal, friction } | null
 */
export function stepVehicle(vehicle, dt = 1 / 60, input = {}, raycast = createFlatGround(0)) {
  if (!isNum(dt) || dt <= 0 || dt > 0.1) throw new RangeError('dt must be finite in (0, 0.1].');
  const throttle = M.clamp(isNum(input.throttle) ? input.throttle : 0, -1, 1);
  const brake = M.clamp(isNum(input.brake) ? input.brake : 0, 0, 1);
  const steer = M.clamp(isNum(input.steer) ? input.steer : 0, -1, 1);
  const handbrake = typeof input.handbrake === 'boolean' ? (input.handbrake ? 1 : 0) : M.clamp(isNum(input.handbrake) ? input.handbrake : 0, 0, 1);

  const ch = vehicle.chassis;
  const comWorld = M.add(ch.position, M.qrot(ch.rotation, ch.centerOfMassOffset));
  let totalForce = M.scale(vehicle.gravity, ch.mass);
  let totalTorque = [0, 0, 0];

  const angles = computeSteeringAngles(vehicle, steer);
  const drivenCount = Math.max(1, vehicle.wheels.filter((w) => w.driven).length);
  const tire = vehicle.tire;
  const worldForward = M.qrot(ch.rotation, VEHICLE_LOCAL_FORWARD);
  const worldUp = M.qrot(ch.rotation, VEHICLE_LOCAL_UP);

  let groundedCount = 0;
  const compByWheel = new Map();

  for (let i = 0; i < vehicle.wheels.length; i++) {
    const w = vehicle.wheels[i];
    w.steerAngle = angles[i];
    const hpWorld = M.add(ch.position, M.qrot(ch.rotation, w.hardPoint));
    const dirWorld = M.norm(M.qrot(ch.rotation, w.direction));
    const maxRay = w.restLength + w.maxTravel + w.radius;
    const hit = raycast(hpWorld, dirWorld, maxRay);

    if (!hit || !hit.hit || !isNum(hit.distance) || !isVec(hit.normal)) {
      w.compression = 0;
      w.contact = null;
      w.slipRatio = 0;
      w.slipAngle = 0;
      w.spinAngle += w.spinSpeed * dt;
      continue;
    }

    const suspLen = hit.distance - w.radius;
    if (suspLen > w.restLength + w.maxTravel * 0.25) {
      w.compression = 0;
      w.contact = null;
      w.slipRatio = 0;
      w.slipAngle = 0;
      continue;
    }

    groundedCount += 1;
    const normal = M.norm(hit.normal, [0, 1, 0]);
    const surfFriction = isNum(hit.friction) ? hit.friction : 1.0;
    const compression = M.clamp(w.restLength - suspLen, 0, w.restLength);
    const r = M.sub(hit.point, comWorld);
    const velAtContact = M.add(ch.linearVelocity, M.cross(ch.angularVelocity, r));

    // Suspension force (spring + damper) projected along surface normal.
    const suspVel = M.dot(velAtContact, dirWorld); // + when extending away
    const fSpring = w.stiffness * compression;
    const fDamper = w.damping * suspVel;
    const fSuspMag = Math.max(0, fSpring + fDamper);
    const fSusp = M.scale(normal, fSuspMag);
    totalForce = M.add(totalForce, fSusp);
    totalTorque = M.add(totalTorque, M.cross(r, fSusp));

    // Wheel tangent frame projected onto contact plane.
    const steerQ = M.qaxis(worldUp, w.steerAngle);
    let wFwd = M.qrot(steerQ, worldForward);
    wFwd = M.sub(wFwd, M.scale(normal, M.dot(wFwd, normal)));
    wFwd = M.norm(wFwd, worldForward);
    const wRight = M.norm(M.cross(wFwd, normal), [1, 0, 0]);

    const vLong = M.dot(velAtContact, wFwd);
    const vLat = M.dot(velAtContact, wRight);
    const mu = Math.max(0, surfFriction * w.grip);
    const fMax = fSuspMag * mu;

    // Lateral force from slip angle via Pacejka-lite curve.
    const denom = Math.max(0.5, Math.abs(vLong));
    const slipAngle = M.clamp(Math.atan2(vLat, denom), -tire.maxSlipAngle, tire.maxSlipAngle);
    const latFactor = pacejkaLite(slipAngle, tire.stiffnessLat, tire.shapeLat, tire.peakLat);
    let fLat = -latFactor * fSuspMag * mu;
    // Extra low-speed lateral damping so a parked car doesn't slide sideways on a slope.
    if (Math.abs(vLat) < 1.5) {
      const staticLat = -vLat * (ch.mass / vehicle.wheels.length) / Math.max(dt, 1 / 120) * 0.6;
      fLat = M.clamp(staticLat, -fMax, fMax);
    }

    // Longitudinal force: drive + braking + rolling resistance, clamped by traction.
    let fDrive = w.driven ? (throttle * vehicle.maxDriveForce) / drivenCount : 0;
    const brakeMag = brake * vehicle.maxBrakeForce / vehicle.wheels.length
      + (w.handbrake ? handbrake * vehicle.maxHandbrakeForce / Math.max(1, vehicle.wheels.filter((x) => x.handbrake).length) : 0);
    const rollMag = vehicle.rollingResistance * fSuspMag;
    const speedStopForce = -vLong * (ch.mass / vehicle.wheels.length) / Math.max(dt, 1 / 120) * 0.85;
    let fBrake = 0;
    if (brakeMag > 0 || rollMag > 0) {
      const totalRes = brakeMag + rollMag;
      fBrake = Math.abs(vLong) > 0.05
        ? -Math.sign(vLong) * Math.min(totalRes, Math.abs(speedStopForce))
        : M.clamp(speedStopForce - fDrive, -totalRes, totalRes);
    }
    const rawLong = fDrive + fBrake;
    const slipRatio = M.clamp(
      fMax > 1e-6 ? (rawLong / fMax) * 0.25 : 0,
      -tire.maxSlipRatio,
      tire.maxSlipRatio
    );
    const fLong = fDrive === 0 && brakeMag > 0
      ? M.clamp(rawLong, -fMax, fMax)
      : M.clamp(rawLong, -fMax, fMax) * Math.min(1, Math.abs(pacejkaLite(Math.max(Math.abs(slipRatio), 0.15), tire.stiffnessLong, tire.shapeLong, tire.peakLong)) / Math.max(0.1, tire.peakLong) + 0.5);

    // Combined friction ellipse clamp so drive+turn share grip realistically.
    const combLen = Math.hypot(fLong, fLat);
    let finalLong = fLong;
    let finalLat = fLat;
    if (combLen > fMax && combLen > 1e-9) {
      const s = fMax / combLen;
      finalLong *= s;
      finalLat *= s;
    }

    const fTire = M.add(M.scale(wFwd, finalLong), M.scale(wRight, finalLat));
    totalForce = M.add(totalForce, fTire);
    // Apply horizontal tire torque at a slightly lowered lever arm to avoid
    // excessive pitch/roll spikes while keeping realistic weight transfer.
    totalTorque = M.add(totalTorque, M.cross(r, fTire));

    w.compression = compression;
    w.contact = { point: [...hit.point], normal, distance: hit.distance, friction: surfFriction };
    w.slipRatio = slipRatio;
    w.slipAngle = slipAngle;
    w.spinSpeed = vLong / Math.max(0.05, w.radius);
    w.spinAngle += w.spinSpeed * dt;
    compByWheel.set(w.id, { w, compression, r });
  }

  // Anti-roll bars between paired left/right wheels on the same axle (same z).
  if (vehicle.antiRollStiffness > 0 && vehicle.wheels.length >= 4) {
    const byAxle = new Map();
    for (const w of vehicle.wheels) {
      const key = w.hardPoint[2].toFixed(2);
      const list = byAxle.get(key) ?? [];
      list.push(w);
      byAxle.set(key, list);
    }
    for (const pair of byAxle.values()) {
      if (pair.length !== 2) continue;
      const [a, b] = pair;
      const diff = (a.compression - b.compression) * vehicle.antiRollStiffness;
      const fA = M.scale(worldUp, -diff);
      const fB = M.scale(worldUp, diff);
      const rA = M.sub(M.add(ch.position, M.qrot(ch.rotation, a.hardPoint)), comWorld);
      const rB = M.sub(M.add(ch.position, M.qrot(ch.rotation, b.hardPoint)), comWorld);
      totalTorque = M.add(totalTorque, M.add(M.cross(rA, fA), M.cross(rB, fB)));
    }
  }

  // Aerodynamic drag proportional to v^2.
  const speed = M.len(ch.linearVelocity);
  if (speed > 1e-4) {
    const drag = M.scale(ch.linearVelocity, -vehicle.dragCoeff * speed);
    totalForce = M.add(totalForce, drag);
  }

  // Semi-implicit Euler integration + light angular damping for stability.
  ch.linearVelocity = M.add(ch.linearVelocity, M.scale(totalForce, dt / ch.mass));
  ch.angularVelocity = M.add(ch.angularVelocity, M.scale(invInertiaWorld(ch, totalTorque), dt));
  ch.angularVelocity = M.scale(ch.angularVelocity, Math.max(0, 1 - 0.15 * dt));
  ch.position = M.add(ch.position, M.scale(ch.linearVelocity, dt));
  ch.rotation = M.integrateQ(ch.rotation, ch.angularVelocity, dt);

  const upDot = M.dot(M.qrot(ch.rotation, VEHICLE_LOCAL_UP), [0, 1, 0]);
  vehicle.rolledOver = upDot < 0.25;
  vehicle.time += dt;
  vehicle.stepCount += 1;

  const forwardSpeed = M.dot(ch.linearVelocity, M.qrot(ch.rotation, VEHICLE_LOCAL_FORWARD));
  return {
    step: vehicle.stepCount,
    time: vehicle.time,
    speed: M.len(ch.linearVelocity),
    forwardSpeed,
    groundedWheels: groundedCount,
    upDot,
    rolledOver: vehicle.rolledOver,
    position: [...ch.position]
  };
}

export function simulateVehicle(vehicle, steps, dt = 1 / 60, inputFn = {}, raycast = createFlatGround(0)) {
  let last = null;
  for (let i = 0; i < steps; i++) {
    const inp = typeof inputFn === 'function' ? inputFn(i, vehicle.time, vehicle) : inputFn;
    last = stepVehicle(vehicle, dt, inp, raycast);
  }
  return last;
}

// ---------- Pure scene editor ops ----------
function commitVehicleScene(scene, mutate) {
  let s;
  try { s = structuredClone(assertPhysicsScene(scene)); } catch (e) {
    return failResult([makePhysicsIssue('VEH_SCENE_INVALID', 'error', e.message)]);
  }
  const res = mutate(s);
  if (!res.ok) return res;
  try { return okResult(assertPhysicsScene(s), res.issues); } catch (e) {
    return failResult([makePhysicsIssue('VEH_SCENE_INVALID', 'error', e.message)]);
  }
}

export function addVehicle(scene, spec) {
  return commitVehicleScene(scene, (s) => {
    const v = validateVehicleSpec(spec);
    if (!v.ok) return v;
    if (s.vehicles.some((x) => x.id === spec.id)) {
      return failResult([makePhysicsIssue('VEH_DUP_ID', 'error', `Vehicle "${spec.id}" already exists.`, { id: spec.id })]);
    }
    s.vehicles.push(structuredClone(spec));
    return okResult(null, v.issues);
  });
}

export function updateVehicle(scene, id, patch) {
  return commitVehicleScene(scene, (s) => {
    const idx = s.vehicles.findIndex((x) => x.id === id);
    if (idx < 0) return failResult([makePhysicsIssue('VEH_NOT_FOUND', 'error', `Vehicle "${id}" not found.`, { id })]);
    if (!isObj(patch)) return failResult([makePhysicsIssue('VEH_NOT_OBJECT', 'error', 'patch must be an object.')]);
    const next = { ...s.vehicles[idx], ...patch, id };
    const v = validateVehicleSpec(next);
    if (!v.ok) return v;
    s.vehicles[idx] = structuredClone(next);
    return okResult(null, v.issues);
  });
}

export function removeVehicle(scene, id) {
  return commitVehicleScene(scene, (s) => {
    const idx = s.vehicles.findIndex((x) => x.id === id);
    if (idx < 0) return failResult([makePhysicsIssue('VEH_NOT_FOUND', 'error', `Vehicle "${id}" not found.`, { id })]);
    s.vehicles.splice(idx, 1);
    return okResult(null);
  });
}
