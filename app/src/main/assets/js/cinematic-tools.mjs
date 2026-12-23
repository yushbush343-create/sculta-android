// MCP commands for camera sequences and Roblox animation checks. Schemas live in mcp-tools.mjs;
// approval, rollback and argument types are enforced by mcp-access.mjs before this runs.
import {normalize,sample,bake,withoutAudioData,keepAudioData} from './cinematic.mjs';
import {robloxAnimationReport} from './roblox-animation.mjs';

export const CINEMATIC_TOOL_NAMES=['sculta_cinematic_inspect','sculta_cinematic_set','sculta_cinematic_bake','sculta_roblox_animation_preflight'];
const MAX_FRAMES=12000; // keeps a bake under the 4 MiB MCP response limit

export async function runCinematicTool(view,name,args,granted,save,clips){
  if(!view?.modelRoot) throw Error('Build or import a scene first.');
  const sequence=view.cinematic??null;
  if(name==='sculta_cinematic_inspect')
    return {sequence:withoutAudioData(sequence),...(args.time==null||!sequence?{}:{sample:sample(sequence,args.time)})};
  if(name==='sculta_cinematic_set'){
    const value=JSON.parse(args.sequence);
    const next=value===null?null:keepAudioData(normalize(value),sequence);
    granted?.();
    view.cinematic=next;
    view.hasEdits=true;
    save?.();
    return {success:true,cameras:next?.cameras.length??0,shots:next?.shots.length??0};
  }
  if(name==='sculta_cinematic_bake'){
    if(!sequence) throw Error('No camera sequence. Use sculta_cinematic_set first.');
    const fps=args.fps??sequence.fps;
    if(sequence.duration*fps>MAX_FRAMES) throw Error('Sequence too long for one MCP bake. Lower the frame rate or shorten it.');
    return bake(sequence,{fps});
  }
  if(name==='sculta_roblox_animation_preflight'){
    const list=clips??(await import('./morph.mjs')).clips(view);
    return robloxAnimationReport(view.modelRoot,list,{clip:args.clip??'',kind:args.kind??'model'});
  }
  throw Error('Unsupported cinematic command.');
}
