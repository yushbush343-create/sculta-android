// Send every PNG as MCP image content, once, so a model sees the picture and
// does not read its base64 as text. Other files keep the raw payload.
export function surfaceResult(name,structuredContent){
  const {data,...metadata}=structuredContent;
  if(typeof data!=='string'||metadata.encoding!=='base64')return;
  const png=metadata.mimeType==='image/png';
  if(!png&&name!=='sculta_surface_roblox')return;
  const content=[{type:'text',text:JSON.stringify(metadata)}];
  if(png)content.push({type:'image',mimeType:'image/png',data});
  return {content,structuredContent:png?metadata:structuredContent,isError:false};
}
