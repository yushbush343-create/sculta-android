// Independent bounded WebGL2 transform-feedback kernel for round draw/crease
// dabs. The normal CPU sculpt evaluator remains the fallback and reference.
import {beginSculptStroke,applySculptBrushSample} from './sculpt-core.mjs';
const MAX_VERTICES=200000;
const vector=(x,label)=>{
 if(!Array.isArray(x)||x.length!==3||x.some(v=>!Number.isFinite(v)))throw TypeError('Invalid '+label+'.');
 return x.slice();
};
export function validateSculptDabInput({positions,vertexMask=null,center,normal,radius,strength=.35,pressure=1,brush='draw',falloff='smooth',geometryRadius=null}={}){
 if(!(positions instanceof Float32Array)||positions.length<3||positions.length%3||positions.length/3>MAX_VERTICES||!positions.every(Number.isFinite))throw TypeError('Invalid sculpt position buffer.');
 if(vertexMask!==null&&(!(vertexMask instanceof Float32Array)||vertexMask.length!==positions.length/3||!vertexMask.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw TypeError('Invalid sculpt mask.');
 if(!['draw','crease'].includes(brush)||!['smooth','linear'].includes(falloff))throw TypeError('GPU dab supports round Draw or Crease only.');
 center=vector(center,'brush center');normal=vector(normal,'brush normal');
 const length=Math.hypot(...normal);
 if(!Number.isFinite(length)||length<1e-8)throw TypeError('Invalid brush normal.');
 if(!Number.isFinite(radius)||radius<=0||geometryRadius!==null&&(!Number.isFinite(geometryRadius)||geometryRadius<=0)||![pressure,strength].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw RangeError('Invalid brush radius, strength or pressure.');
 return {positions,vertexMask,center,normal:normal.map(x=>x/length),radius,strength,pressure,brush,falloff,geometryRadius};
}
const cpuDab=input=>{
 const positions=input.positions.slice();
 applySculptBrushSample({...input,positions,stroke:beginSculptStroke('gap18-gpu-dab'),alpha:'round'});
 if(!positions.every(Number.isFinite))throw Error('Nonfinite sculpt result.');
 return positions;
};
const vs=`#version 300 es
precision highp float;
in vec3 position;
in float mask;
uniform vec3 center;
uniform vec3 direction;
uniform vec4 params; // radius, strength, pressure, signed displacement
uniform bool smoothFalloff;
out vec3 result;
void main(){
 result=position;
 vec3 d=position-center;
 float distanceSquared=dot(d,d);
 if(mask<1.0 && distanceSquared<params.x*params.x){
   float edge=1.0-sqrt(distanceSquared)/params.x;
   float weight=smoothFalloff?edge*edge*(3.0-2.0*edge):edge;
   float influence=params.z*weight*(1.0-mask);
   if(params.y*influence>1e-8)result=position+direction*params.w*influence;
 }
 gl_Position=vec4(0.0,0.0,0.0,1.0);
}`;
const fs=`#version 300 es
precision highp float;
out vec4 pixel;
void main(){pixel=vec4(0.0);}`;
function shader(gl,type,text){
 const s=gl.createShader(type);
 if(!s)throw Error('GPU shader allocation failed.');
 gl.shaderSource(s,text);gl.compileShader(s);
 if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const message=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error(message||'GPU shader failed.');}
 return s;
}
function displacement(x){return x.strength*(x.geometryRadius===null?1:x.geometryRadius*.1)*(x.brush==='crease'?-1:1);}
export function webglSculptDab(input){
 if(typeof OffscreenCanvas!=='function')throw Error('OffscreenCanvas unavailable.');
 const gl=new OffscreenCanvas(1,1).getContext('webgl2',{antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false});
 if(!gl)throw Error('WebGL2 compute unavailable.');
 const shaders=[],buffers=[],program=gl.createProgram(),vao=gl.createVertexArray(),tf=gl.createTransformFeedback();
 let active=false;
 try{
   if(!program||!vao||!tf)throw Error('GPU allocation failed.');
   shaders.push(shader(gl,gl.VERTEX_SHADER,vs));shaders.push(shader(gl,gl.FRAGMENT_SHADER,fs));
   for(const s of shaders)gl.attachShader(program,s);
   gl.transformFeedbackVaryings(program,['result'],gl.INTERLEAVED_ATTRIBS);gl.linkProgram(program);
   if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)||'GPU link failed.');
   gl.useProgram(program);gl.bindVertexArray(vao);
   function buffer(data,attribute,size){
     const b=gl.createBuffer();buffers.push(b);if(!b)throw Error('GPU buffer failed.');
     gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
     const loc=gl.getAttribLocation(program,attribute);if(loc<0)throw Error('GPU missing attribute.');
     gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,0,0);
   }
   buffer(input.positions,'position',3);buffer(input.vertexMask??new Float32Array(input.positions.length/3),'mask',1);
   gl.uniform3fv(gl.getUniformLocation(program,'center'),input.center);
   gl.uniform3fv(gl.getUniformLocation(program,'direction'),input.normal);
   gl.uniform4fv(gl.getUniformLocation(program,'params'),[input.radius,input.strength,input.pressure,displacement(input)]);
   gl.uniform1i(gl.getUniformLocation(program,'smoothFalloff'),input.falloff==='smooth'?1:0);
   const out=gl.createBuffer();buffers.push(out);if(!out)throw Error('GPU result allocation failed.');
   const positions=new Float32Array(input.positions.length);
   gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,tf);gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,out);
   gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,positions.byteLength,gl.STREAM_READ);
   gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,out);gl.enable(gl.RASTERIZER_DISCARD);
   gl.beginTransformFeedback(gl.POINTS);active=true;gl.drawArrays(gl.POINTS,0,positions.length/3);gl.endTransformFeedback();active=false;
   gl.disable(gl.RASTERIZER_DISCARD);gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,null);gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,null);
   gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,out);gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,positions);
   if(gl.getError()!==gl.NO_ERROR||gl.isContextLost())throw Error('GPU sculpt computation failed.');
   return positions;
 }finally{
   if(active)try{gl.endTransformFeedback();}catch{}
   for(const b of buffers)if(b)gl.deleteBuffer(b);
   for(const s of shaders)gl.deleteShader(s);
   if(tf)gl.deleteTransformFeedback(tf);if(vao)gl.deleteVertexArray(vao);if(program)gl.deleteProgram(program);
   gl.getExtension('WEBGL_lose_context')?.loseContext();
 }
}
// Guard Float32 precision, especially for very small radii relative to world
// coordinates. CPU-mode is deliberately chosen for unsafe magnitudes, not an
// unconditional GPU claim.
function gpuSafe(x){
 let max=1;
 for(const v of x.positions)max=Math.max(max,Math.abs(v));
 for(const v of x.center)max=Math.max(max,Math.abs(v));
 return max<1e8&&x.radius<1e8&&x.radius>max*1e-5&&Math.abs(displacement(x))<1e8;
}
function plausible(input,result){
 const p=input.positions,mask=input.vertexMask;
 if(!(result instanceof Float32Array)||result.length!==p.length)return false;
 const maxOffset=Math.abs(displacement(input))*input.pressure;
 for(let k=0;k<p.length;k+=3){
   const d2=(p[k]-input.center[0])**2+(p[k+1]-input.center[1])**2+(p[k+2]-input.center[2])**2;
   const protectedVertex=mask?.[k/3]===1||d2>=input.radius**2||input.pressure===0||input.strength===0;
   for(let j=0;j<3;j++){
     const q=k+j,a=p[q],b=result[q],tolerance=Math.max(1,Math.abs(a))*2e-7;
     if(!Number.isFinite(b)||protectedVertex&&!Object.is(a,b)||Math.abs(b-a)>maxOffset*(1-(mask?.[k/3]??0))+tolerance)return false;
   }
 }
 return true;
}
export async function computeSculptDabGPU(input,{kernel=webglSculptDab}={}){
 const x=validateSculptDabInput(input);
 if(kernel&&gpuSafe(x)){
   try{
     const positions=await kernel({...x,positions:x.positions.slice(),vertexMask:x.vertexMask?.slice()??null});
     if(plausible(x,positions))return {positions,backend:'webgl2-sculpt'};
   }catch{}
 }
 return {positions:cpuDab(x),backend:'cpu'};
}
