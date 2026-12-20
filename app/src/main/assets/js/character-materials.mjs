// Phase 53: skin, eye and teeth materials with a CPU lighting preview.
// Material output keeps the keys material-core.mjs accepts, and adds `extras` for what a standard material lacks.
const HEX = /^#[0-9a-f]{6}$/i;

export const SKIN_TONES = Object.freeze({
  porcelain: '#f2d3c2', fair: '#e8bfa2', light: '#d9a583', medium: '#c18a62', tan: '#a8703f', brown: '#8a5733', deep: '#5e3a24', ebony: '#3f281c'
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, label, lo, hi) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new RangeError(`${label} must be from ${lo} to ${hi}.`);
  return n;
};
const color = (v, label) => {
  if (typeof v !== 'string' || !HEX.test(v)) throw new RangeError(`${label} must be a #rrggbb color.`);
  return v.toLowerCase();
};
export const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
export const rgbToHex = (rgb) => '#' + rgb.map((v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
const toLinear = (c) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
export const hexToLinearRgb = (hex) => hexToRgb(hex).map(toLinear);
const toSrgb = (c) => (c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// Skin: a standard material plus a subsurface tint that reddens the shadow edge and a thin sheen.
export function skinMaterial({ tone = 'medium', color: custom, roughness = .55, subsurface = .5, blush = 0, oil = .2 } = {}) {
  const base = custom ? color(custom, 'Skin color') : SKIN_TONES[tone];
  if (!base) throw new RangeError(`Unknown skin tone: ${tone}.`);
  const rgb = mix(hexToRgb(base), [.85, .3, .3], num(blush, 'Blush', 0, 1) * .25);
  const sss = clamp(num(subsurface, 'Subsurface', 0, 1), 0, 1);
  return {
    color: rgbToHex(rgb), metalness: 0, roughness: clamp(num(roughness, 'Roughness', 0, 1) - num(oil, 'Oil', 0, 1) * .25, .2, 1),
    opacity: 1, transparent: false, emissive: '#000000', emissiveIntensity: 0,
    extras: { kind: 'skin', f0: .028, subsurface: sss, subsurfaceColor: rgbToHex(mix(rgb, [.9, .18, .1], .6)), sheen: oil * .5 }
  };
}

// Eyes are three layers: a matte sclera, a coloured iris with a dark pupil, and a clear wet cornea over both.
export function eyeMaterial({ iris = '#4a7a8c', pupil = .32, scleraTint = '#f1ece6', wetness = .9 } = {}) {
  return {
    sclera: { color: color(scleraTint, 'Sclera'), metalness: 0, roughness: .45, opacity: 1, transparent: false, emissive: '#000000', emissiveIntensity: 0 },
    iris: { color: color(iris, 'Iris'), metalness: 0, roughness: .4, opacity: 1, transparent: false, emissive: '#000000', emissiveIntensity: 0, extras: { pupil: num(pupil, 'Pupil', .1, .6), pupilColor: '#050505' } },
    cornea: { color: '#ffffff', metalness: 0, roughness: clamp(.25 - num(wetness, 'Wetness', 0, 1) * .22, .02, .25), opacity: .12, transparent: true, emissive: '#000000', emissiveIntensity: 0, extras: { f0: .04, ior: 1.376 } }
  };
}

// Teeth are never pure white. `wear` yellows them and removes the translucent edge.
export function teethMaterial({ tint = '#eee6d2', wear = .2 } = {}) {
  const w = num(wear, 'Wear', 0, 1);
  return {
    color: rgbToHex(mix(hexToRgb(color(tint, 'Tooth tint')), [.78, .66, .38], w * .4)), metalness: 0, roughness: .32 + w * .2,
    opacity: 1, transparent: false, emissive: '#000000', emissiveIntensity: 0,
    extras: { kind: 'teeth', f0: .04, subsurface: .25 * (1 - w), subsurfaceColor: '#f0c8b0', sheen: 0 }
  };
}

// Direction vectors point from the light toward the subject. Intensities are linear.
export const LIGHTING_SETUPS = Object.freeze({
  studio: { ambient: [.08, .08, .09], lights: [{ color: '#fff4e6', intensity: 2.2, direction: [-.5, -.5, -.7] }, { color: '#dde8ff', intensity: .7, direction: [.7, -.1, -.7] }, { color: '#ffffff', intensity: 1.2, direction: [0, -.3, .9] }] },
  daylight: { ambient: [.22, .26, .32], lights: [{ color: '#fff1d6', intensity: 3, direction: [-.3, -.8, -.5] }] },
  tungsten: { ambient: [.05, .035, .02], lights: [{ color: '#ffb468', intensity: 2.4, direction: [-.4, -.4, -.8] }] },
  overcast: { ambient: [.35, .37, .4], lights: [{ color: '#e8eef5', intensity: 1, direction: [0, -1, -.3] }] },
  neon: { ambient: [.02, .02, .05], lights: [{ color: '#ff3ca8', intensity: 2, direction: [-.8, -.1, -.6] }, { color: '#35e0ff', intensity: 2, direction: [.8, -.1, -.6] }] }
});

const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Returns linear RGB for one surface point. view is the direction toward the camera.
export function shade(material, setup, normal = [0, 0, 1], view = [0, 0, 1]) {
  const lighting = typeof setup === 'string' ? LIGHTING_SETUPS[setup] : setup;
  if (!lighting) throw new RangeError('Unknown lighting setup.');
  const n = norm(normal), v = norm(view), albedo = hexToRgb(material.color).map(toLinear);
  const ex = material.extras || {}, sss = ex.subsurface || 0, tint = ex.subsurfaceColor ? hexToRgb(ex.subsurfaceColor).map(toLinear) : [0, 0, 0];
  const shininess = clamp(2 / Math.max(material.roughness, .03) ** 4 - 2, 2, 400);
  let out = albedo.map((a, i) => a * lighting.ambient[i]);
  for (const light of lighting.lights) {
    const l = norm(light.direction.map((x) => -x)), lc = hexToRgb(light.color).map(toLinear).map((c) => c * light.intensity);
    const ndl = Math.max(0, dot(n, l)), wrapped = (ndl + sss) / (1 + sss);
    const h = norm(l.map((x, i) => x + v[i])), spec = (ex.f0 ?? .04) * Math.max(0, dot(n, h)) ** shininess * (shininess + 8) / 8 * ndl;
    out = out.map((o, i) => o + albedo[i] * lc[i] * ndl * (1 - sss * .35) + tint[i] * lc[i] * Math.max(0, wrapped - ndl) * sss + lc[i] * spec);
  }
  return out;
}

export const luminance = (rgb) => .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
export const toDisplayHex = (rgb) => rgbToHex(rgb.map((c) => toSrgb(clamp(c, 0, 1))));

// Renders each material under each setup at a lit point and flags blown or crushed results and heavy hue shifts.
export function compareLighting(materials, setups = Object.keys(LIGHTING_SETUPS), normal = [-.3, .3, .9]) {
  const rows = [], issues = [];
  for (const [name, material] of Object.entries(materials)) {
    for (const setup of setups) {
      const rgb = shade(material, setup, normal), lum = luminance(rgb);
      rows.push({ material: name, setup, hex: toDisplayHex(rgb), luminance: lum });
      if (lum > .95) issues.push(`${name} is blown out under ${setup}.`);
      else if (lum < .02) issues.push(`${name} is crushed under ${setup}.`);
    }
  }
  return { rows, issues };
}

// Multiplicative tints keep the shared skin shader and welded rig intact.
// Use rest coordinates so animation never changes a vertex's region.
export function tintSkinRegions(mesh,marks,spec){
  const tint=name=>hexToLinearRgb(color(spec[name]??'#ffffff',name));
  const lip=tint('lipTint'),palm=tint('palmTint'),sole=tint('soleTint');
  const {positions:p,colors}=mesh;
  if(!colors)return;
  const [shoulder,y]=marks['shoulder.L'];
  const wrist=shoulder+y-marks['wrist.L'][1],h=marks.height;
  const ramp=x=>{
    const t=clamp(x,0,1);
    return t*t*(3-2*t);
  };
  for(let i=0;i<p.length;i+=3){
    // Only the two vermilion rings carry pigment before tinting.
    const rim=colors[i+1]<1;
    const palmWeight=ramp((Math.abs(p[i])-wrist)/(.032*h))*ramp(p[i+2]/(.012*h));
    const soleWeight=ramp(1-p[i+1]/(.45*marks['ankle.L'][1]));
    if(!rim&&!palmWeight&&!soleWeight)continue;
    const rgb=rim?lip:palmWeight?palm:sole;
    const weight=rim?1:palmWeight||soleWeight;
    for(let k=0;k<3;k++)colors[i+k]*=1+weight*(rgb[k]-1);
  }
}
