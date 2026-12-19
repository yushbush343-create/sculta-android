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
