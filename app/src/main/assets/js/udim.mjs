// UDIM rows increase up, glTF/paint V increases down. Store exact normalized
// UVs and integer page IDs per face. Compact slots are a display/export detail.
export const gutter=2;
function validId(id){
  if(!Number.isInteger(id)||id<1001||id>1999)throw Error('Choose a tile in range 1001–1999.');
}
function layout(faces,local){
  const tiles=[...new Set(faces)].sort((a,b)=>a-b);
  if(tiles.length>4)throw Error('Use up to four occupied tiles per material.');
  return {tiles,faces,local};
}
export function tileLayout(raw,size){
  if(![256,512].includes(size))throw Error('Choose 256 or 512 px per UDIM tile.');
  if(!raw.length||raw.length%6||raw.length>180000||!raw.every(Number.isFinite))
    throw Error('Invalid tiled UV coordinates.');
  const faces=[],local=[];
  for(let i=0;i<raw.length;i+=6){
    const col=Math.floor((raw[i]+raw[i+2]+raw[i+4])/3);
    const row=Math.floor(1-(raw[i+1]+raw[i+3]+raw[i+5])/3);
    if(col<0||col>=10||row<0)throw Error('Unsupported UDIM range. Use ten columns with glTF V down.');
    const id=1001+col+10*row;
    validId(id);
    faces.push(id);
    for(let k=0;k<6;k++){
      const p=raw[i+k]+(k%2?row:-col);
      if(p<0||p>1)throw Error('Face '+(faces.length)+' crosses a tile edge. Split its UVs first.');
      local.push(p);
    }
  }
  return layout(faces,local);
}
export function moveFaces(l,chart,id){
  validId(id);
  const faces=l.faces.slice();
  for(const f of chart){
    if(!Number.isInteger(f)||f<0||f>=faces.length)throw Error('Invalid UV selection.');
    faces[f]=id;
  }
  return layout(faces,l.local);
}
export function sourceUV(l){
  return Float32Array.from(l.local,(v,k)=>{
    const offset=l.faces[Math.floor(k/6)]-1001;
    return v+(k%2?-Math.floor(offset/10):offset%10);
  });
}
export function activeUV(l,id){
  return Float32Array.from(l.local,(v,k)=>l.faces[Math.floor(k/6)]===id?v:-4);
}
export function slot(l,id,size){
  const index=l.tiles.indexOf(id);
  if(index<0)throw Error('Missing UDIM tile.');
  return [(index%2)*(size+2*gutter)+gutter,Math.floor(index/2)*(size+2*gutter)+gutter];
}
export const extent=size=>2*(size+2*gutter);
export function atlasUV(l,size){
  const offsets=new Map(l.tiles.map(id=>[id,slot(l,id,size)]));
  return Float32Array.from(l.local,(v,k)=>
    (offsets.get(l.faces[Math.floor(k/6)])[k%2]+v*size)/extent(size));
}
export function tileUV(l,id,size,u,v){
  const [x,y]=slot(l,id,size);
  return [(u*extent(size)-x)/size,(v*extent(size)-y)/size];
}
export function validateLayout(l,packed,size){
  if(![256,512].includes(size)||!Array.isArray(l?.faces)||l.faces.length*6!==packed.length||
     !Array.isArray(l.local)||l.local.length!==packed.length||!Array.isArray(l.tiles)||
     !l.local.every(x=>Number.isFinite(x)&&x>=0&&x<=1))throw Error('Invalid UDIM layout.');
  l.faces.forEach(validId);
  const tiles=layout(l.faces,l.local).tiles;
  if(!tiles.length||tiles.length!==l.tiles.length||tiles.some((id,i)=>l.tiles[i]!==id))
    throw Error('Invalid UDIM tile list.');
  if(!atlasUV(l,size).every((x,i)=>Math.abs(x-packed[i])<1e-6))
    throw Error('Mesh UVs changed since tile assignment. Restore the original mesh.');
}

// Extend the four edge texels and corners to avoid bleed under linear filtering.
export function blitTile(ctx,canvas,l,id){
  const n=canvas.width,[x,y]=slot(l,id,n);
  ctx.clearRect(x-gutter,y-gutter,n+2*gutter,n+2*gutter);
  const parts=[[0,1,-gutter,gutter],[0,n,0,n],[n-1,1,n,gutter]];
  for(const [a,w,u,dw] of parts)for(const [b,h,v,dh] of parts)
    ctx.drawImage(canvas,a,b,w,h,x+u,y+v,dw,dh);
}
