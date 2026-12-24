// Effects on which the GPU must match the CPU simulation; used by the driver test and the browser check.
const init = { lifetime: [.4, 1.2], speed: [1, 3], size: [.1, .3], rotation: [-1, 1], spin: [-2, 2] };
const play = (e, act = s => { for (let i = 0; i < 90; i++) s.step(1 / 60); }, tolerance = 2e-4, asset = {}) => ({ e: { init, spawn: { rate: 300, bursts: [{ time: .2, count: 40 }] }, ...e }, act, tolerance, asset });
const spin = s => { for (let i = 0; i < 60; i++) { s.emitters[0].setTransform([Math.sin(i / 9), i / 60, 0], [i / 20, i / 15, .3]); if (i === 30) s.setTransform([1, 0, 0], [0, .5, 0]); s.step(1 / 60); } };
const shape = type => ({ type, radius: .7, extent: [.5, .3, .9], angle: .6, direction: [1, 2, .5] });
const place = { transform: { position: [.5, 1, -2], rotation: [.4, -.7, 1.1] } };
export const cases = {
  ...Object.fromEntries(['point', 'sphere', 'box', 'cone', 'surface', 'mesh'].map(t => [`${t} shape`, play({ shape: shape(t), ...place })])),
  'gravity, drag and wind': play({ forces: [{ type: 'gravity' }, { type: 'drag', strength: .8 }, { type: 'wind', vector: [3, 0, 1], strength: .5 }] }),
  'attract and vortex': play({ shape: shape('sphere'), forces: [{ type: 'attract', position: [1, 1, 0], strength: 6 }, { type: 'vortex', vector: [0, 2, 1], strength: -4 }] }, undefined, 2e-3),
  noise: play({ shape: shape('box'), forces: [{ type: 'noise', strength: 5, scale: 2 }] }, undefined, 2e-3),
  turbulence: play({ shape: shape('box'), forces: [{ type: 'turbulence', strength: 3, scale: 1.5 }] }, undefined, 2e-3),
  'moving world emitter': play({ spawn: { rate: 60, perMetre: 40 } }, spin),
  'moving local emitter with local forces': play({ space: 'local', shape: shape('cone'), forces: [{ type: 'attract', position: [1, 0, 0] }, { type: 'vortex' }] }, spin, 2e-3),
  'triggers between moves': play({ space: 'local', spawn: { rate: 0 } }, s => {
    for (let i = 0; i < 20; i++) { s.trigger('a', 3, [i, 0, 0]); s.emitters[0].setTransform([0, i / 9, 0], [i / 5, 0, 0]); s.trigger('a', 2); s.step(1 / 60); } s.setTransform([0, 0, 3], [1, 0, 0]); }, 1e-3),
  'saturated limit with slot reuse': play({ max: 60 }),
  'forward and backward seek': play({ duration: .7, forces: [{ type: 'noise' }] }, s => { s.seek(30); s.seek(12.5); s.step(1 / 60); }, 2e-3),
  'reset replays the same effect': play({}, s => { s.seek(2); s.reset(); for (let i = 0; i < 40; i++) s.step(1 / 60); }),
  'one-shot in a looping effect': play({ loop: false, delay: .3, duration: .5 }, s => s.seek(3.1), 2e-4, { duration: 1.5 })
};
export const effect = ({ e, asset }) => ({ id: 'fx', seed: 7, ...asset, emitters: [{ id: 'a', seed: 3, max: 2000, ...e }] });
export const pair = { id: 'fx', seed: 7, emitters: ['a', 'b', 'c'].map((id, i) => ({ id, seed: i, max: 400, init, spawn: { rate: 400 + 170 * i } })) };
