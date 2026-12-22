import test from 'node:test';
import assert from 'node:assert/strict';
import {paletteFromImage} from '../app/src/main/assets/js/surface-palette.mjs';
import {node,graph,shader} from '../app/src/main/assets/js/surface-graph.mjs';

test('reference colors are ordered by linear luminance, preserve hue and exclude transparent content',()=>{
  const pixels=new Uint8ClampedArray([255,0,0,255, 0,255,0,255, 0,0,255,255,
    255,255,255,255, 0,0,0,255, 255,0,255,0]);
  const reference={data:pixels,width:3,height:2};
  const result=paletteFromImage(reference);
  assert.deepEqual(result,['#000000','#0000ff','#ff0000','#00ff00','#ffffff']);
  assert.deepEqual(result,paletteFromImage(reference));
  assert.equal(pixels[0],255);
  assert.throws(()=>paletteFromImage({data:new Uint8ClampedArray(4),width:1,height:1}),/transparent/);
  assert.throws(()=>paletteFromImage({...reference,width:512}),/image/i);
});
test('a flat source is stable and an extracted graph needs no external pixel resources',()=>{
  const colors=paletteFromImage({data:new Uint8ClampedArray([32,48,64,255]),width:1,height:1});
  assert.deepEqual(colors,Array(5).fill('#203040'));
  const palette=node('palette','ink',210,0,{dark:colors[0],light:colors[4]},{factor:'n'});
  const g=graph([node('noise','n'),palette,node('surface','out',400,0,{}, {map:'ink'})]);
  assert.equal(shader(g,'map').image,false);
  assert.match(shader(g,'map').source,/palette/);
});
