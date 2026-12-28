import {terrainDefaults,heightfield,hydraulicErosion,thermalErosion,drainage,climate,ecosystem,meshTerrain,createTerrainRegion,streamTerrainTiles} from './pg-terrain.mjs';
const transform=(label,defaults,fn)=>({label,inputs:{heightfield:'heightfield'},outputs:{heightfield:'heightfield'},defaults,
 run:({params={},inputs,seed,signal})=>({heightfield:fn(inputs.heightfield,params,seed,signal)})});
// Nested evaluator budgets include upstream outputs already retained in the
// same evaluation. Refuse oversized work before allocating large buffers.
function remainingBudget(budget,ledger){
 return budget?{...budget,maxBytes:Math.max(0,(budget.maxBytes??Infinity)-(ledger?.bytes??0))}:undefined;
}
function checkRegionBudget(p,budget){
 if(!budget)return;
 const n=(p.chunksX*p.refinement*p.chunkSize+1)*(p.chunksZ*p.refinement*p.chunkSize+1);
 if(!Number.isFinite(n))throw Error('Invalid terrain region dimensions');
 // Conservative lower bound on final snapshot arrays, including terrain,
 // slope/mask/ridge, solver state fields and optional climate/drainage.
 const perSample=16+(p.hydraulicSteps?8:0)+(p.drainage?32:0)+(p.climate?32:0);
 if(n>(budget.maxVertices??Infinity)||n*perSample>(budget.maxBytes??Infinity))
  throw Error('Terrain region exceeds remaining graph budget; reduce resolution or choose a higher quality tier');
}
const meshDefaults={chunkSize:32,water:true,simulationWater:false,singleTile:false,tileX:0,tileZ:0};
export const terrainNodes={
 terrainRegion:{label:'Shared terrain region',inputs:{},outputs:{heightfield:'heightfield'},
 defaults:{refinement:1,chunksX:2,chunksZ:2,chunkSize:32,spacing:.5,amplitude:5,frequency:.08,ridge:.3,island:0,valley:0,hydraulicSteps:24,thermalSteps:24,drainage:true,climate:true},
 run:({params={},seed,signal,budget,_ledger})=>{
  const p={...terrainNodes.terrainRegion.defaults,...params};checkRegionBudget(p,remainingBudget(budget,_ledger));
  const region=createTerrainRegion({...p,terrain:p,hydraulic:p.hydraulicSteps?{steps:p.hydraulicSteps}:false,thermal:p.thermalSteps?{steps:p.thermalSteps}:false,drainage:p.drainage,climate:p.climate},seed,signal);
  return {heightfield:region.heightfield};
 }},
 terrainStreamMesh:{label:'Stream terrain mesh tiles',inputs:{heightfield:'heightfield'},outputs:{geometry:'geometry'},defaults:{...meshDefaults,yieldEvery:1},
 run({params={},inputs,signal,budget,asyncMode,_ledger}){
  budget=remainingBudget(budget,_ledger);
  if(asyncMode===false)return {geometry:meshTerrain(inputs.heightfield,{...params,budget},signal)};
  return streamMesh(inputs.heightfield,params,signal,budget);
 }},
 terrainHeightfield:{label:'Terrain heightfield',inputs:{},outputs:{heightfield:'heightfield'},defaults:{...terrainDefaults,radius:15,centerX:0,centerZ:0},
 run:({params={},seed,signal})=>({heightfield:heightfield(params,seed,signal)})},
 terrainHydraulic:transform('Hydraulic erosion',{steps:24,rain:.035,evaporation:.08,capacity:3,erosion:.2,deposition:.3,flowRate:.6,closed:true},(f,p,s,signal)=>hydraulicErosion(f,p,signal)),
 terrainThermal:transform('Thermal erosion',{steps:24,talus:.45,rate:.6},(f,p,s,signal)=>thermalErosion(f,p,signal)),
 terrainDrainage:transform('Drainage and water',{seaLevel:0,riverThreshold:50,riverDepth:.18,ocean:true},(f,p,s,signal)=>drainage(f,p,signal)),
 terrainClimate:transform('Biome climate',{seaLevel:0,baseTemperature:.78,lapseRate:.055,moisture:.6,latitude:.12,wind:1,frequency:.045},climate),
 terrainEcosystem:transform('Ecosystem', {spacing:1.6,density:.65,years:20,maxPlants:2000},ecosystem),
 terrainMesh:{label:'Terrain mesh chunks',inputs:{heightfield:'heightfield'},outputs:{geometry:'geometry'},defaults:{...meshDefaults},
 run:({params={},inputs,signal,budget,_ledger})=>({geometry:meshTerrain(inputs.heightfield,{...params,budget:remainingBudget(budget,_ledger)},signal)})}
};

async function streamMesh(f,params,signal,budget){
 const parts=[],placements=[];let triangles=0,vertices=0,bytes=0;
 for await(const tile of streamTerrainTiles(f,{...params,signal})){
  triangles+=tile.triangles;
  for(const p of tile.parts){vertices+=p.positions.length/3;bytes+=Object.values(p).reduce((n,v)=>n+(v?.byteLength??0),0);}
  if(vertices>(budget?.maxVertices??Infinity)||triangles>(budget?.maxTriangles??Infinity)||bytes>(budget?.maxBytes??Infinity)||parts.length+tile.parts.length>(budget?.maxParts??Infinity))
   throw Error('Terrain streaming exceeds geometry budget; reduce resolution or select a single tile');
  parts.push(...tile.parts);placements.push(...tile.placements);
 }
 const retained=params.singleTile?placements:(f.placements??[]).map(p=>({...p}));
 return {geometry:{parts,metadata:{triangles,width:f.width,height:f.height,chunkSize:params.chunkSize??32,placements:retained.length,...(retained.length?{ecosystemPlacements:retained}:{})}}};
}
