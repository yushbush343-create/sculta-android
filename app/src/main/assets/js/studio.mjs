import { SkinPreview } from './skin-preview.mjs';
import {RectAreaLightUniformsLib} from '../vendor/three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import {defaults} from './render-core.mjs';
import {visibleBounds} from './visible-bounds.mjs';
let initialized=false;
import * as T from '../vendor/three/build/three.module.js';

const palettes={
  neutral:[0xffffff,0x8bcbb6,0xdcecff,0x1b1a22],
  warm:[0xffd19b,0x9cbfff,0xffebcf,0x291e19],
  cool:[0xb9dfff,0x88aaf0,0xdaefff,0x101b30]
};

// A negative intensity marks panels lent by Studio.reflect. Weight them by the
// metalness of each pixel so painted wood, rust or skin keeps its direct light.
T.ShaderChunk.lights_fragment_maps+=`
#if defined( USE_ENVMAP ) && defined( STANDARD )
	if ( envMapIntensity < 0.0 ) {
		iblIrradiance *= - metalnessFactor;
		radiance *= - metalnessFactor;
		#ifdef USE_CLEARCOAT
			clearcoatRadiance *= - metalnessFactor;
		#endif
	}
#endif
`;

// Procedural HDR light panels, stored in linear half floats.
export function environment(name) {
  const [key,fill,sky]=palettes[name].map(n=>new T.Color(n));
  const data=new Uint16Array(256*128*4);
  for(let y=0;y<128;y++) for(let x=0;x<256;x++) {
    const i=4*(256*y+x);
    const panel=y>68&&y<101;
    const light=panel&&x>125&&x<160?key:panel&&x>25&&x<54?fill:sky;
    const power=light===key?5:light===fill?2:.04+.32*y/128;
    for(const [j,c] of light.toArray().entries()) data[i+j]=T.DataUtils.toHalfFloat(c*power);
    data[i+3]=T.DataUtils.toHalfFloat(1);
  }
  const texture=new T.DataTexture(data,256,128,T.RGBAFormat,T.HalfFloatType);
  texture.mapping=T.EquirectangularReflectionMapping;
  texture.needsUpdate=true;
  return texture;
}

function clay() {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=128;
  const ctx=canvas.getContext('2d');
  const gradient=ctx.createRadialGradient(42,29,1,64,64,69);
  for(const [offset,color] of [[0,'#fff3db'],[.46,'#d29576'],[.85,'#663935'],[1,'#bc8262']])
    gradient.addColorStop(offset,color);
  ctx.fillStyle=gradient;
  ctx.fillRect(0,0,128,128);
  const matcap=new T.CanvasTexture(canvas);
  matcap.colorSpace=T.SRGBColorSpace;
  return new T.MeshMatcapMaterial({matcap,side:T.DoubleSide});
}

export function renderPreview(view,override) {
  const originals=[];
  try {
    if(override) view.modelRoot?.traverse(mesh=>{
      if(!mesh.isMesh||mesh.userData.componentOverlay) return;
      originals.push([mesh,mesh.material]);
      mesh.material=override;
    });
    view.qualityFrameProbe?.mark('materialSetup');
    view.renderer.render(view.scene,view.camera);
    view.qualityFrameProbe?.mark('submission');
  } finally {
    for(const [mesh,material] of originals) mesh.material=material;
  }
}

export class Studio {
  constructor(view) {
    this.view=view;
    this.skin=new SkinPreview(T.ShaderChunk.lights_physical_pars_fragment);
    this.hemi=new T.HemisphereLight(0xdcecff,0x29352f,2.1);
    this.lights=[new T.DirectionalLight(),new T.DirectionalLight(),new T.DirectionalLight()];
    // A soft pool of shade under the model, so it reads as resting on the bench.
    const n=64,shade=new Uint8Array(n*n*4);
    for(let i=0;i<n*n;i++){const d=Math.hypot(i%n-31.5,(i/n|0)-31.5)/32;shade[i*4+3]=150*Math.max(0,1-d)**1.6;}
    const map=new T.DataTexture(shade,n,n);map.magFilter=T.LinearFilter;map.needsUpdate=true;
    this.contact=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,toneMapped:false}));
    this.contact.rotation.x=-Math.PI/2;this.contact.raycast=()=>{};
    this.floor=new T.Mesh(new T.PlaneGeometry(),new T.MeshStandardMaterial({color:0x586064,roughness:.96}));
    this.floor.rotation.x=-Math.PI/2;
    this.floor.receiveShadow=true;
    this.lights[0].shadow.mapSize.set(512,512);
    this.lights[0].shadow.bias=-.0003;
    view.scene.add(this.hemi,...this.lights,...this.lights.map(l=>l.target),this.floor,this.contact);
    this.modes={solid:new T.MeshLambertMaterial({color:0xafbfc8,side:T.DoubleSide}),clay:clay()};
    this.options={...defaults};
    this.update({});
  }

  update(changes) {
    const {scene,renderer,modelRoot,grid}=this.view;
    const o=Object.assign(this.options,changes);
    const [key,fill,sky,bg]=palettes[o.preset];
    scene.background.set(bg);
    this.hemi.color.set(sky);
    renderer.toneMappingExposure=o.exposure;
    const hdr=renderer.extensions.has('EXT_color_buffer_float');
    const lit=hdr&&['rendered','material'].includes(o.mode);
    if(this.env && (!lit||this.envName!==o.preset)) {
      this.env.dispose();
      this.env=null;
    }
    if(lit&&!this.env) {
      this.envName=o.preset;
      this.env=environment(o.preset);
    }
    scene.environment=o.mode==='rendered'?this.env??null:null;
    const box=visibleBounds(modelRoot);
    const sphere=box.getBoundingSphere(new T.Sphere());
    const r=Math.max(sphere.radius,.01), center=sphere.center;
    this.floor.visible=o.ground&&!box.isEmpty();
    grid.visible=!this.floor.visible;
    const size=box.getSize(new T.Vector3());
    this.contact.visible=!box.isEmpty()&&!this.floor.visible;
    this.contact.scale.set(Math.max(size.x*1.5,r*.4),Math.max(size.z*1.5,r*.4),1);
    this.contact.position.set(center.x,box.isEmpty()?0:box.min.y-r*.004,center.z);
    this.floor.scale.setScalar(8*r);
    this.floor.position.copy(center);
    if(!box.isEmpty()) this.floor.position.y=box.min.y-r*.003;
    const dirs=[[7,10,8],[-7,3,-5],[1,4,-9]];
    this.lights.forEach((l,i)=>{
      l.color.set([key,fill,sky][i]);
      l.intensity=[o.key,o.fill,o.rim][i];
      l.target.position.copy(center);
      l.position.set(...dirs[i]).setLength(4*r).add(center);
    });
    this.view.camera.fov=o.fov;
    this.view.camera.updateProjectionMatrix();
    if(o.area&&!this.panel){
      if(!initialized){RectAreaLightUniformsLib.init();initialized=true;}
      this.panel=new T.RectAreaLight();
      scene.add(this.panel);
    }
    if(this.panel){
      this.panel.visible=o.area>0;
      this.panel.intensity=o.area;
      this.panel.color.set(key);
      this.panel.width=r*1.6;
      this.panel.height=r*2;
      this.panel.position.set(-1.4,1,1.3).multiplyScalar(r).add(center);
      this.panel.lookAt(center);
    }
    const sun=this.lights[0];
    renderer.shadowMap.enabled=sun.castShadow=o.shadows;
    const camera=sun.shadow.camera;
    Object.assign(camera,{left:-2*r,right:2*r,bottom:-2*r,top:2*r,near:.01*r,far:9*r});
    camera.updateProjectionMatrix();
    sun.shadow.normalBias=r*.002;
    modelRoot?.traverse(mesh=>{
      if(mesh.isMesh&&!mesh.userData.componentOverlay) mesh.castShadow=mesh.receiveShadow=o.shadows;
    });
    return o.mode==='rendered'&&!hdr?'HDR unavailable · direct lights active':'';
  }

  // Metals have no diffuse color, so direct lights alone leave them black.
  // Lend the panels for one draw and keep them out of saved materials.
  reflect(draw) {
    const lent=[];
    try {
      if(this.env&&this.options.mode==='material') this.view.modelRoot?.traverse(mesh=>{
        if(mesh.isMesh) for(const m of [mesh.material].flat()) if(m?.isMeshStandardMaterial&&m.metalness>0&&!m.envMap) {
          lent.push([m,m.envMapIntensity]);
          m.envMap=this.env;
          m.envMapIntensity=-1;
        }
      });
      return draw();
    } finally {
      for(const [m,intensity] of lent) {m.envMap=null;m.envMapIntensity=intensity;}
    }
  }

  render() {
    this.view.qualityFrameProbe?.mark('geometryPreview');
    this.skin.sync(this.view.modelRoot,this.options.skin);
    this.view.qualityFrameProbe?.mark('skinEffects');
    const weights=this.view.weights;
    if(weights) return weights.preview(()=>renderPreview(this.view,null));
    this.reflect(()=>renderPreview(this.view,this.view.uvChecker??this.modes[this.options.mode]));
  }

  dispose() {
    this.env?.dispose();
    this.modes.clay.matcap.dispose();
    this.modes.clay.dispose();
    this.modes.solid.dispose();
    this.contact.geometry.dispose();this.contact.material.map.dispose();this.contact.material.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.lights.forEach(l=>l.dispose());
  }
}
