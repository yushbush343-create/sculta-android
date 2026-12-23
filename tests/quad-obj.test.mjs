import test from 'node:test';
import assert from 'node:assert/strict';
import {quadMeshObj} from '../app/src/main/assets/js/quad-tools.mjs';

const patch={
 positions:Float32Array.of(0,0,0,2,0,0,2,2,0,0,2,0),
 indices:Uint32Array.of(0,1,2,0,2,3),
 uv:Float32Array.of(0,0,1,0,1,1,0,1)
};
test('editable panel geometry exports as true OBJ quads with its selected UV set',()=>{
 const obj=quadMeshObj(patch);
 assert.match(obj,/^f 1\/1 2\/2 3\/3 4\/4$/m);
 assert.equal(obj.match(/^f /gm).length,1);
 assert.equal(obj.match(/^vt /gm).length,4);
 assert.match(quadMeshObj({...patch,reverse:true}),/^f 4\/4 3\/3 2\/2 1\/1$/m);
});

test('OBJ rejects broken panel tagging instead of guessing triangle pairs',()=>{
 assert.throws(()=>quadMeshObj({...patch,indices:Uint32Array.of(0,1,2,0,3,1)}),/panel/i);
 assert.throws(()=>quadMeshObj({...patch,uv:Float32Array.of(0,1)}),/UV/i);
});

test('multi-material Quad OBJ emits slot labels and each material’s corner UV set',()=>{
 const other=Float32Array.from(patch.uv,(x,i)=>i%2?x:.3+.4*x);
 const input={...patch,indices:Uint32Array.of(...patch.indices,...patch.indices),uv:undefined,
  materialIds:Uint8Array.of(0,0,1,1),uvSlots:[patch.uv,other]};
 const out=quadMeshObj(input);
 assert.match(out,/^usemtl Sculta_Material_1\nf 1\/1 2\/2 3\/3 4\/4$/m);
 assert.match(out,/^usemtl Sculta_Material_2\nf 1\/5 2\/6 3\/7 4\/8$/m);
 assert.throws(()=>quadMeshObj({...input,materialIds:Uint8Array.of(0,1,1,1)}),/material boundary/i);
 const same=quadMeshObj({...input,uvSlots:[patch.uv,patch.uv]});
 assert.equal(same.match(/^vt /gm).length,4);
});
