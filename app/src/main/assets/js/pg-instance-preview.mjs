// Render the compact foliage packet without allocating baked vertex buffers.
// Tiles share each prototype mesh/material; object-level disposal must be combined
// with unique-prototype disposal. No authored data or scene state is mutated.
import {generateTree,generatePlant} from './pg-foliage.mjs';
const states=new WeakMap();
const MAX_GROUPS=256,MAX_OBJECTS=4096,MAX_INSTANCES=60000,MAX_TRIANGLES=1000000,MAX_VERTICES=500000,MAX_BYTES=64*1024*1024;
function verify(packet){
 if(!packet||!Array.isArray(packet.groups)||!packet.groups.length||packet.groups.length>MAX_GROUPS||
    !Number.isInteger(packet.placed)||packet.placed<1||packet.placed>20000)throw Error('Invalid foliage instance packet.');
 let count=0,triangles=0,vertices=0,bytes=0;
 const keys=new Set();
 for(const {key,prototype:p,matrices} of packet.groups){
   if(typeof key!=='string'||key.length>128||keys.has(key))throw Error('Invalid instance prototype identity.');
   keys.add(key);
   if(!(p?.positions instanceof Float32Array)||!(p.indices instanceof Uint32Array)||!(p.uv instanceof Float32Array)||
      p.positions.length<9||p.positions.length%3||p.indices.length<3||p.indices.length%3||p.uv.length!==p.positions.length/3*2||
      !p.positions.every(Number.isFinite)||!p.uv.every(Number.isFinite)||!p.indices.every(i=>i<p.positions.length/3)||
      !Array.isArray(p.color)||p.color.length!==3||p.color.some(x=>!Number.isFinite(x)||x<0||x>1)||
      !(matrices instanceof Float32Array)||!matrices.length||matrices.length%16||!matrices.every(Number.isFinite))throw Error('Invalid instance prototype.');
   const n=matrices.length/16;
   // The generator emits proper affine positive-scale matrices. Require no
   // perspective, negative determinant or collapsed scale before building a mesh.
   for(let i=0;i<matrices.length;i+=16){
     const m=matrices.subarray(i,i+16);
     if(m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1||
        m[0]*(m[5]*m[10]-m[9]*m[6])-m[4]*(m[1]*m[10]-m[9]*m[2])+m[8]*(m[1]*m[6]-m[5]*m[2])<=1e-8)throw Error('Invalid instance transform.');
   }
   count+=n;triangles+=n*p.indices.length/3;vertices+=n*p.positions.length/3;
   bytes+=p.positions.byteLength+p.indices.byteLength+p.uv.byteLength+matrices.byteLength;
   if(count>MAX_INSTANCES||triangles>MAX_TRIANGLES||vertices>MAX_VERTICES||bytes>MAX_BYTES)throw Error('Instance display budget exceeded.');
 }
 return {instanceCount:count,triangles,vertices,bytes};
}
export function instancesToGroup(THREE,packet,{name='Procedural foliage preview',graph,tileSize=24}={}){
 const stats=verify(packet);
 if(!Number.isFinite(tileSize)||tileSize<2||tileSize>256)throw Error('Invalid foliage preview tile size.');
 const group=new THREE.Group();group.name=name;
 const geometrySet=new Set(),materialSet=new Set(),textures=new Set(),records=[],modelCache=new Map(),billboardCatalog=new Map(),uniforms={time:{value:0},strength:{value:0}};
 try{
   for(const {key,prototype:p,matrices,recipe} of packet.groups){
     const geometry=makeGeometry(THREE,p);geometrySet.add(geometry);
     const material=new THREE.MeshStandardMaterial({color:new THREE.Color().setRGB(...p.color),roughness:.85,metalness:0});materialSet.add(material);
     const lodGeometries=new Map([[packet.lod,geometry]]);if(p.material!=='roots')addWind(material,uniforms);
     const tiles=new Map();
     for(let i=0;i<matrices.length;i+=16){
       const tile=Math.floor(matrices[i+12]/tileSize)+':'+Math.floor(matrices[i+14]/tileSize);
       if(!tiles.has(tile))tiles.set(tile,[]);
       tiles.get(tile).push(i);
     }
     for(const [tile,offsets] of tiles){
       if(group.children.length>=MAX_OBJECTS)throw Error('Too many foliage preview tiles; increase tile size.');
       const object=new THREE.InstancedMesh(geometry,material,offsets.length);object.name=(key+':'+tile).slice(0,120);
       object.castShadow=true;object.receiveShadow=true;
       const m=new THREE.Matrix4();
       offsets.forEach((offset,i)=>object.setMatrixAt(i,m.fromArray(matrices,offset)));
       object.instanceMatrix.needsUpdate=true;expandBounds(object);
       group.add(object);
       const record={object,recipe,material:p.material,lodGeometries,tier:packet.lod,baseLod:packet.lod,center:object.boundingSphere.center.clone()};
       records.push(record);
       const typeKey=key.slice(0,key.lastIndexOf(':'));
       let item=billboardCatalog.get(typeKey);
       if(!item){item={parts:[],tiles:new Map()};billboardCatalog.set(typeKey,item);}
       if(!item.parts.includes(p))item.parts.push(p);
       let bundle=item.tiles.get(tile);
       if(!bundle){bundle={records:[],matrices,offsets,active:false,center:record.center.clone(),card:null};item.tiles.set(tile,bundle);}
       // All prototype materials must have identical placement sequences.
       if(bundle.offsets.length!==offsets.length||bundle.offsets.some((offset,i)=>{
          const source=offsets[i];for(let j=0;j<16;j++)if(bundle.matrices[offset+j]!==matrices[source+j])return true;return false;
       }))bundle.invalid=true;
       bundle.records.push(record);record.billboard=bundle;
     }
   }
   states.set(group,{THREE,geometrySet,materialSet,textures,records,modelCache,billboardCatalog,uniforms,stats,position:new THREE.Vector3(),matrix:new THREE.Matrix4(),extraVertices:0,billboardBytes:0,billboardObjects:0});
   group.userData.scultaProcedural={version:1,...(graph?{graph:structuredClone(graph)}:{}),...stats,instancePreview:true};
   return group;
 }catch(error){
   for(const object of group.children)object.dispose();
   for(const resource of geometrySet)resource.dispose();
   for(const resource of materialSet)resource.dispose();
   group.clear();
   throw error;
 }
}
export function disposeInstanceGroup(group){
 if(!group)return;
 const state=states.get(group);const resources=new Set(state?[...state.geometrySet,...state.materialSet,...state.textures]:[]);
 states.delete(group);group.removeFromParent();
 group.traverse(o=>{
   if(o.isInstancedMesh)o.dispose();
   if(o.geometry)resources.add(o.geometry);
   for(const m of Array.isArray(o.material)?o.material:[o.material])if(m)resources.add(m);
 });
 for(const r of resources)r.dispose();
 group.clear();
}

function makeGeometry(THREE,p){
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.BufferAttribute(p.positions,3));
 g.setAttribute('uv',new THREE.BufferAttribute(p.uv,2));g.setIndex(new THREE.BufferAttribute(p.indices,1));
 g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();return g;
}
function expandBounds(object){
 object.computeBoundingBox();object.computeBoundingSphere();
 // Maximum local wind translation 0.30; instance scale <= 5.
 object.boundingBox.expandByScalar(1.5);object.boundingSphere.radius+=1.5;
}
function addWind(material,u){
 material.onBeforeCompile=shader=>{
   shader.uniforms.pgWindTime=u.time;shader.uniforms.pgWindStrength=u.strength;
   shader.vertexShader='uniform float pgWindTime; uniform float pgWindStrength;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
    #ifdef USE_INSTANCING
    // Uniform root-fixed local bend; shared phase for all parts of an instance.
    float heightFactor = min(1.0, max(0.0, transformed.y * 0.20));
    float phase = instanceMatrix[3].x * 0.19 + instanceMatrix[3].z * 0.27;
    transformed.x += 0.22 * pgWindStrength * heightFactor * heightFactor * sin(pgWindTime * 1.85 + phase);
    transformed.z += 0.12 * pgWindStrength * heightFactor * heightFactor * cos(pgWindTime * 1.33 + phase);
    #endif`);
 };
 material.customProgramCacheKey=()=> 'sculta-foliage-wind-v1';
}
function alternate(state,r,lod){
 if(r.lodGeometries.has(lod))return r.lodGeometries.get(lod);
 const recipe=r.recipe;
 if(!recipe||typeof recipe.species!=='string'||!Number.isInteger(recipe.seed))return null;
 const key=JSON.stringify([recipe.species,recipe.seed,recipe.branches,recipe.depth,recipe.season,lod]);
 let model=state.modelCache.get(key);
 if(!model){
   const params={species:recipe.species,branches:recipe.branches,depth:recipe.depth,season:recipe.season,lod};
   model=['oak','pine','willow','dead'].includes(recipe.species)?generateTree(params,recipe.seed):generatePlant(params,recipe.seed);
   // Bound transient CPU generation and retained lower-detail buffers. Budget
   // failure keeps original geometry, rather than disappearing instances.
   const vertices=model.parts.reduce((n,p)=>n+p.positions.length/3,0);
   if(state.extraVertices+vertices>250000)return null;
   state.modelCache.set(key,model);state.extraVertices+=vertices;
 }
 const part=model.parts.find(p=>p.material===r.material);
 if(!part)return null;
 const g=makeGeometry(state.THREE,part);state.geometrySet.add(g);r.lodGeometries.set(lod,g);return g;
}
// Composite original geometry into a vertically oriented impostor. A bounded
// depth buffer prevents rear bark/foliage appearing over the visible silhouette.
function rasterBillboard(THREE,parts,size=96){
 let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
 for(const p of parts)for(let i=0;i<p.positions.length;i+=3){
   const x=p.positions[i],y=p.positions[i+1],z=p.positions[i+2],radius=Math.hypot(x,z);
   minX=Math.min(minX,-radius);maxX=Math.max(maxX,radius);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
 }
 const width=Math.max(.02,maxX-minX)*1.1,height=Math.max(.02,maxY-minY)*1.1,cy=(minY+maxY)*.5;
 const rgba=new Uint8Array(size*size*4),depth=new Float32Array(size*size);depth.fill(-Infinity);
 const pixel=(x,y)=>[(x/width+.5)*(size-1),((y-cy)/height+.5)*(size-1)];
 const edge=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const encode=n=>Math.round(255*Math.min(1,Math.max(0,n))**(1/2.2));
 for(const p of parts){
   const v=p.positions,ix=p.indices;
   for(let t=0;t<ix.length;t+=3){
     const a=ix[t]*3,b=ix[t+1]*3,c=ix[t+2]*3,x0=pixel(v[a],v[a+1]),x1=pixel(v[b],v[b+1]),x2=pixel(v[c],v[c+1]);
     const area=edge(x0,x1,x2);if(Math.abs(area)<1e-8)continue;
     const ux=v[b]-v[a],uy=v[b+1]-v[a+1],uz=v[b+2]-v[a+2],vx=v[c]-v[a],vy=v[c+1]-v[a+1],vz=v[c+2]-v[a+2],
       nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,len=Math.hypot(nx,ny,nz)||1;
     const shade=.60+.40*Math.max(0,(-nx*.35+ny*.70+nz*.62)/len);
     const color=p.color.map(ch=>encode(ch*shade));
     const minPX=Math.max(0,Math.floor(Math.min(x0[0],x1[0],x2[0]))),maxPX=Math.min(size-1,Math.ceil(Math.max(x0[0],x1[0],x2[0]))),
       minPY=Math.max(0,Math.floor(Math.min(x0[1],x1[1],x2[1]))),maxPY=Math.min(size-1,Math.ceil(Math.max(x0[1],x1[1],x2[1])));
     for(let y=minPY;y<=maxPY;y++)for(let x=minPX;x<=maxPX;x++){
       const point=[x+.5,y+.5],u=edge(x1,x2,point)/area,w=edge(x0,x1,point)/area,k=1-u-w;
       if(Math.min(u,w,k)<-1e-4)continue;
       const z=u*v[a+2]+k*v[b+2]+w*v[c+2],i=y*size+x;
       if(z<depth[i])continue;
       depth[i]=z;rgba.set([...color,255],i*4);
     }
   }
 }
 if(!rgba.some((a,i)=>i%4===3&&a>0))return null;
 const texture=new THREE.DataTexture(rgba,size,size,THREE.RGBAFormat);
 texture.colorSpace=THREE.SRGBColorSpace;texture.magFilter=THREE.LinearFilter;texture.minFilter=THREE.LinearFilter;texture.needsUpdate=true;
 const geometry=new THREE.PlaneGeometry(width,height);geometry.translate(0,cy,0);geometry.computeBoundingBox();geometry.computeBoundingSphere();
 const material=new THREE.MeshBasicMaterial({map:texture,alphaTest:.28,side:THREE.DoubleSide,transparent:false});
 return {texture,geometry,material,bytes:rgba.byteLength};
}
function billboardAsset(state,item){
 if(item.asset!==undefined)return item.asset;
 if(state.billboardBytes>=4*1024*1024||item.parts.reduce((n,p)=>n+p.indices.length/3,0)>30000){item.asset=null;return null;}
 const asset=rasterBillboard(state.THREE,item.parts);item.asset=asset;
 if(asset){state.billboardBytes+=asset.bytes;state.textures.add(asset.texture);state.geometrySet.add(asset.geometry);state.materialSet.add(asset.material);}
 return item.asset;
}
function setBillboard(state,group,item,bundle,enabled){
 if(enabled&&bundle.invalid)return false;
 if(enabled&&!bundle.card){
   if(state.billboardObjects>=1024)return false;
   const asset=billboardAsset(state,item);if(!asset)return false;
   bundle.card=new state.THREE.InstancedMesh(asset.geometry,asset.material,bundle.offsets.length);
   bundle.card.name='Foliage billboard';bundle.card.userData.pgBillboard=true;bundle.card.castShadow=false;bundle.card.receiveShadow=false;
   group.add(bundle.card);state.billboardObjects++;
 }
 if(!bundle.card)return false;
 const wasActive=bundle.active;
 bundle.active=enabled;
 bundle.card.visible=enabled;
 for(const r of bundle.records)r.object.visible=!enabled;
 if(enabled){
   const m=state.matrix,camera=state.position;
   if(wasActive&&bundle.lastCamera&&bundle.lastCamera.distanceToSquared(camera)<.0001)return true;
   if(bundle.lastCamera)bundle.lastCamera.copy(camera);else bundle.lastCamera=camera.clone();
   for(let i=0;i<bundle.offsets.length;i++){
     const offset=bundle.offsets[i],raw=bundle.matrices,scale=raw[offset+5],x=raw[offset+12],y=raw[offset+13],z=raw[offset+14],
       yaw=Math.atan2(camera.x-x,camera.z-z),cos=Math.cos(yaw)*scale,sin=Math.sin(yaw)*scale;
     m.set(cos,0,sin,x,0,scale,0,y,-sin,0,cos,z,0,0,0,1);bundle.card.setMatrixAt(i,m);
   }
   bundle.card.instanceMatrix.needsUpdate=true;bundle.card.computeBoundingBox();bundle.card.computeBoundingSphere();
 }
 return enabled;
}
// Camera distance is in the same coordinates as the scene. LOD is preview-only;
// bake uses the untouched authored packet. Hysteresis avoids repeated geometry
// switching; generate/cache a lower prototype once per seed/material/tier.
export function updateInstancePreview(group,camera,time=0,{lod=false,wind=0,near=12,far=35,billboardDistance=far*3}={}){
 const state=states.get(group);if(!state)return null;
 wind=Number.isFinite(wind)?Math.max(0,Math.min(1,wind)):0;
 state.uniforms.strength.value=wind;state.uniforms.time.value=Number.isFinite(time)?time%600:0;
 if(!Number.isFinite(near)||!Number.isFinite(far)||near<=0||far<=near)throw Error('Invalid preview LOD distances.');
 if(!Number.isFinite(billboardDistance)||billboardDistance<=far)throw Error('Invalid billboard distance.');
 camera.getWorldPosition(state.position);group.worldToLocal(state.position);
 let switched=0,drawTriangles=0,billboardPlants=0;
 for(const item of state.billboardCatalog.values())for(const bundle of item.tiles.values()){
   const enabled=lod&&bundle.center.distanceTo(state.position)>billboardDistance*(bundle.active?.92:1.08);
   if(setBillboard(state,group,item,bundle,enabled)){billboardPlants+=bundle.card.count;drawTriangles+=2*bundle.card.count;}
 }

 for(const r of state.records){
   if(r.billboard.active)continue;
   const distance=r.center.distanceTo(state.position);
   let desired=r.baseLod;
   if(lod){
     const hysteresis=.08;
     const cutoff=(d,t)=>d*(r.tier>=t?1-hysteresis:1+hysteresis);
     if(distance>cutoff(far,2))desired=Math.max(desired,2);
     else if(distance>cutoff(near,1))desired=Math.max(desired,1);
   }
   if(desired!==r.tier){
     const g=alternate(state,r,desired);
     if(g){r.object.geometry=g;r.tier=desired;expandBounds(r.object);switched++;}
   }
   drawTriangles+=r.object.geometry.index.count/3*r.object.count;
 }
 return {switched,drawTriangles,instanceCount:state.stats.instanceCount,billboardPlants};
}
