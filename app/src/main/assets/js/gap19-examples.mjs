import {node,graph,makeGroup} from './surface-graph.mjs';
const base=(id,name)=>({schema:1,sdk:1,id:'sculta.example.'+id,version:'1.0.0',name,permissions:{},dependencies:{},operators:[],nodes:[]});
const op=(id,name,steps,permissions)=>({...base(id,name),permissions,operators:[{id:'run',label:name,steps}]});
const material={'material.edit':'Change the selected material only'},transform={'scene.transform':'Change the selected mesh transform only'};
const fileExport={'file.export':'Open the existing local Android export chooser'};
function materialNode(id,label,kind,params){
  const m=node(kind,'field',0,0,params),g=graph([m,node('surface','output',80,0,{}, {roughnessMap:'field'})]);
  return {...base(id,label),permissions:{'nodes.material':'Make this validated node available in the local Shader library'},nodes:[{id:'node',label,graph:makeGroup(g,'field',label)}]};
}
const examples=[
  op('lift','Lift 25 cm',[{op:'move',values:[0,.25,0]}],transform),
  op('turn','Quarter turn',[{op:'rotate',values:[0,90,0]}],transform),
  op('scale','Scale 80 percent',[{op:'scale',values:[.8,.8,.8]}],transform),
  op('copper','Copper finish',[{op:'material',changes:{color:'#b87333',metalness:.9,roughness:.27,opacity:1,transparent:false}}],material),
  op('ceramic','Glazed ceramic',[{op:'material',changes:{color:'#e2eee8',metalness:0,roughness:.16,opacity:1,transparent:false}}],material),
  op('display','Display plinth pose',[{op:'move',values:[0,.1,0]},{op:'rotate',values:[0,30,0]},{op:'material',changes:{color:'#315b49',roughness:.4,metalness:.1}}],{...transform,...material}),
  materialNode('roughnoise','Roughness noise','noise',{scale:18,seed:17,octaves:4}),
  materialNode('roughchecker','Roughness weave','checker',{scale:8}),
  op('exportglb','Export GLB',[{op:'export',format:'glb'}],fileExport),
  op('import','Import local model',[{op:'import'}],{'file.import':'Open the existing Android file chooser'}),
  op('exportproject','Save editable copy',[{op:'export',format:'scultaproject'}],fileExport),
  op('saveversion','Save local project version',[{op:'project-version-save'}],{'project.version':'Save the current project to verified local version history using the user-entered note'}),
  op('documentation','Open Blender documentation',[{op:'network-open',url:'https://docs.blender.org/manual/en/latest/'}],{'network.open':'Open this exact public documentation URL outside Sculta only after explicit per-run confirmation; no in-app fetch'}),
  op('savemesh','Save selected mesh to Library',[{op:'asset-save',kind:'mesh'}],{'asset.save':'Save a new local asset with user-entered name, category and author/license; no overwrite'}),
  op('savematerial','Save selected material to Library',[{op:'asset-save',kind:'material'}],{'asset.save':'Save a new local material with user-entered attribution; no overwrite'}),
  op('cleanup','Clean indexed mesh',[{op:'mesh-cleanup'}],{'mesh.edit':'Remove duplicate and degenerate triangles while preserving matching UV seams'}),
  op('normals','Repair face winding',[{op:'mesh-normals'}],{'mesh.edit':'Repair consistent face winding on the selected mesh'}),
  op('rename','Name environment detail',[{op:'rename',name:'Environment detail'}],{'scene.metadata':'Rename selected static mesh'}),
  op('hide','Hide selected detail',[{op:'visibility',visible:false}],{'scene.metadata':'Hide selected static mesh'}),
  op('objectbounce','Object lift and settle',[{op:'animation-track',keys:[
    {time:0,offset:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1],ease:[.25,.1,.25,1]},
    {time:.75,offset:[0,.4,0],rotation:[0,0,.13052619222005157,.9914448613738104],scale:[1,1,1]},
    {time:1.5,offset:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]}]}],{'animation.edit':'Add a new editable transform track to the selected unanimated object'}),
  {...base('meshplinth','Machined display plinth'),permissions:{'nodes.geometry':'Preview and insert a bounded editable geometry node group'},
    operators:[{id:'create',label:'Create display plinth',steps:[{op:'mesh-group-insert',node:'plinth'}]}],
    nodes:[{id:'plinth',label:'Display plinth',graph:{type:'mesh-group',title:'Machined display plinth',
      members:[
       {id:'base',op:'box',size:[2,.18,1.6]},
       {id:'collar',op:'cylinder',radius:.55,height:.25,segments:32},
       {id:'raise',op:'translate',input:'collar',offset:[0,.215,0]},
       {id:'cap',op:'sphere',radius:.37,segments:24,rings:12},
       {id:'compress',op:'scale',input:'cap',factor:[1,.5,1]},
       {id:'top',op:'translate',input:'compress',offset:[0,.525,0]},
       {id:'join',op:'join',inputs:['base','raise','top']}],
      output:'join',material:{color:'#83909a',roughness:.32,metalness:.65}}}]},
  {...base('vfxtrail','Long particle trails'),permissions:{'nodes.vfx':'Adjust only reviewed numeric particle and grade settings'},
    operators:[{id:'apply',label:'Apply VFX node',steps:[{op:'vfx-group-apply',node:'trail'}]}],
    nodes:[{id:'trail',label:'Long particle trails',graph:{type:'vfx-group',title:'Long particle trails',
      members:[{id:'life',op:'input',field:'life'},{id:'factor',op:'constant',value:1.5},{id:'scaled',op:'multiply',a:'life',b:'factor'},
       {id:'bounded',op:'clamp',input:'scaled',min:.05,max:30},{id:'trail',op:'constant',value:10}],
      outputs:{life:'bounded',trail:'trail'}}}]},
  {...base('sfxduck','Imported WAV gain trim'),permissions:{'nodes.sfx':'Adjust only reviewed gain metadata of an already imported WAV; cannot access or generate audio'},
    operators:[{id:'apply',label:'Apply selected WAV gain trim',steps:[{op:'sfx-group-apply',node:'gain'}]}],
    nodes:[{id:'gain',label:'Imported WAV gain trim',graph:{type:'sfx-group',title:'Imported WAV gain trim',
      members:[{id:'gain',op:'input',field:'gain'},{id:'factor',op:'constant',value:.5},{id:'trim',op:'multiply',a:'gain',b:'factor'}],
      outputs:{gain:'trim'}}}]},
  {...base('terrain','Layered dunes'),permissions:{'nodes.geometry':'Insert a typed terrain height group into Landscape preview'},nodes:[{id:'dunes',label:'Layered dunes',graph:{type:'terrain-group',title:'Layered dunes',input:'height',members:[{id:'ripple',op:'noise',value:8},{id:'soft',op:'scale',input:'ripple',value:.35},{id:'join',op:'add',input:'height',other:'soft'}],output:'join'}}]}
];
export function addonExamples(){return structuredClone(examples);}
