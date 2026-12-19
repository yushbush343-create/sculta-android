// Matched normalized jointless rest-geometry fit. This does not measure rig motion.
import assert from 'node:assert/strict';
import {Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {voxelQuadCage} from '../app/src/main/assets/js/voxel-quad-cage.mjs';
import {auditClosedSource} from '../app/src/main/assets/js/guided.mjs';
import {validateSurfaceDeviation} from '../app/src/main/assets/js/region-transfer.mjs';
import {quadPanels} from '../app/src/main/assets/js/retopo.mjs';

for(const [bodyType,detailHands,cells] of [['average',false,36],['average',false,64],['average',true,64],
 ['athletic',false,64],['slim',false,64],['petite',false,64]]){
 const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({
  name:'Matched fit',bodyType,detailHands,facialDetails:false,hair:{strands:2}
 }))));
 const g=root.getObjectByName('Body').geometry;
 g.computeBoundingBox();
 const center=g.boundingBox.getCenter(new Vector3()),extent=Math.max(...g.boundingBox.getSize(new Vector3()).toArray());
 const source=auditClosedSource(g.attributes.position,g.index,g.index.count,center,extent,{ignoreExactCoincidentCorners:true});
 const raw=voxelQuadCage(g,{cells}),fit=voxelQuadCage(g,{cells,surfaceFit:true});
 assert.deepEqual(fit.faces,raw.faces);
 const deviation=cage=>validateSurfaceDeviation(source,
  {positions:Float32Array.from(cage.points.flat(),(v,i)=>(v-center.getComponent(i%3))/extent),
   indices:Uint32Array.from(quadPanels(cage))},.95/cells)*extent;
 const before=deviation(raw),after=deviation(fit);
 if(fit.surfaceFitted)assert.ok(after<before);
 else assert.deepEqual(fit.points,raw.points);
 console.log(JSON.stringify({bodyType,detailHands,cells,quads:fit.faces.length,applied:fit.surfaceFitted,
  maxSampledWorldUnits:[before,after].map(v=>+v.toFixed(7))}));
}
