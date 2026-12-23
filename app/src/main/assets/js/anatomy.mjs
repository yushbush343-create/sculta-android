// Body-type presets and the proportion guide. y is up, +x is the character's left, z is forward.
const LIMITS = { min: 75, max: 125 };

// Percent multipliers relative to the average adult. Each type moves distribution, not just overall size.
// Hands and feet default to 100 on every preset so existing geometry is preserved;
// they scale hand and foot length independently of arm and leg length (Phase 4).
export const BODY_TYPES = Object.freeze({
  average: { height: 100, shoulders: 100, waist: 100, hips: 100, legs: 100, arms: 100, neck: 100, head: 100, hands: 100, feet: 100 },
  slim: { height: 102, shoulders: 92, waist: 84, hips: 90, legs: 104, arms: 102, neck: 106, head: 98, hands: 100, feet: 100 },
  athletic: { height: 102, shoulders: 112, waist: 92, hips: 96, legs: 101, arms: 103, neck: 108, head: 94, hands: 100, feet: 100 },
  heavy: { height: 98, shoulders: 108, waist: 124, hips: 118, legs: 96, arms: 97, neck: 96, head: 105, hands: 100, feet: 100 },
  petite: { height: 85, shoulders: 90, waist: 90, hips: 96, legs: 96, arms: 94, neck: 96, head: 108, hands: 100, feet: 100 },
  child: { height: 78, shoulders: 80, waist: 98, hips: 84, legs: 82, arms: 82, neck: 82, head: 131, hands: 100, feet: 100 }
});

function percent(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < LIMITS.min || n > LIMITS.max * 1.2) throw new RangeError(`${label} must be ${LIMITS.min}–${LIMITS.max * 1.2}%.`);
  return n;
}

export function proportionControls(type = 'average', overrides = {}) {
  const base = BODY_TYPES[type];
  if (!base) throw new RangeError(`Unknown body type: ${type}.`);
  const out = { type };
  for (const key of Object.keys(base)) out[key] = percent(overrides[key] ?? base[key], key);
  return out;
}

export function headCount(landmarks) {
  return landmarks.height / (landmarks.crown[1] - landmarks.chin[1]);
}

// Rows of the front guide from the measurements of humanMarks() in human.mjs.
export function anatomyGuide(marks) {
  const rows = ['crown', 'eye', 'chin', 'shoulder', 'chest', 'waist', 'crotch', 'knee', 'ankle', 'ground'].map(id => {
    const point = marks[id] ?? marks[id + '.L'];
    return { id, y: point?.[1] ?? 0, width: marks[id + '.L'] ? 2 * point[0] : 0 };
  });
  return { height: marks.height, heads: headCount(marks), rows };
}
