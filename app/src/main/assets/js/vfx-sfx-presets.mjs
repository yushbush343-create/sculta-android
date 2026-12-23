// Original authored cues. These are timeline-time seconds, not audio-wall-clock
// time; playback, looping, scrubbing and muting are handled by the audio runtime.
// Keep incidental sounds sparse: the particle count is never the sound count.
const score = {
  candle: [['flame', 0, .12, 1.05], ['crackle', 1.35, .055, 1.4]],
  campfire: [['flame', 0, .3, .85], ['crackle', 1.4, .22, 1], ['flame', 2.3, .24, 1.04], ['crackle', 3.7, .19, 1.14]],
  'dense-smoke': [['smoke', 0, .21, .78], ['rumble', 2.5, .1, .82], ['smoke', 5.2, .15, .88]],
  'magic-aura': [['magic', 0, .29, 1], ['wind', .8, .12, 1.15], ['magic', 2, .22, 1.22]],
  // Four on-windows, synchronized rather than played continuously.
  'electric-arcs': [['arc', 0, .30, 2], ['arc', .27, .15, 2], ['arc', .5, .28, 1.95], ['arc', .93, .17, 2]],
  'sparks-embers': [['metal', 0, .28, 1.05], ['sparks', .6, .3, 1.07], ['sparks', 1.3, .24, .94]],
  'rain': [['rain', 0, .25, 1], ['splash', .58, .13, 1.15], ['splash', 2.6, .11, .89], ['rain', 2.9, .14, 1.3]],
  'snow': [['snow', 0, .13, .94], ['wind', 2.4, .075, 1.2], ['snow', 5, .11, 1.09], ['wind', 7.3, .075, 1.2]],
  'dust-impact': [['impact', 0, .46, 1.15], ['smoke', .1, .12, 1.1], ['rumble', .55, .13, 1.22]],
  'debris-explosion': [['explosion', 0, .68, .84], ['shock', .07, .24, .9], ['rumble', .55, .34, .86], ['impact', 1.22, .25, .77], ['impact', 2.15, .17, 1.18], ['impact', 3.1, .1, 1.28]],
  'fireball': [['fireball', 0, .68, .91], ['whoosh', .02, .19, 1.18], ['rumble', .35, .22, .81], ['flame', 1.2, .16, .82]],
  // Clouds themselves are nearly silent; spaced gentle air movement only.
  'clouds': Array.from({ length: 15 }, (_, i) => ['cloud', i * 4, i % 3 === 0 ? .13 : .09, [.94, 1, 1.07][i % 3]]),
  'ground-fog': Array.from({ length: 6 }, (_, i) => ['smoke', i * 3.3, .095, [.7, .79, .85][i % 3]]),
  'energy-beam': [['magic', 0, .3, 1.45], ['arc', .08, .27, .78], ['sparks', .8, .15, 1.3]],
  'projectile-trail': [['whoosh', 0, .32, 1.22], ['magic', .2, .17, 1.35]],
  'portal': [['whoosh', 0, .27, .78], ['magic', .5, .3, .78], ['crackle', 2, .14, 1.2], ['magic', 3.4, .22, 1.08], ['wind', 4.5, .11, .88]],
  'ghost': [['wind', 0, .21, .7], ['magic', .65, .2, .57], ['smoke', 2.7, .14, .73], ['wind', 4.6, .13, .61]],
  'cold-mist': [['wind', 0, .14, 1.12], ['ice', 1, .22, 1.24], ['wind', 2.5, .11, .95], ['ice', 4.1, .17, 1.36]],
  'dissolving-creature': [['dissolve', .5, .32, 1], ['crackle', .82, .24, .89], ['dissolve', 1.72, .27, .79], ['smoke', 3.4, .15, 1.1]],
  // Four authored beats: gather, slash, flash impact, fire aftermath.
  'combat-combo': [['magic', 0, .23, 2], ['whoosh', .5, .42, 2], ['impact', .74, .57, .95], ['shock', .78, .21, 1.08], ['flame', .85, .2, 1.18], ['sparks', 1.08, .14, 1.1]]
};

// A fresh array and fresh records on each call: editor operations cannot mutate
// the score or another preset. IDs also distinguish cues when effects are merged.
export function presetSfx(id) {
  if (!Object.hasOwn(score, id)) throw new RangeError(`No built-in sound cues for ${id}.`);
  return score[id].map(([sound, time, gain, pitch], index) => ({
    id: `${id}-sfx-${index + 1}`, sound, time, gain, pitch, enabled: true
  }));
}
