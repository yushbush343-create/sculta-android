import test from 'node:test';
import assert from 'node:assert/strict';
import {PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {SculptNormalCache} from '../app/src/main/assets/js/sculpt-normals.mjs';

function fixture(){
  const geometry=new PlaneGeometry(4,4,80,80);
  const position=geometry.attributes.position,compute=geometry.computeVertexNormals;
  const cache=new SculptNormalCache();let full=0;
  geometry.computeVertexNormals=function(){full++;compute.call(this);};
  function dab(ids){
    for(const v of ids)position.setZ(v,position.getZ(v)+.018);
    position.needsUpdate=true;cache.update(geometry,new Set(ids));
    const expected=geometry.clone();
    compute.call(expected);
    assert.deepEqual(geometry.attributes.normal.array,expected.attributes.normal.array);
    expected.dispose();
    return full;
  }
  return {geometry,position,dab};
}

test('local indexed normals match a full pass through adjacent and distant dabs',()=>{
  const {dab}=fixture();
  assert.equal(dab([81,82,2400]),1);
  assert.equal(dab([82,2500,2501]),1);
  assert.equal(dab([2400,2500]),1);
});

test('local normals fall back after an external position edit or topology version change',()=>{
  const {dab,geometry,position}=fixture();
  assert.equal(dab([81]),1);
  position.setZ(3777,.5);position.needsUpdate=true;
  assert.equal(dab([81]),2);
  const old=geometry.index;geometry.setIndex(old.clone());
  assert.equal(dab([81]),3);
  assert.equal(dab([82]),3);
});

test('a broad brush uses a full normal pass without first changing local normals',()=>{
  const {dab,position}=fixture();
  assert.equal(dab([81]),1);
  assert.equal(dab(Array.from({length:Math.ceil(position.count/4)},(_,i)=>i)),2);
  assert.equal(dab([82]),2);
});
