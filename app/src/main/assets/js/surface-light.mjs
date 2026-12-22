import {physical,readPhysical} from './surface-physical.mjs';
// Isolated material preview. Do not touch the editor's live scene or camera.
import * as T from '../vendor/three/build/three.module.js';
import {channels} from './surface-graph.mjs';

export class SampleLight {
  constructor(size=320){
    this.renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
    this.renderer.setSize(size,size,false);
    this.renderer.outputColorSpace=T.SRGBColorSpace;
    this.renderer.toneMapping=T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=1.1;
    this.canvas=this.renderer.domElement;
    this.camera=new T.OrthographicCamera(-1.08,1.08,1.08,-1.08,.1,10);
    this.camera.position.z=3;
    this.scene=new T.Scene();
    this.scene.background=new T.Color(0x11171a);
    this.light=new T.DirectionalLight(0xfff5eb,3.1);
    const edge=new T.DirectionalLight(0xd8eeff,2.8);
    edge.position.set(-1,.55,-1);
    this.scene.add(this.light,edge,new T.HemisphereLight(0xe4f0ff,0xd9bca5,1.22));
    // A small linear studio environment provides broad highlights for metals.
    const width=128,height=64,texels=new Uint16Array(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const u=(x+.5)/width,v=(y+.5)/height;
      const softbox=(u>.12&&u<.23&&v>.45&&v<.78)||(u>.57&&u<.65&&v>.35&&v<.68);
      const intensity=softbox?4.5:v<.45?.084:v>.74?.58:.22;
      for(let k=0;k<4;k++)texels[(y*width+x)*4+k]=T.DataUtils.toHalfFloat(k===3?1:intensity);
    }
    this.env=new T.DataTexture(texels,width,height,T.RGBAFormat,T.HalfFloatType);
    this.env.mapping=T.EquirectangularReflectionMapping;
    this.env.needsUpdate=true;
    this.scene.environment=this.env;
    this.ball=new T.Mesh(new T.SphereGeometry(1,72,48),new T.MeshStandardMaterial());
    this.ball.rotation.y=-Math.PI/2;
    this.sphere=this.ball.geometry;
    this.onMesh=false;
    this.scene.add(this.ball);
    this.standard=readPhysical(this.ball.material);
    // A patterned background makes refraction and thickness visible in the swatch.
    const board=new T.DataTexture(new Uint8Array([28,43,57,255,134,184,184,255,134,184,184,255,28,43,57,255]),2,2);
    board.colorSpace=T.SRGBColorSpace;
    board.wrapS=board.wrapT=T.RepeatWrapping;
    board.repeat.set(5,5);
    board.needsUpdate=true;
    this.back=new T.Mesh(new T.PlaneGeometry(3,3),new T.MeshBasicMaterial({map:board}));
    this.back.position.z=-1.15;
    this.back.visible=false;
    this.scene.add(this.back);
  }
  supportsETC(){
    return !!this.renderer.getContext().getExtension('WEBGL_compressed_texture_etc');
  }
  set(images,values=this.standard,mips=null){
    if(this.onMesh)this.subject(null);
    const old=this.ball.material;
    const m=physical(old,values);
    if(old!==m){this.ball.material=m;old.dispose();}
    this.back.visible=values.transmission>0;
    for(const channel of Object.keys(channels)){
      m[channel]?.dispose();
      m[channel]=null;
      const image=images[channel];
      if(!image)continue;
      const map=channel==='map'&&mips?
        new T.CompressedTexture(mips,image.width,image.height,T.RGB_ETC2_Format):new T.Texture(image);
      if(map.isCompressedTexture)map.minFilter=T.LinearMipmapLinearFilter;
      map.colorSpace=['map','emissiveMap'].includes(channel)?T.SRGBColorSpace:T.NoColorSpace;
      map.wrapS=map.wrapT=T.RepeatWrapping;
      map.needsUpdate=true;
      m[channel]=map;
    }
    m.metalness=m.metalnessMap?1:0;
    m.roughness=m.roughnessMap?1:.6;
    m.emissive.set(m.emissiveMap?0xffffff:0);
    m.needsUpdate=true;
  }
  // Render graph outputs on the selected UVs without touching the live scene.
  // Clone once per dialog. Only the object transform changes while orbiting.
  subject(mesh,turn=35){
    if(mesh&&!this.sampleGeometry){
      const src=mesh.geometry;
      if(!src.attributes.uv||!src.index||src.index.count>90000)
        throw Error('Unwrap a static mesh before using the mesh preview.');
      mesh.updateWorldMatrix(true,false);
      const g=new T.BufferGeometry();
      g.setIndex(src.index.clone());
      for(const key of ['position','normal','uv','tangent']){
        if(src.attributes[key])g.setAttribute(key,src.attributes[key].clone());
      }
      g.applyMatrix4(mesh.matrixWorld);
      if(!g.attributes.normal)g.computeVertexNormals();
      g.computeBoundingSphere();
      const {center,radius}=g.boundingSphere;
      if(!(radius>1e-10&&Number.isFinite(radius)))throw Error('Mesh has no visible extent.');
      g.translate(-center.x,-center.y,-center.z);
      g.scale(1/radius,1/radius,1/radius);
      this.sampleGeometry=g;
    }
    this.ball.geometry=mesh?this.sampleGeometry:this.sphere;
    this.ball.rotation.set(mesh ? .32 : 0,mesh?turn*Math.PI/180:-Math.PI/2,0,'XYZ');
    if(this.onMesh===!!mesh)return;
    this.onMesh=!!mesh;
    for(const key of Object.keys(channels)){
      const map=this.ball.material[key];
      if(!map)continue;
      if(map.isCompressedTexture){
        // The preview-only ETC pyramid is preflipped during encoding.
        map.repeat.y=mesh?-1:1;
        map.offset.y=mesh?1:0;
      }else{
        map.flipY=!mesh;
        map.needsUpdate=true;
      }
    }
  }
  render(angle){
    const a=angle*Math.PI/180;
    this.light.position.set(Math.sin(a),.56,Math.cos(a));
    this.scene.environmentRotation.y=a;
    this.renderer.render(this.scene,this.camera);
    if(this.renderer.getContext().isContextLost())throw Error('Lighting preview context lost.');
  }
  dispose(){
    this.set({});
    this.back.material.map.dispose();
    this.back.material.dispose();
    this.back.geometry.dispose();
    this.env.dispose();
    this.ball.material.dispose();
    this.sphere.dispose();
    this.sampleGeometry?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
