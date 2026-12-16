import {SCULTA_TOOLS} from './mcp-tools.mjs';

// Never infer access from the caller or trust client-side schema validation.
function validate(tool,args){
  if(!args||typeof args!=='object'||Array.isArray(args)) throw Error('Expected tool arguments.');
  const {properties,required=[],minProperties=0}=tool.inputSchema;
  for(const key of required) if(!Object.hasOwn(args,key)) throw Error('Missing '+key);
  for(const [key,value] of Object.entries(args)){
    const spec=Object.hasOwn(properties,key)&&properties[key];
    if(!spec||(spec.type==='integer'?!Number.isInteger(value):typeof value!==spec.type)||
      (spec.enum&&!spec.enum.includes(value))||
      (typeof value==='number'&&(!Number.isFinite(value)||value<spec.minimum||value>spec.maximum))||
      (typeof value==='string'&&(value.length<spec.minLength||value.length>(spec.maxLength??128)||
        (spec.pattern&&!new RegExp(spec.pattern).test(value))))) throw Error('Invalid argument '+key);
  }
  if(Object.keys(args).filter(k=>k!=='previewOnly').length<minProperties) throw Error('Missing edit parameters.');
  if(args.operation==='scale'&&[args.x,args.y,args.z].some(x=>x<=0)) throw Error('Use positive scale factors.');
}

export function createAccess(api){
  let busy=false,backup=null,generation=0;
  const available=()=>!!backup;
  async function call(name,input={},local=false){
    const tool=SCULTA_TOOLS.find(t=>t.name===name);
    if(!tool) throw Error('Unknown Sculta tool.');
    validate(tool,input);
    if(name==='sculta_capabilities') return {tools:SCULTA_TOOLS,access:api.mode(),rollback:available(),busy};
    if(!local&&api.mode()==='off') throw Error('MCP access disabled.');
    if(busy) throw Error('MCP busy. Wait for the pending request.');
    busy=true;
    try{
      const {previewOnly,...args}=input;
      if(tool.annotations.readOnlyHint) return await api.run(name,args);
      const target=api.target(),epoch=generation;
      const summary={name,description:tool.description,target,args};
      if(previewOnly) return {...summary,previewOnly:true};
      if(!local&&api.mode()!=='review') throw Error('MCP is read-only. Enable review on the phone.');
      const rollback=name==='sculta_rollback';
      if(rollback&&!backup) throw Error('No rollback available.');
      if(!await api.review(summary)) throw Error('Request declined or expired.');
      function verify(){
        if(epoch!==generation||(!local&&api.mode()!=='review')||target!==api.target())
          throw Error('Access or selection changed. Request cancelled.');
      }
      verify();
      if(rollback){
        await api.restore(backup);
        backup=null;
        return {restored:true};
      }
      const before=await api.snapshot();
      verify();
      const result=await api.run(name,args);
      backup=before;
      return result;
    }finally{
      busy=false;
      api.changed(available());
    }
  }
  return {call,revoke(){generation++;}};
}
