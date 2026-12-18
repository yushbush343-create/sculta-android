// Limits are soft preview budgets. Scene data stays at source quality.
const presets={
  battery:{scale:60,fps:30,adaptive:true,shadows:false,texture:64,triangles:100000},
  balanced:{scale:100,fps:60,adaptive:true,shadows:true,texture:128,triangles:250000},
  quality:{scale:100,fps:60,adaptive:false,shadows:true,texture:256,triangles:500000}
};

export function profile(input) {
  const name=Object.hasOwn(presets,input?.name) ? input.name : 'balanced';
  if(input?.name!=='custom') return {name,...presets[name]};
  const choice=(key,values)=>values.includes(input[key]) ? input[key] : presets.balanced[key];
  return {
    name:'custom',scale:choice('scale',[50,60,75,100]),fps:choice('fps',[24,30,60]),
    adaptive:choice('adaptive',[true,false]),shadows:choice('shadows',[true,false]),
    texture:choice('texture',[64,128,256]),triangles:choice('triangles',[100000,250000,500000])
  };
}

export function preview(p,dpr,navigating,triangles,texture) {
  const over=triangles>p.triangles || texture>p.texture;
  const reduced=over || (p.adaptive && navigating);
  return {over,ratio:Math.min(dpr||1,1.75)*p.scale/100*(reduced ? 0.75 : 1),shadows:p.shadows&&!reduced};
}

export function frameDue(last,now,fps) {
  const interval=1000/fps;
  if(last==null || now-last>2*interval) return now;
  if(now-last<interval-.5) return null;
  return last+interval;
}

export function sceneCost(root) {
  const seen=new Set();
  let triangles=0,texture=0;
  root?.traverseVisible(mesh=>{
    if(!mesh.isMesh || mesh.userData.componentOverlay) return;
    const g=mesh.geometry;
    triangles+=Math.floor((g.index?.count??g.attributes.position?.count??0)/3)*(mesh.isInstancedMesh?mesh.count:1);
    for(const m of [mesh.material].flat()) {
      for(const map of Object.values(m??{})) {
        if(!map?.isTexture || seen.has(map)) continue;
        seen.add(map);
        const image=map.image;
        texture+=(image?.width||0)*(image?.height||0)*4/1048576;
      }
    }
  });
  return {triangles,texture};
}

export function deviceSample(fps,raw){
  const [pss,status]=String(raw).split(',').map(Number);
  const level=['none','light','moderate','severe','critical','emergency','shutdown'][status];
  return [
    fps>0?(1000/fps).toFixed(1)+' ms mean frame interval':'Frame interval unavailable',
    Number.isFinite(pss)&&pss>0?Math.round(pss/1024)+' MiB app process PSS':'Process memory unavailable',
    'Thermal status '+(level??'unavailable')
  ].join(' · ');
}
