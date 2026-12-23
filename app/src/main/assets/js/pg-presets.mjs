// Original editable benchmark recipes. Coordinates in world units, Y-up.
const node=(id,type,params={},x=0,y=0)=>({id,type,x,y,params});
const link=(a,p,b,q)=>({from:[a,p],to:[b,q]});
const graph=(nodes,edges=[],output=[nodes.at(-1).id,'geometry'],seed=17)=>({version:1,seed,nodes,edges,output});
const simple=(name,category,type,params,seed=17)=>({name,category,graph:graph([node('source',type,params)],[],['source','geometry'],seed)});
const chain=(name,category,nodes,edges,seed=17)=>({name,category,graph:graph(nodes,edges,undefined,seed)});
const randomShape=(name,type,params,port,min,max)=>chain(name,'Geometry',[node('rng','random',{min,max},0,0),node('source',type,params,260,0)],[link('rng','value','source',port)]);
const terrain=(name,params,steps,seed=17)=>{
 const nodes=[node('field','terrainHeightfield',params)];const edges=[];
 for(const [type,p] of steps){const n=node('step'+nodes.length,type,p,nodes.length*260,0);edges.push(link(nodes.at(-1).id,'heightfield',n.id,'heightfield'));nodes.push(n);}
 const m=node('mesh','terrainMesh',{chunkSize:32,water:true},nodes.length*260,0);edges.push(link(nodes.at(-1).id,'heightfield',m.id,'heightfield'));nodes.push(m);
 return chain(name,'Terrain',nodes,edges,seed);
};
const scatter=(name,params,p,seed)=>{
 const nodes=[node('land','terrainHeightfield',params),node('scatter','scatter',p,260,0),node('plants','foliageScatter',{lod:1,season:p.season??'summer',maxTriangles:95000},520,0),node('ground','terrainMesh',{chunkSize:32},260,250),node('join','join',{},780,100)];
 return chain(name,'Ecosystem',nodes,[link('land','heightfield','scatter','heightfield'),link('scatter','points','plants','points'),link('land','heightfield','ground','heightfield'),link('plants','geometry','join','geometry'),link('ground','geometry','join','other')],seed);
};
export const presets=[
 randomShape('Machined cylinder','cylinder',{radius:.8,height:2,segments:48},'height',1.6,2.4),
 simple('Turned vessel','Geometry','revolve',{profile:[[0,0],[.4,0],[.5,.2],[.8,.9],[.55,1.6],[.3,1.8],[.25,1.85]],segments:48}),
 randomShape('Sculpted sphere','sphere',{radius:1,segments:48,rings:24},'radius',.8,1.2),
 simple('Lofted canopy','Geometry','loft',{sections:[[[0,0,0],[2,0,0],[2,0,2],[0,0,2]],[[.5,2,.5],[1.5,2,.5],[1.5,2,1.5],[.5,2,1.5]]],caps:true}),
 simple('Curved conduit','Geometry','sweep',{path:[[0,0,0],[0,1,0],[1,2,0],[2,2,1]],radius:.13,segments:18,caps:true}),
 chain('Colonnade','Geometry',[node('base','cylinder',{radius:.25,height:3}),node('array','repeat',{count:8,offset:[1.5,0,0]},260)],[link('base','geometry','array','geometry')]),
 chain('Ripple surface','Geometry',[node('grid','grid',{width:8,depth:8,segmentsX:48,segmentsZ:48}),node('noise','displace',{amplitude:.4,frequency:.9},260)],[link('grid','geometry','noise','geometry')]),
 chain('Painted block','Geometry',[node('box','box',{width:3,height:1,depth:2}),node('paint','setMaterial',{material:'Blue enamel',color:[.11,.28,.5]},260)],[link('box','geometry','paint','geometry')]),
 simple('Brick townhouse','Architecture','building',{width:10,depth:8,floors:2,windows:3,roof:'gable',style:'brick',detail:2}),
 simple('Stone lodge','Architecture','building',{width:12,depth:9,floors:2,windows:3,roof:'gable',style:'stone'},21),
 simple('Urban apartment','Architecture','building',{width:12,depth:11,floors:4,windows:4,roof:'flat',style:'plaster'},23),
 simple('Warehouse','Architecture','building',{footprint:'custom',points:[[-9,-6],[9,-6],[9,2],[3,2],[3,6],[-9,6]],floors:1,windows:4,roof:'flat',style:'brick',detail:2},32),
 simple('Furnished horror house interior','Architecture','horrorHouse',{width:16,depth:13,rooms:6,detail:2,cutaway:true,layout:'staggered'},39),
 simple('Small apartment plan','Architecture','floorPlan',{width:16,depth:12,rooms:5,furnished:true,style:'house',layout:'constraint',minRoomSize:3,minRoomArea:10,requiredAdjacency:[[0,1],[1,2],[2,3]]},42),
 simple('Modular dungeon','Architecture','floorPlan',{width:22,depth:16,rooms:8,furnished:true,style:'dungeon'},84),
 simple('Stairway module','Architecture','stairs',{width:1.4,height:3.2,run:4.4,steps:16}),
 simple('Winding country road','Roads and cities','road',{points:[[-15,0,-8],[-5,0,-2],[5,0,3],[16,0,12]],width:4,sidewalk:.5,lanes:2}),
 simple('Ring and spoke district','Roads and cities','city',{network:'radial',blocks:2,blockSize:24,spokes:8,roadWidth:4,density:1,lod:1},33),
 simple('Urban district','Roads and cities','city',{blocks:2,blockSize:25,density:.95,roadWidth:6,style:'urban',lod:0},51),
 simple('Ruined village','Roads and cities','city',{blocks:2,blockSize:22,density:.63,roadWidth:4,style:'ruined',lod:0},72),
 simple('Suburban neighborhood','Roads and cities','city',{blocks:3,blockSize:24,density:.82,roadWidth:5,style:'village',lod:1},93),
 simple('City chunk','Roads and cities','city',{blocks:6,blockSize:24,density:.8,roadWidth:5,style:'mixed',chunkX:2,chunkZ:3,lod:0},78),
 terrain('Mountain valley',{amplitude:13,ridge:.85,valley:.85,detailRoughness:.7},[['terrainThermal',{steps:24}],['terrainClimate',{}]],31),
 terrain('Island coast',{amplitude:5,island:1,seaLevel:0,radius:15},[['terrainDrainage',{seaLevel:0}],['terrainClimate',{}]],36),
 terrain('Desert dunes',{amplitude:3,dunes:1,duneAngle:18,frequency:.08},[['terrainClimate',{baseTemperature:1,moisture:.08}]],42),
 terrain('Swamp basin',{amplitude:1.3,frequency:.04},[['terrainDrainage',{seaLevel:.2}],['terrainClimate',{moisture:.95}]],48),
 chain('Eroded highlands','Terrain',[node('region','terrainRegion',{chunksX:2,chunksZ:2,chunkSize:32,spacing:.5,amplitude:8,ridge:.6,hydraulicSteps:35,thermalSteps:20,drainage:false,climate:true}),node('stream','terrainStreamMesh',{chunkSize:32,yieldEvery:1,water:false},260)],[link('region','heightfield','stream','heightfield')],59),
 terrain('River catchment',{amplitude:6,ridge:.4,heightOffset:3},[['terrainDrainage',{ocean:false,riverThreshold:20,riverDepth:.16}],['terrainClimate',{}]],61),
 terrain('Alpine meadow',{amplitude:4,ridge:.45},[['terrainClimate',{baseTemperature:.5,moisture:.7}]],65),
 terrain('Volcanic ridge',{amplitude:11,ridge:.9},[['terrainThermal',{steps:15}],['terrainClimate',{moisture:.15}]],92),
 simple('Broad oak','Foliage','tree',{species:'oak',height:6,radius:.35,branches:10,depth:3,season:'summer',lod:0},17),
 simple('Alpine pine','Foliage','tree',{species:'pine',height:7,radius:.28,branches:9,depth:3,season:'summer',lod:0},24),
 simple('Weeping willow','Foliage','tree',{species:'willow',height:5,radius:.32,branches:10,depth:3,season:'summer',lod:0},31),
 simple('Dead winter tree','Foliage','tree',{species:'dead',height:5,radius:.25,branches:8,depth:3,season:'winter',lod:0},44),
 simple('Fern clump','Foliage','plant',{species:'fern',height:.7,spread:.9,leaves:9,season:'summer',lod:0},12),
 simple('Wildflower cluster','Foliage','plant',{species:'flower',height:.65,spread:.6,leaves:8,season:'summer',lod:0},19),
 scatter('Mixed forest',{width:49,height:49,spacing:.5,amplitude:2},{spacing:3,density:.8,maxSlope:24,species:'oak',weights:{oak:3,pine:2},maxPoints:35},71),
 scatter('Swamp woodland',{width:41,height:41,spacing:.5,amplitude:1},{spacing:3,density:.75,maxSlope:20,species:'willow',maxPoints:25},72),
 scatter('Autumn clearing',{width:41,height:41,spacing:.5,amplitude:1.8},{spacing:3,density:.75,species:'oak',season:'autumn',exclusions:[{kind:'circle',x:0,z:0,radius:4}],maxPoints:20},73),
 chain('Grassland flowers','Ecosystem',[node('land','terrainHeightfield',{width:41,height:41,spacing:.5,amplitude:.5}),node('climate','terrainClimate',{moisture:.7},260),node('growth','terrainEcosystem',{spacing:2.8,density:.5,years:15,maxPlants:35},520),node('plants','ecosystemFoliage',{lod:1,season:'summer',maxTriangles:85000},780),node('ground','terrainMesh',{chunkSize:32},780,250),node('combine','join',{},1040,100)],[link('land','heightfield','climate','heightfield'),link('climate','heightfield','growth','heightfield'),link('growth','heightfield','plants','heightfield'),link('growth','heightfield','ground','heightfield'),link('plants','geometry','combine','geometry'),link('ground','geometry','combine','other')],74),
 {name:'Instanced woodland preview',category:'Ecosystem',graph:graph([node('land','terrainHeightfield',{width:41,height:41,spacing:.5,amplitude:0}),node('scatter','scatter',{spacing:3,density:.8,species:'oak',maxPoints:20},260),node('instances','foliageInstances',{lod:1,season:'summer',variants:5},520)],[link('land','heightfield','scatter','heightfield'),link('scatter','points','instances','points')],['instances','instances'],75)}

];
