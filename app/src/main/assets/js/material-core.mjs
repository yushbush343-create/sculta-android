export const MATERIAL_PRESETS = Object.freeze({
  plastic: Object.freeze({ color: '#d45d48', metalness: 0, roughness: 0.32, opacity: 1, transparent: false, emissive: '#000000', emissiveIntensity: 0 }),
  metal: Object.freeze({ color: '#aebbc4', metalness: 0.9, roughness: 0.24, opacity: 1, transparent: false, emissive: '#000000', emissiveIntensity: 0 }),
  glass: Object.freeze({ color: '#b9e7ed', metalness: 0, roughness: 0.08, opacity: 0.28, transparent: true, emissive: '#000000', emissiveIntensity: 0 }),
  rubber: Object.freeze({ color: '#252a2c', metalness: 0, roughness: 0.88, opacity: 1, transparent: false, emissive: '#000000', emissiveIntensity: 0 }),
  ceramic: Object.freeze({ color: '#e5e0d4', metalness: 0, roughness: 0.22, opacity: 1, transparent: false, emissive: '#000000', emissiveIntensity: 0 })
});

const DEFAULTS = Object.freeze({
  color: '#b7c6c2',
  metalness: 0,
  roughness: 0.65,
  opacity: 1,
  transparent: false,
  emissive: '#000000',
  emissiveIntensity: 0
});

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const RANGES = Object.freeze({
  metalness: [0, 1],
  roughness: [0, 1],
  opacity: [0, 1],
  emissiveIntensity: [0, 8]
});

export function createMaterialSettings() {
  return { ...DEFAULTS };
}

export function updateMaterialSettings(current, changes) {
  if (!current || typeof current !== 'object' || !changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new TypeError('Material settings and changes must be objects.');
  }
  const next = { ...current };
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(DEFAULTS, key)) throw new TypeError(`Unsupported material property: ${key}.`);
    if (key === 'color' || key === 'emissive') {
      if (typeof value !== 'string' || !COLOR_PATTERN.test(value)) throw new RangeError(`Invalid ${key} color.`);
      next[key] = value.toLowerCase();
    } else if (key === 'transparent') {
      if (typeof value !== 'boolean') throw new TypeError('transparent must be a boolean.');
      next[key] = value;
    } else {
      const range = RANGES[key];
      if (!range || !Number.isFinite(value) || value < range[0] || value > range[1]) {
        throw new RangeError(`${key} must be between ${range?.[0] ?? 0} and ${range?.[1] ?? 1}.`);
      }
      next[key] = value;
    }
  }
  if (Object.hasOwn(changes, 'opacity') && !Object.hasOwn(changes, 'transparent')) next.transparent = next.opacity < 1;
  if (next.opacity < 1) next.transparent = true;
  return next;
}
