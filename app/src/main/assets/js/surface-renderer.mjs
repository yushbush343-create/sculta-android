import {shader} from './surface-graph.mjs';

const vertex=`#version 300 es
void main(){
  vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4(p,0.,1.);
}`;
const extent=256;

function link(gl,source){
  const program=gl.createProgram();
  try{
    for(const [type,text] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,source]]){
      const stage=gl.createShader(type);
      try{
        gl.shaderSource(stage,text);
        gl.compileShader(stage);
        if(!gl.getShaderParameter(stage,gl.COMPILE_STATUS))
          throw Error('Shader failed. '+gl.getShaderInfoLog(stage).slice(0,300));
        gl.attachShader(program,stage);
      }finally{gl.deleteShader(stage);}
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))
      throw Error('Shader link failed. '+gl.getProgramInfoLog(program).slice(0,300));
    return program;
  }catch(e){gl.deleteProgram(program);throw e;}
}

// One fixed-size drawing buffer. The bottom GL row represents the top texture
// row, so neither image uploads nor readPixels needs an extra full-size flip.
export class SurfaceRenderer {
  constructor(){
    const canvas=typeof document==='undefined'?new OffscreenCanvas(extent,extent):document.createElement('canvas');
    canvas.width=canvas.height=extent;
    const gl=canvas.getContext('webgl2',{antialias:false,depth:false,premultipliedAlpha:false});
    if(!gl)throw Error('The graph requires WebGL 2. Close other previews and retry.');
    this.gl=gl;
    gl.disable(gl.DITHER);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
    this.texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,this.texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  }
  setFields(data,size){
    const gl=this.gl;
    if(![64,128,256].includes(size)||data?.length!==size*size*4)throw Error('Invalid mesh fields.');
    this.fields??=gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    try{
      gl.bindTexture(gl.TEXTURE_2D,this.fields);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,size,size,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
      if(gl.getError()!==gl.NO_ERROR)throw Error('Mesh field upload failed.');
    }finally{gl.activeTexture(gl.TEXTURE0);}
  }
  draw(plan,size,x,y,width,height,image){
    const gl=this.gl;
    if(!gl||gl.isContextLost())throw Error('Preview unavailable. Reopen the graph.');
    if(plan.fields&&!this.fields)throw Error('Bake the target mesh fields first.');
    if(plan.image&&!image)throw Error('Load a reference image for the Image node.');
    if(this.source!==plan.source){
      const next=link(gl,plan.source);
      if(this.program)gl.deleteProgram(this.program);
      this.program=next;
      this.source=plan.source;
      gl.useProgram(next);
      if(plan.fields)gl.uniform1i(gl.getUniformLocation(next,'meshFields'),1);
      this.origin=gl.getUniformLocation(next,'origin');
      this.resolution=gl.getUniformLocation(next,'resolution');
    }
    if(plan.image&&this.image!==image){
      gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,gl.RGBA,gl.UNSIGNED_BYTE,image);
      if(gl.getError()!==gl.NO_ERROR)throw Error('Image texture upload failed.');
      this.image=image;
    }
    gl.uniform2f(this.origin,x,y);
    gl.uniform1f(this.resolution,size);
    gl.viewport(0,0,width,height);
    gl.drawArrays(gl.TRIANGLES,0,3);
    const pixels=new Uint8Array(width*height*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('Could not read the graph result.');
    return new Uint8ClampedArray(pixels.buffer);
  }
  tile(g,channel,size,x,y,w,h,image){
    if(![size,x,y,w,h].every(Number.isSafeInteger)||size<1||size>8192||w<1||h<1||w>extent||h>extent)
      throw Error('Invalid tile bounds.');
    return this.draw(shader(g,channel),size,x,y,w,h,image);
  }
  async render(g,channel,size,{image,progress,signal}={}){
    if(![64,128,256,512,1024].includes(size))throw Error('Use tiles above 1024 px.');
    signal?.throwIfAborted();
    const plan=shader(g,channel);
    if(size<=extent)return this.draw(plan,size,0,0,size,size,image);
    const pixels=new Uint8ClampedArray(size*size*4);
    let processed=0;
    for(let y=0;y<size;y+=extent)for(let x=0;x<size;x+=extent){
      signal?.throwIfAborted();
      const block=this.draw(plan,size,x,y,extent,extent,image);
      for(let row=0;row<extent;row++)
        pixels.set(block.subarray(row*extent*4,(row+1)*extent*4),((row+y)*size+x)*4);
      processed+=extent*extent;
      progress?.(processed/(size*size));
      if(processed<size*size)await new Promise(resolve=>setTimeout(resolve,0));
    }
    signal?.throwIfAborted();
    return pixels;
  }
  dispose(){
    const gl=this.gl;
    if(!gl)return;
    if(this.program)gl.deleteProgram(this.program);
    gl.deleteTexture(this.texture);
    if(this.fields)gl.deleteTexture(this.fields);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.gl=this.image=null;
  }
}
