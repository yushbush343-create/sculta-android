import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Object3D, PerspectiveCamera } from '../app/src/main/assets/vendor/three/build/three.module.js';
import { limbHandles } from '../app/src/main/assets/js/limb-handles.mjs';

test('a viewport drag is canceled if its rig or chain changes before release', () => {
  const canvas = new EventTarget();
  Object.assign(canvas, {
    setPointerCapture(){}, hasPointerCapture(){return true;}, releasePointerCapture(){},
    getBoundingClientRect(){ return {left:0,top:0,width:400,height:400}; }
  });
  const documentBefore = globalThis.document;
  globalThis.document = {createElement:()=>({style:{},setAttribute(){},remove(){}})};
  const camera = new PerspectiveCamera(45,1,.1,50);
  camera.position.z = 6;
  const root = new Object3D(), chain = [new Bone(),new Bone(),new Bone()];
  root.add(chain[0]); chain[0].add(chain[1]); chain[1].add(chain[2]);
  const original = { mesh:{}, chain, reach:1, target:[0,0,0], pole:[1,0,0] };
  let state = original, applied = 0, restored = 0, saved = 0;
  const controls = limbHandles({canvas,camera,container:{append(){}}},()=>state,
    ()=>applied++, (initial)=>{assert.equal(initial,original);restored++;},()=>saved++);
  function pointer(type,x){
    canvas.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),
      {pointerId:1,clientX:x,clientY:200,isPrimary:true,button:0}));
  }
  try {
    pointer('pointerdown',200);
    pointer('pointermove',230);
    assert.equal(applied,1);
    state={...original,chain:[chain[0],new Bone(),chain[2]]};
    // A state change and release can arrive before the next viewport frame.
    pointer('pointerup',230);
    assert.equal(saved,0);
    assert.equal(restored,1);
  } finally { controls.dispose();globalThis.document=documentBefore; }
});
