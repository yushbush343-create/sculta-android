import assert from 'node:assert/strict';
import test from 'node:test';
import {BufferAttribute,PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {startLevels,subdivide,packLevels,unpackLevels} from '../app/src/main/assets/js/multires.mjs';
test('four authored UV sets survive two smooth subdivisions and exact project replay',()=>{
  const mesh=new PlaneGeometry(2,2),src=mesh.attributes.uv;
  for(const [i,key] of ['uv1','uv2','uv3'].entries())
    mesh.setAttribute(key,new BufferAttribute(Float32Array.from(src.array,(v,j)=>v*.25+i*.125+(j%2)*.0625),2));
  const state=startLevels(mesh);
  subdivide(state,'smooth');subdivide(state,'smooth');
  for(let i=1;i<3;i++){
    const level=state.levels[i],parent=state.levels[i-1].geometry;
    for(const key of ['uv','uv1','uv2','uv3']){
      const a=parent.attributes[key], b=level.geometry.attributes[key];
      assert.deepEqual(b.array.slice(0,a.array.length),a.array);
      for(let j=0;j<level.pairs.length;j+=2){
        const l=level.pairs[j],r=level.pairs[j+1];
        assert.equal(b.getX(a.count+j/2),Math.fround((a.getX(l)+a.getX(r))/2));
        assert.equal(b.getY(a.count+j/2),Math.fround((a.getY(l)+a.getY(r))/2));
      }
    }
  }
  const saved=packLevels(state,{compactDetail:true});
  assert.equal(saved.version,7);
  assert.deepEqual(packLevels(unpackLevels(saved),{compactDetail:true}),saved);
  assert.throws(()=>unpackLevels({...saved,version:6}),/UV/i);
  const gap=mesh.clone();gap.deleteAttribute('uv2');
  assert.throws(()=>startLevels(gap),/UV/i);
});
