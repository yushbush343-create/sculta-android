// Every Gap 14 MCP tool. A module entry is {name,description,properties,required,read,run(host,args,granted)}.
import {tools as generate} from './ai-generate.mjs';
import {tools as reconstruct} from './ai-reconstruct.mjs';
import {tools as character} from './ai-character.mjs';
import {tools as motion} from './ai-motion.mjs';
import {tools as texture} from './ai-texture.mjs';
import {tools as inspect} from './ai-inspect.mjs';
import {tools as automate} from './ai-automate.mjs';
import {tools as mcp} from './ai-mcp-automation.mjs';

export const AI_TOOLS=[...generate,...reconstruct,...character,...motion,...texture,...inspect,...automate,...mcp];
export const AI_TOOL_NAMES=AI_TOOLS.map(t=>'sculta_'+t.name);
export const AI_TOOL_DEFINITIONS=AI_TOOLS.map(({name,description,properties={},required=[],read})=>(
  {name:'sculta_'+name,description,read:!!read,inputSchema:{type:'object',properties,required,additionalProperties:false}}));
