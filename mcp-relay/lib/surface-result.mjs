// Keep the raw payload available to programmatic clients. Send previews as
// MCP image content so a model need not interpret base64 as ordinary text.
export function surfaceResult(name,structuredContent){
  if(name!=='sculta_surface_preview'&&name!=='sculta_surface_roblox')return;
  const {data,...metadata}=structuredContent;
  if(typeof data!=='string'||metadata.encoding!=='base64')return;
  const content=[{type:'text',text:JSON.stringify(metadata)}];
  if(name==='sculta_surface_preview'&&metadata.mimeType==='image/png'){
    content.push({type:'image',mimeType:'image/png',data});
  }
  return {content,structuredContent,isError:false};
}
