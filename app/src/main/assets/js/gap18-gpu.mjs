// Hybrid geometry compute: WebGL2 transform feedback evaluates face cross
// products in parallel; the host accumulates incident faces in source order.
// A dedicated context never touches the live viewport's renderer state.
import {prepareMeshRenderData} from './mesh-render-data.mjs';
const MAX_FACES=350000,MAX_VERTICES=500000;
function validate(p,i){
  if(!(p instanceof Float32Array)||!p.length||p.length%3||p.length/3>MAX_VERTICES||!p.every(Number.isFinite))
    throw TypeError('Invalid geometry positions.');
  if(!(i instanceof Uint16Array||i instanceof Uint32Array)||!i.length||i.length%3||i.length/3>MAX_FACES||i.some(v=>v>=p.length/3))
    throw RangeError('Invalid geometry index buffer.');
}
export function geometryGPUInput(positions,indices){
  validate(positions,indices);
  const packed=new Float32Array(indices.length*3);
  for(let k=0;k<indices.length;k++){const off=indices[k]*3;packed.set(positions.subarray(off,off+3),k*3);}
  return packed;
}
export function assembleNormals(vertices,indices,faceNormals){
  if(!Number.isSafeInteger(vertices)||vertices<1||vertices>MAX_VERTICES||
     !(indices instanceof Uint16Array||indices instanceof Uint32Array)||indices.length%3||
     !(faceNormals instanceof Float32Array)||faceNormals.length!==indices.length||
     indices.some(v=>v>=vertices)||!faceNormals.every(Number.isFinite))throw Error('Invalid computed face normals.');
  const sums=new Float64Array(vertices*3),out=new Float32Array(sums.length);
  for(let k=0;k<indices.length;k+=3)for(let j=0;j<3;j++){
    const q=indices[k+j]*3;
    sums[q]+=faceNormals[k];sums[q+1]+=faceNormals[k+1];sums[q+2]+=faceNormals[k+2];
  }
  for(let k=0;k<sums.length;k+=3){
    const len=Math.hypot(sums[k],sums[k+1],sums[k+2]);
    if(len)for(let j=0;j<3;j++)out[k+j]=sums[k+j]/len;
  }
  return out;
}
const sourceVertex=`#version 300 es
precision highp float;
in vec3 a;
in vec3 b;
in vec3 c;
out vec3 faceNormal;
void main(){faceNormal=cross(c-b,a-b);gl_Position=vec4(0.0,0.0,0.0,1.0);}`;
const sourceFragment=`#version 300 es
precision highp float;
out vec4 pixel;
void main(){pixel=vec4(0.0);}`;
function compile(gl,type,source){
  const shader=gl.createShader(type);if(!shader)throw Error('Shader allocation failed.');
  gl.shaderSource(shader,source);gl.compileShader(shader);
  if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){const log=gl.getShaderInfoLog(shader);gl.deleteShader(shader);throw Error(log||'GPU shader compilation failed.');}
  return shader;
}
export function computeFaceNormalsGPU(packed){
  if(typeof OffscreenCanvas!=='function')throw Error('Offscreen Canvas unavailable.');
  const canvas=new OffscreenCanvas(1,1);
  const gl=canvas.getContext('webgl2',{antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false});
  if(!gl)throw Error('WebGL2 compute unavailable.');
  const shaders=[],buffers=[],program=gl.createProgram(),vao=gl.createVertexArray(),tf=gl.createTransformFeedback();
  let active=false;
  try{
    if(!program||!vao||!tf)throw Error('GPU allocation failed.');
    shaders.push(compile(gl,gl.VERTEX_SHADER,sourceVertex));
    shaders.push(compile(gl,gl.FRAGMENT_SHADER,sourceFragment));
    for(const shader of shaders)gl.attachShader(program,shader);
    gl.transformFeedbackVaryings(program,['faceNormal'],gl.INTERLEAVED_ATTRIBS);gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)||'GPU program link failed.');
    gl.useProgram(program);gl.bindVertexArray(vao);
    const input=gl.createBuffer(),output=gl.createBuffer();buffers.push(input,output);
    if(!input||!output)throw Error('GPU buffer allocation failed.');
    gl.bindBuffer(gl.ARRAY_BUFFER,input);gl.bufferData(gl.ARRAY_BUFFER,packed,gl.STATIC_DRAW);
    for(let i=0;i<3;i++){
      const at=gl.getAttribLocation(program,['a','b','c'][i]);if(at<0)throw Error('Missing GPU input attribute.');
      gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,3,gl.FLOAT,false,36,i*12);
    }
    const result=new Float32Array(packed.length/3);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,tf);
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,output);gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,result.byteLength,gl.STREAM_READ);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,output);gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);active=true;
    gl.drawArrays(gl.POINTS,0,packed.length/9);gl.endTransformFeedback();active=false;
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,null);gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,null);
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,output);
    gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,result);
    if(gl.getError()!==gl.NO_ERROR||gl.isContextLost()||!result.every(Number.isFinite))throw Error('GPU computation failed.');
    return result;
  }finally{
    if(active)try{gl.endTransformFeedback();}catch{}
    for(const b of buffers)if(b)gl.deleteBuffer(b);
    for(const s of shaders)gl.deleteShader(s);
    if(tf)gl.deleteTransformFeedback(tf);if(vao)gl.deleteVertexArray(vao);if(program)gl.deleteProgram(program);
    // Dedicated short-lived context; immediately return its resource budget.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
// Float32 face cross products are not bit-identical to the CPU double-
// precision path. Test parity using a tolerance; fall back for numerically
// unsafe magnitudes rather than accepting infinite/underflow components.
export async function computeGeometryNormals({positions,indices},{kernel=computeFaceNormalsGPU}={}){
  validate(positions,indices);
  if(kernel&&positions.every(v=>Math.abs(v)<1e12)){
    try{
      const packed=geometryGPUInput(positions,indices),faceNormals=await kernel(packed),normals=assembleNormals(positions.length/3,indices,faceNormals);
      return {...prepareMeshRenderData({positions,indices,normals}),backend:'webgl2-hybrid'};
    }catch{}
  }
  return {...prepareMeshRenderData({positions,indices}),backend:'cpu'};
}
