import test from 'node:test';
import assert from 'node:assert/strict';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

test('the 3D view is not drawn while it is scrolled off screen',()=>{
  let draws=0;
  const view=Object.assign(Object.create(ScultaViewport.prototype),{studio:{render(){draws++;}}});
  view.offScreen=true;view.renderInteractiveScene();
  assert.equal(draws,0);
  view.offScreen=false;view.renderInteractiveScene();
  assert.equal(draws,1);
});
