import test from 'node:test';
import assert from 'node:assert/strict';
import { animateCharacter, createCharacter, rigCharacter } from '../app/src/main/assets/js/character-workflow.mjs';
import { buildCharacterExport } from '../app/src/main/assets/js/character-workflow-export.mjs';
import { fitOriginalFaceDetails } from '../app/src/main/assets/js/original-face-motion.mjs';
import { deltas } from '../app/src/main/assets/js/performance-face.mjs';

const xyz=(attr,i)=>[attr.getX(i),attr.getY(i),attr.getZ(i)];
const add=(a,b)=>a.map((v,i)=>v+b[i]);
function surfaceHeight(tris, [x,y]) {
  let z=-Infinity;
  for(const [a,b,c] of tris){
    const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1];
    const d=ux*vy-uy*vx;
    if(Math.abs(d)<1e-10) continue;
    const s=((x-a[0])*vy-(y-a[1])*vx)/d,t=(ux*(y-a[1])-uy*(x-a[0]))/d;
    if(Math.min(s,t)>-1e-6&&s+t<=1+1e-6) z=Math.max(z,a[2]+s*(b[2]-a[2])+t*(c[2]-a[2]));
  }
  return z;
}
const partTriangles=(mesh,vertices)=>Array.from({length:mesh.geometry.index.count/3},(_,i)=>
  [0,1,2].map(j=>vertices[mesh.geometry.index.getX(i*3+j)]));

test('closed eyes sit behind their morphed head surface across the spacing limits',()=>{
  for(const spacing of [-1,0,1]) {
    const character=animateCharacter(rigCharacter(createCharacter({
      face:spacing===0?{}:{eyeSize:1,eyeSpacing:spacing,noseLength:1,noseWidth:-1,cheekFullness:1}
    })));
    const {root}=buildCharacterExport(character),body=root.getObjectByName('Body');
    const faceTargets=deltas(body.geometry,character.facePoints);
    fitOriginalFaceDetails(body,character.facePoints,faceTargets);
    const neutral=body.geometry.attributes.position;
    for(const side of [0,1]) {
      const skin=partTriangles(body, Array.from({length:neutral.count},(_,i)=>add(xyz(neutral,i),xyz(faceTargets[side],i))));
      let cleared=0;
      for(const layer of ['Sclera','Iris','Pupil','Cornea']){
        const layerMesh=root.getObjectByName(layer),p=layerMesh.geometry.attributes.position;
        const targets=layerMesh.geometry.morphAttributes.position;
        const closed=Array.from({length:p.count},(_,i)=>add(xyz(p,i),xyz(targets[side],i)));
        for(const triangle of partTriangles(layerMesh,closed)) {
          const mid=triangle[0].map((v,i)=>(v+triangle[1][i]+triangle[2][i])/3);
          if((side===0&&mid[0]>0)||(side===1&&mid[0]<0)) continue;
          for(const point of [mid,...triangle]){
            const height=surfaceHeight(skin,point);
            assert.ok(point[2]<height-.00015,`${layer}, spacing ${spacing}, side ${side}: detail behind skin (eye ${point[2]}, skin ${height})`);
            cleared++;
          }
        }
        for(let i=0;i<p.count;i++) if((p.getX(i)<0)===(side===1)) assert.deepEqual(xyz(targets[side],i),[0,0,0]);
      }
      assert.ok(cleared>500);
    }
  }
});
