import test from 'node:test';
import assert from 'node:assert/strict';
import * as brushPreview from '../app/src/main/assets/js/sculpt-brush-preview.mjs';

const settings={brush:'draw',radius:.55,strength:.65,falloff:'smooth',alpha:'round',curve:'linear',spacing:.2,rotation:1};
test('a brush preview samples the real kernel on a separate test grid and responds to pressure',()=>{
 const low=brushPreview.previewSculptBrush(settings,[],.2);
 const high=brushPreview.previewSculptBrush(settings,[],.8);
 const zero=brushPreview.previewSculptBrush(settings,[],0);
 assert.equal(high.height.length,high.size**2);
 assert.ok(low.changed>0&&high.changed>=low.changed);
 assert.ok(high.peak>low.peak*2);
 assert.equal(zero.changed,0);
 assert.equal(zero.peak,0);
 assert.ok(high.height.every(v=>v>=0));
});
test('alpha stamps and lateral kernels produce distinct brush trials',()=>{
 const pixel=new Uint8Array(1024);pixel[16*32+15]=255;
 const round=brushPreview.previewSculptBrush(settings,[],.7);
 const custom=brushPreview.previewSculptBrush({...settings,alpha:'stamp'},pixel,.7);
 const drag=brushPreview.previewSculptBrush({...settings,brush:'grab'},[],.7);
 assert.ok(custom.changed<round.changed);
 assert.ok(drag.lateral.some(v=>v>0));
 assert.equal(pixel[16*32+15],255);
});

test('each catalog brush moves the relief trial at positive pressure and rests at zero',async()=>{
 const {SCULPT_BRUSH_LIBRARY}=await import('../app/src/main/assets/js/sculpt-brush-library.mjs');
 for(const {id:brush} of SCULPT_BRUSH_LIBRARY){
  const recipe={...settings,brush};
  assert.equal(brushPreview.previewSculptBrush(recipe,[],0).changed,0,brush);
  assert.ok(brushPreview.previewSculptBrush(recipe,[],.7).changed>0,brush);
 }
});
