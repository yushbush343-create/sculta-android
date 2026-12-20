import {skinAtlas} from '../app/src/main/assets/js/character-skin-uv.mjs';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
 const g=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType,detailHands:true,hair:{strands:1}})))).root.getObjectByName('Body').geometry;
 const {uv,charts}=skinAtlas(g);let small=0,area=0,total=0;
 for(const chart of charts){for(const f of chart){
  const [x,y,u,v,a,b]=uv.subarray(f*6,f*6+6),t=((u-x)*(b-y)-(v-y)*(a-x))*.5;
  total+=t;
  if(chart.length<=4)area+=t;
 }if(chart.length<=4)small++;}
 console.log(JSON.stringify({bodyType,charts:charts.length,small,coverage:total,smallAreaPct:100*area/total}));
}
