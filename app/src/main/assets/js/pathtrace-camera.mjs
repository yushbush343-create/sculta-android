// Independent thin-lens geometric optics. pbr-book.org/4ed/Cameras_and_Film/Projective_Camera_Models
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const mul=(a,s)=>a.map(v=>v*s),add=(a,b)=>a.map((v,i)=>v+b[i]);
const unit=a=>{const n=Math.hypot(...a);if(!Number.isFinite(n)||n<1e-10)throw Error('Invalid camera basis.');return mul(a,1/n);};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export function cameraFov(sensorSize,focalLength){if(!(sensorSize>0&&focalLength>0)||!Number.isFinite(sensorSize+focalLength))throw Error('Invalid lens.');return 2*Math.atan(sensorSize/(2*focalLength))*180/Math.PI;}
export function exposureScale(ev=0){if(!Number.isFinite(ev)||Math.abs(ev)>32)throw Error('Invalid exposure.');return 2**ev;}
export function primaryRay(camera,x,y,width,height,rng){
 const forward=unit(camera.forward),right=unit(cross(forward,camera.up)),up=cross(right,forward),aspect=width/height;
 const px=2*(x+rng())/width-1,py=1-2*(y+rng())/height;
 let origin=camera.position.slice(),direction=forward;
 if(camera.orthographic){const h=camera.orthoHeight??2,w=camera.orthoWidth??h*aspect;origin=add(origin,add(mul(right,px*w/2),mul(up,py*h/2)));}
 else{
 const fov=camera.fov??42;if(!(fov>0&&fov<179))throw Error('Invalid camera FOV.');
 const half=Math.tan(fov*Math.PI/360);
 direction=unit(add(forward,add(mul(right,px*half*aspect),mul(up,py*half))));
 }
 const radius=camera.apertureRadius??0;
 if(radius>0&&!camera.orthographic){
 const focus=camera.focusDistance??1;
 if(!(focus>0&&Number.isFinite(focus+radius)))throw Error('Invalid lens aperture/focus.');
 const target=add(origin,mul(direction,focus/dot(direction,forward)));
 const phi=rng()*2*Math.PI;let r=radius*Math.sqrt(rng());
 const blades=camera.apertureBlades??0;
 if(Number.isInteger(blades)&&blades>=3&&blades<=32){const sector=2*Math.PI/blades;r*=Math.cos(Math.PI/blades)/Math.cos((phi%sector)-sector/2);}
 origin=add(origin,add(mul(right,r*Math.cos(phi)),mul(up,r*Math.sin(phi))));direction=unit(add(target,mul(origin,-1)));
 }
 const open=camera.shutterOpen??0,close=camera.shutterClose??open;
 return {origin,direction,time:open===close?open:open+(close-open)*rng()};
}
