// Original Radiance RGBE encoder (linear radiance; no display transform) and
// self-describing precision-preserving raw AOV envelope.
const encoder=new TextEncoder();
const fail=(v,msg)=>{if(!v)throw Error(msg);};
function rgbe(r,g,b){r=Math.max(0,r);g=Math.max(0,g);b=Math.max(0,b);const v=Math.max(r,g,b);if(!Number.isFinite(v))throw Error('Nonfinite HDR pixel.');if(v<1e-32)return [0,0,0,0];const e=Math.floor(Math.log2(v))+1;if(e>127)throw Error('HDR exponent exceeds RGBE range.');const s=256/2**e;return [Math.min(255,Math.floor(r*s)),Math.min(255,Math.floor(g*s)),Math.min(255,Math.floor(b*s)),e+128];}
export function encodeRadianceHDR(image,width,height){
 fail(image instanceof Float32Array&&image.length===width*height*4&&Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&width*height<=4194304,'Invalid HDR image.');
 const head=encoder.encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y '+height+' +X '+width+'\n'),body=[];
 for(let y=0;y<height;y++){const scan=new Uint8Array(width*4);for(let x=0;x<width;x++){const i=(y*width+x)*4,p=rgbe(image[i],image[i+1],image[i+2]);scan.set(p,x*4);}
 if(width<8||width>32767){body.push(scan);continue;}
 // Valid RLE scanline using bounded literal runs.
 const row=[2,2,width>>8,width&255];for(let c=0;c<4;c++)for(let x=0;x<width;){const n=Math.min(128,width-x);row.push(n);for(let i=0;i<n;i++)row.push(scan[(x+i)*4+c]);x+=n;}body.push(new Uint8Array(row));}
 const size=head.length+body.reduce((n,b)=>n+b.length,0),out=new Uint8Array(size);out.set(head);let at=head.length;for(const b of body){out.set(b,at);at+=b.length;}return out;
}
export function encodeAOV(result,pass){
 const data=result.passes[pass];fail(data instanceof Float32Array||data instanceof Uint32Array,'Unsupported AOV.');
 const pixels=result.width*result.height,channels=data.length/pixels;fail(Number.isInteger(channels)&&channels>=1&&channels<=4,'Invalid pass layout.');
 const meta=encoder.encode(JSON.stringify({version:1,width:result.width,height:result.height,pass,channels,type:data instanceof Uint32Array?'uint32':'float32',byteOrder:'little-endian',colorSpace:['beauty','albedo','emission'].includes(pass)?'linear-srgb':null}));
 const out=new Uint8Array(8+meta.length+data.byteLength),dv=new DataView(out.buffer);out.set(encoder.encode('SAV1'));dv.setUint32(4,meta.length,true);out.set(meta,8);for(let i=0;i<data.length;i++){if(data instanceof Uint32Array)dv.setUint32(8+meta.length+i*4,data[i],true);else dv.setFloat32(8+meta.length+i*4,data[i],true);}return out;
}

export function createTiledHDR(width,height,{maxBytes=25*1024*1024}={}){
 fail(Number.isInteger(width)&&Number.isInteger(height)&&width>=8&&height>0&&width<=16384&&height<=16384,'Invalid tiled HDR dimensions.');
 const head=encoder.encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y '+height+' +X '+width+'\n'),parts=[head];let size=head.length,row=0;
 return {append(image,y,rows){fail(y===row&&Number.isInteger(rows)&&rows>0&&y+rows<=height,'Out-of-order HDR strip.');const strip=encodeRadianceHDR(image,width,rows),header=encoder.encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y '+rows+' +X '+width+'\n'),data=strip.slice(header.length);size+=data.length;fail(size<=maxBytes,'Tiled HDR exceeds native output budget.');parts.push(data);row+=rows;},finish(){fail(row===height,'Incomplete HDR.');const result=new Uint8Array(size);let at=0;for(const p of parts){result.set(p,at);at+=p.length;}return result;}};
}
