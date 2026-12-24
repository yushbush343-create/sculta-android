// Optional WebGL2 velocity/position integration for the existing deterministic
// film particles. Emission, expiry, trails, color, life remain in their CPU
// system; GPU receives exactly the current live slots and returns one step.
const MAX=2000;
const shaderSource=`#version 300 es
precision highp float;
in vec3 position;
in vec3 velocity;
in float activeSlot;
uniform vec3 acceleration;
uniform float dt;
uniform float damping;
out vec3 nextPosition;
out vec3 nextVelocity;
void main(){
 nextPosition=position;nextVelocity=velocity;
 if(activeSlot>0.0){
  nextVelocity=(velocity+acceleration*dt)*damping;
  nextPosition=position+nextVelocity*dt;
 }
 gl_Position=vec4(0.0,0.0,0.0,1.0);
}`;
const fragmentSource=`#version 300 es
precision highp float;
out vec4 pixel;
void main(){pixel=vec4(0.0);}`;
function checked({positions,velocities,alive,gravity,dt,damp}){
 if(!(positions instanceof Float32Array)||positions.length%3||!positions.length||positions.length/3>MAX||
    !(velocities instanceof Float32Array)||velocities.length!==positions.length||
    !(alive instanceof Uint8Array)||alive.length!==positions.length/3||alive.some(v=>v>1)||
    !Array.isArray(gravity)||gravity.length!==3||gravity.some(v=>!Number.isFinite(v)||Math.abs(v)>1e4)||
    !Number.isFinite(dt)||dt<=0||dt>.25||!Number.isFinite(damp)||damp<0||damp>1||
    !positions.every(Number.isFinite)||!velocities.every(Number.isFinite))
  throw Error('Invalid particle integration input.');
}
function cpu({positions,velocities,alive,gravity,dt,damp}){
 const p=positions.slice(),v=velocities.slice();
 for(let i=0;i<alive.length;i++)if(alive[i])for(let j=0;j<3;j++){
  const k=i*3+j;v[k]=(v[k]+gravity[j]*dt)*damp;p[k]+=v[k]*dt;
 }
 return {positions:p,velocities:v};
}
function compile(gl,type,text){
 const s=gl.createShader(type);if(!s)throw Error('Particle shader allocation failed.');
 gl.shaderSource(s,text);gl.compileShader(s);
 if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error(error||'Particle shader failed.');}
 return s;
}
function offscreen(){
 if(typeof OffscreenCanvas!=='function')return null;
 return new OffscreenCanvas(1,1).getContext('webgl2',{antialias:false,depth:false,stencil:false});
}
export function createParticleKernel({gl}={}){
 let backend='cpu',gpuSteps=0,cpuSteps=0,disposed=false,program,vao,tf,capacity=0,inputs=[],outputs=[],shaders=[],attached=false;
 if(gl===undefined){try{gl=offscreen()}catch{gl=null;}}
 function release(){
  if(!gl)return;
  for(const b of [...inputs,...outputs])if(b)gl.deleteBuffer(b);
  for(const s of shaders)gl.deleteShader(s);
  if(program)gl.deleteProgram(program);if(vao)gl.deleteVertexArray(vao);if(tf)gl.deleteTransformFeedback(tf);
  inputs=[];outputs=[];shaders=[];program=null;vao=null;tf=null;attached=false;capacity=0;
  gl.getExtension('WEBGL_lose_context')?.loseContext();gl=null;
 }
 try{
  if(gl){
   program=gl.createProgram();vao=gl.createVertexArray();tf=gl.createTransformFeedback();
   if(!program||!vao||!tf)throw Error('Particle GPU allocation failed.');
   shaders.push(compile(gl,gl.VERTEX_SHADER,shaderSource));shaders.push(compile(gl,gl.FRAGMENT_SHADER,fragmentSource));
   for(const s of shaders)gl.attachShader(program,s);
   gl.transformFeedbackVaryings(program,['nextPosition','nextVelocity'],gl.SEPARATE_ATTRIBS);gl.linkProgram(program);
   if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)||'Particle link failed.');
   inputs=Array.from({length:3},()=>gl.createBuffer());outputs=Array.from({length:2},()=>gl.createBuffer());
   if([...inputs,...outputs].some(b=>!b))throw Error('GPU buffer failed.');
   attached=true;
  }
 }catch{release();}
 const run=input=>{
  if(disposed)throw Error('Particle kernel disposed.');
  checked(input);
  if(attached)try{
   gl.useProgram(program);gl.bindVertexArray(vao);
   const data=[input.positions,input.velocities,Float32Array.from(input.alive)];
   for(let i=0;i<3;i++){
    gl.bindBuffer(gl.ARRAY_BUFFER,inputs[i]);
    if(capacity===input.positions.length)gl.bufferSubData(gl.ARRAY_BUFFER,0,data[i]);else gl.bufferData(gl.ARRAY_BUFFER,data[i],gl.DYNAMIC_DRAW);
    const loc=gl.getAttribLocation(program,['position','velocity','activeSlot'][i]);
    gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,i===2?1:3,gl.FLOAT,false,0,0);
   }
   const result=[new Float32Array(input.positions.length),new Float32Array(input.positions.length)];
   gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,tf);
   for(let i=0;i<2;i++){
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,outputs[i]);
    if(capacity!==input.positions.length)gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,result[i].byteLength,gl.STREAM_READ);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,i,outputs[i]);
   }
   capacity=input.positions.length;
   gl.uniform3fv(gl.getUniformLocation(program,'acceleration'),input.gravity);
   gl.uniform1f(gl.getUniformLocation(program,'dt'),input.dt);gl.uniform1f(gl.getUniformLocation(program,'damping'),input.damp);
   gl.enable(gl.RASTERIZER_DISCARD);gl.beginTransformFeedback(gl.POINTS);
   try{gl.drawArrays(gl.POINTS,0,input.alive.length);}finally{gl.endTransformFeedback();gl.disable(gl.RASTERIZER_DISCARD);}
   for(let i=0;i<2;i++)gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,i,null);
   gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,null);
   for(let i=0;i<2;i++){gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,outputs[i]);gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,result[i]);}
   if(gl.getError()!==gl.NO_ERROR||gl.isContextLost()||!result.every(x=>x.every(Number.isFinite)))throw Error('Particle compute failed.');
   // Reject any unexpected changes to dormant slots; never partially publish.
   for(let k=0;k<input.alive.length;k++)if(!input.alive[k])for(let j=0;j<3;j++)if(!Object.is(result[0][k*3+j],input.positions[k*3+j])||!Object.is(result[1][k*3+j],input.velocities[k*3+j]))throw Error('Dormant slots altered.');
   backend='webgl2-particles';gpuSteps++;
   return {positions:result[0],velocities:result[1]};
  }catch{release();}
  backend='cpu';cpuSteps++;
  return cpu(input);
 };
 Object.defineProperty(run,'backend',{get:()=>backend});
 run.metrics=()=>({backend,gpuSteps,cpuSteps});
 run.dispose=()=>{if(!disposed){disposed=true;release();}};
 return run;
}
