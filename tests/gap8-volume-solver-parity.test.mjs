import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createVolumeSolver } from '../app/src/main/assets/js/vfx-volume-solver.mjs';

// State hashes recorded from b93d59b's baseline pressure solver.
// Hashes cover 7 Float32 fields including boundary voxels, obstacle fixtures,
// both dimensionalities, three boundary modes and both Poisson solvers.
// No timing thresholds in the regression.
const fixtures = [
  [[16, 20, 1], 'closed', 'jacobi', 'db9e994692622193f26130fc5d760e67c160000f52039e273b6959c8d575ac15'],
  [[16, 20, 1], 'closed', 'gauss-seidel', '26b5fcbe95c23a787c5053458af9d3cc069eb12b613480c396dc50a3fa9492a4'],
  [[16, 20, 1], 'open-top', 'jacobi', '5ec05826264b8f42534a4cedbd1d9af4700c2d208b0bdf913979899329a2b46f'],
  [[16, 20, 1], 'open-top', 'gauss-seidel', '9d31498f1d5112101dbd1e4d08fb129e1348be8a8a6f076ef07ab6f802daf48f'],
  [[16, 20, 1], 'open', 'jacobi', '186b61757ec93c83ef94dfd6ed011b5092db56fdc2832154e689b08365ce7c10'],
  [[16, 20, 1], 'open', 'gauss-seidel', '5359758a4b0078bd0f2889aae9d2c90281af7dc1da57747bd8f6835daf251fdf'],
  [[12, 14, 12], 'closed', 'jacobi', '346373421d9af04a2cb4405cfccea34fc1f6ee0fc409bda6abdfd2bd83544119'],
  [[12, 14, 12], 'closed', 'gauss-seidel', '1fa1e8c5c4b9755e61c52090c214d16c544d85dd8c24468f2f93fc0aac71a12e'],
  [[12, 14, 12], 'open-top', 'jacobi', '420c452f538722d0ffc71532b9285d24f8e6876470ac4b1e768e1af98527c02f'],
  [[12, 14, 12], 'open-top', 'gauss-seidel', '295b6a06036c6f51a9219c4ca8c5dabe2795583d5ed19cafd18c3242e11a2ff3'],
  [[12, 14, 12], 'open', 'jacobi', '55142174e3932d5ae2811bf0f0a75da81043267eb8b7fd625c4708dbb87c0cdf'],
  [[12, 14, 12], 'open', 'gauss-seidel', '64222ccf1c5124f6bd032978f2da67d9ce551f6ce91b28fe1fc11640072ec5ce'],
  [[16, 20, 1], 'closed', 'jacobi', 'd9aed83f8ac91c33d433a4335535d6b7472c31494f3e9793c8ef5c3bb98fafec', true],
  [[16, 20, 1], 'closed', 'gauss-seidel', 'e4775b2ef3bd9f9c10381f5b2cf12321df11c2393c09548738296126e4b94835', true],
  [[16, 20, 1], 'open-top', 'jacobi', '8f6d80752b5de4ea5fe4c10c3903e85742223f83632da896399639272b46cc18', true],
  [[16, 20, 1], 'open-top', 'gauss-seidel', 'f343fa2f7d669a990c22fdd2af44d4676a925017811de5a7372026b01a6a7a1f', true],
  [[16, 20, 1], 'open', 'jacobi', '00a6b00782165c8c5362a50132263e11cc151cf0368561e4a2bdc801b38cbf86', true],
  [[16, 20, 1], 'open', 'gauss-seidel', '7e84fbae495038c651737ea60e4f4587885ce8a7800b905a148f15489ddfaccb', true],
  [[12, 14, 12], 'closed', 'jacobi', '0d602173bbf8d6436729cb9f3d78ebcd9ceea338b95dcd9535aeed943d4a4f99', true],
  [[12, 14, 12], 'closed', 'gauss-seidel', '8ad34ec6b95a6dc32e0ded42793acd11486b68516e0386a177fcc8726f6db334', true],
  [[12, 14, 12], 'open-top', 'jacobi', 'ee41f9f1e032e0a4f6dc5ed9f51e7a2ff9a1bb5a5065a4878f95eb6fdd0f17ed', true],
  [[12, 14, 12], 'open-top', 'gauss-seidel', 'fc94e14297c3075dec11b0f7c875768b46a1f4e12cbaa62bc531f2f18c20601e', true],
  [[12, 14, 12], 'open', 'jacobi', 'f7fd2f60132e8bce2ba316e4345290c397a4ccf513efce0ce3f73459c1346cf3', true],
  [[12, 14, 12], 'open', 'gauss-seidel', '3ab40f87451e8c116367203c4ae2f60ee06d8e61a21e650c1b72708ef735c912', true],
];
test('G8.25: obstacle-free pressure fast path retains baseline solver bytes', () => {
  for (const [dims,boundaryMode,pressureSolver,want,unobstructed] of fixtures) {
    const s=createVolumeSolver({dims,boundaryMode,pressureSolver,iterations:8,seed:42,enableFire:true,wind:[.2,0,-.1],ambientTemp:.1,diffusion:.00005,viscosity:.00005});
    if (!unobstructed) s.addBoxObstacle([.35,.42,.25],[.65,.55,.75]);
    s.addFireEmitter({position:[.5,.2,.5],radius:.14,fuelRate:4,velocity:[.1,1,.2],noise:.2});
    for(let i=0;i<20;i++)s.step(1/30);
    const h=createHash('sha256'), state=s.getStateView();
    for (const k of ['density','fuel','temperature','u','v','w','pressure']) h.update(Buffer.from(state[k].buffer));
    assert.equal(h.digest('hex'),want,`${dims.join('x')} ${boundaryMode} ${pressureSolver}`);
  }
});
