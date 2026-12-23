import test from 'node:test';
import assert from 'node:assert/strict';
import * as presets from '../app/src/main/assets/js/custom-sculpt-brush.mjs';

const settings={brush:'rake',radius:.45,strength:.6,falloff:'linear',alpha:'round',curve:'soft',spacing:.15,rotation:-1};

test('named custom brushes preserve stroke controls without capturing global symmetry',()=>{
 const brush=presets.createCustomBrush('  Fine rake  ',{...settings,symmetry:['x'],mode:'paint'});
 assert.equal(brush.name,'Fine rake');
 assert.deepEqual(brush.settings,settings);
 assert.deepEqual(brush.stamp,[]);
 assert.deepEqual(presets.decodeCustomBrushes(presets.encodeCustomBrushes([brush])),[brush]);
});

test('named stamp brushes copy alpha pixels and reject blank or malformed stamps',()=>{
 const pixels=new Uint8Array(1024);pixels[17]=230;
 const recipe=presets.createCustomBrush('Stamp crease',{...settings,brush:'crease',alpha:'stamp'},pixels);
 pixels.fill(0);
 assert.equal(recipe.stamp[17],230);
 assert.deepEqual(presets.decodeCustomBrushes(presets.encodeCustomBrushes([recipe])),[recipe]);
 assert.throws(()=>presets.createCustomBrush('Blank',{...settings,alpha:'stamp'},pixels),/draw.*stamp/i);
 assert.throws(()=>presets.createCustomBrush('Broken',{...settings,alpha:'stamp'},[500]),/stamp/i);
});

test('custom library bounds names and controls and rejects ambiguous duplicate names',()=>{
 const first=presets.createCustomBrush('Rake',settings),duplicate=presets.createCustomBrush('rake',settings);
 assert.throws(()=>presets.encodeCustomBrushes([first,duplicate]),/duplicate/i);
 assert.throws(()=>presets.createCustomBrush('x'.repeat(60),settings),/name/i);
 assert.throws(()=>presets.createCustomBrush('Broken',{...settings,radius:Infinity}),/radius/i);
 assert.throws(()=>presets.createCustomBrush('Unknown',{...settings,brush:'arbitrary-code'}),/brush/i);
 assert.throws(()=>presets.decodeCustomBrushes('{"version":3,"brushes":[]}'),/custom brush library/i);
 assert.deepEqual(presets.decodeCustomBrushes(null),[]);
});

test('portable named brush files preserve one stamp without overwriting a saved brush or exposing other entries',()=>{
 const stamp=new Uint8Array(1024);stamp[8]=255;
 const a=presets.createCustomBrush('Portable mark',{...settings,alpha:'stamp'},stamp);
 const other=presets.createCustomBrush('Local only',settings),library=[other];
 const encoded=presets.encodePortableBrush(a);
 assert.ok(!encoded.includes(other.name));
 assert.deepEqual(presets.decodePortableBrush(encoded),a);
 assert.deepEqual(presets.addPortableBrush(library,encoded),[other,a]);
 assert.deepEqual(library,[other]);
 assert.throws(()=>presets.addPortableBrush([a],encoded),/already saved/i);
 assert.throws(()=>presets.decodePortableBrush(' '.repeat(9000)),/brush file/i);
 assert.throws(()=>presets.decodePortableBrush(presets.encodeCustomBrushes([a])),/brush file/i);
});
