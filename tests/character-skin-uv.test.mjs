import {skinAtlas} from '../app/src/main/assets/js/character-skin-uv.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {overlaps} from '../app/src/main/assets/js/uv.mjs';

test('skin chart corners cover every triangle without overlap or flipped area',()=>{
  for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
    const c=animateCharacter(rigCharacter(createCharacter({bodyType,detailHands:true})));
    const g=buildCharacterExport(c).root.getObjectByName('Body').geometry;
    const {uv,charts}=skinAtlas(g);
    assert.equal(uv.length,g.index.count*2);
    assert.ok(uv.every(v=>v>0&&v<1));
    assert.equal(overlaps(uv),0,bodyType);
    let area=0;
    for(let i=0;i<uv.length;i+=6){
      const [x,y,u,v,a,b]=uv.slice(i,i+6);
      const t=((u-x)*(b-y)-(v-y)*(a-x))*.5;
      assert.ok(t>0);
      area+=t;
    }
    assert.ok(area>.25,bodyType+' UV utilization '+area);
    if(bodyType==='average')assert.ok(charts.length<90,'an isolated projection switch should not cut a separate island');
    // Slim held 0.3353 before the Phase 3 elbow and knee loops (now 0.3313;
    // average 0.401 -> 0.375, petite 0.341 -> 0.358). The loops add 144
    // limb vertices; packing, overlap and orientation are unchanged.
    if(bodyType==="slim")assert.ok(area>.33,"retain recovered UV area after merging fragments");
  }
});

test('GLB seams duplicate weights and expression deltas only in the export copy',async()=>{
  const {splitSkinForGlb}=await import('../app/src/main/assets/js/character-skin-uv.mjs');
  const {deltas}=await import('../app/src/main/assets/js/performance-face.mjs');
  const c=animateCharacter(rigCharacter(createCharacter({skinAtlas:true})));
  const body=buildCharacterExport(c).root.getObjectByName('Body');
  const g=body.geometry;
  g.morphAttributes.position=deltas(g,c.facePoints);
  g.morphTargetsRelative=true;
  const copy=splitSkinForGlb(body);
  assert.notEqual(copy,g);
  assert.equal(g.attributes.uv,undefined);
  assert.ok(copy.attributes.uv.count>g.attributes.position.count);
  assert.equal(copy.index.count,g.index.count);
  assert.equal(copy.morphTargetsRelative,true);
  for(let i=0;i<g.index.count;i++){
    const a=g.index.getX(i),b=copy.index.getX(i);
    for(const name of Object.keys(g.attributes)){
      const attr=g.attributes[name];
      for(let k=0;k<attr.itemSize;k++)assert.equal(attr.getComponent(a,k),copy.attributes[name].getComponent(b,k));
    }
    for(const [j,attr] of g.morphAttributes.position.entries()){
      assert.equal(copy.morphAttributes.position[j].getY(b),attr.getY(a));
    }
  }
});

test('UV export leaves authored maps alone and rejects degenerate skin faces',async()=>{
  const {skinCorners}=await import('../app/src/main/assets/js/character-skin-uv.mjs');
  const c=animateCharacter(rigCharacter(createCharacter({skinAtlas:true})));
  const body=buildCharacterExport(c).root.getObjectByName('Body');
  const g=body.geometry;
  g.setAttribute('uv',g.attributes.position.clone());
  assert.equal(skinCorners(body),null);
  g.deleteAttribute('uv');
  g.index.setX(0,g.index.getX(1));
  assert.throws(()=>skinCorners(body),/collapsed/i);
});
