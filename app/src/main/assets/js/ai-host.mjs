// Editor boundary for Gap 14. Feature modules reach the scene only through this host.
import {AI_TOOLS} from './ai-tools.mjs';
import {provenance} from './ai-contract.mjs';
import {createAiJobClient} from './ai-jobs.mjs';
import {mount as generate} from './ai-generate.mjs';
import {mount as reconstruct} from './ai-reconstruct.mjs';
import {mount as character} from './ai-character.mjs';
import {mount as motion} from './ai-motion.mjs';
import {mount as texture} from './ai-texture.mjs';
import {mount as inspect} from './ai-inspect.mjs';
import {mount as automate} from './ai-automate.mjs';

const SECTIONS=[['Create from text',generate],['Create from photos',reconstruct],['Characters & cleanup',character],
  ['Rig & motion',motion],['Textures',texture],['Inspect & improve',inspect],['Worker & automation',automate]];
let active=null;

export function createAiHost({view,notify,checkpoint,busy=()=>false,project=()=>'default',exportFile,context,createCharacterScene}){
  const host={view,notify,checkpoint,busy,project,exportFile,context,createCharacterScene,jobs:createAiJobClient({project}),
    // One undoable insert. Throws before touching the scene when the editor is not ready.
    insertMesh(mesh,origin){
      const v=view();
      if(!v?.modelRoot||busy()||v.componentMode!=='object'||v.sculptMode||v.paint||v.weights||v.retopo||v.animationPlaying||v.renderingFilm)
        throw Error('Close active tools and pause playback before adding a mesh.');
      if(origin)mesh.userData.scultaProvenance=provenance(origin);
      const stem=mesh.name||'Generated';let i=2;mesh.name=stem;
      while(v.modelRoot.getObjectByName(mesh.name))mesh.name=stem+' '+i++;
      v.insertLibraryMesh(mesh);
      checkpoint?.();
      return mesh.uuid;
    }};
  return host;
}

export function bindAiPanel(options){
  const host=active=createAiHost(options),root=document.getElementById('gap14-root');
  if(root)for(const [title,mount] of SECTIONS){
    const section=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('div');
    summary.textContent=title;section.append(summary,body);
    mount(body,host);
    if(body.childElementCount)root.append(section);
  }
  return host;
}

export function runAiTool(name,args,granted=()=>{}){
  const tool=AI_TOOLS.find(t=>'sculta_'+t.name===name);
  if(!tool||!active)throw Error('AI tools are not ready.');
  return tool.run(active,args,granted);
}
