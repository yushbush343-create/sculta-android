// Original deterministic binary glTF + ZIP packaging for static procedural meshes.
// Sources: Roblox general geometry specifications, studio importer, MeshScaleUnit:
// https://create.roblox.com/docs/art/modeling/specifications
// https://create.roblox.com/docs/studio/importer
// https://create.roblox.com/docs/reference/engine/enums/MeshScaleUnit
// Existing splitForStudio provides attribute-preserving triangle budget splits.
// glTF 2.0 binary container specification: https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
import {splitForStudio} from './pg-export.mjs';
import {crc32} from './surface-stream.mjs';
const encoder=new TextEncoder(), MAX_METADATA=1024*1024,MAX_PACKAGE=25*1024*1024;
const finite=Number.isFinite,plain=v=>v&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
function boundedJson(input,label){
  let count=0;
  const copy=(v,depth)=>{
    if(++count>100000||depth>24)throw Error(label+' exceeds metadata budget.');
    if(v===null||typeof v==='boolean'||finite(v))return v;
    if(typeof v==='string'){if(v.length>65536)throw Error(label+' exceeds metadata string budget.');return v;}
    if(Array.isArray(v))return v.map(x=>copy(x,depth+1));
    if(ArrayBuffer.isView(v)&&!(v instanceof DataView)){if(v.length>100000)throw Error(label+' exceeds metadata array budget.');return Array.from(v,x=>copy(x,depth+1));}
    if(!plain(v))throw Error('Invalid '+label+' metadata.');
    const output={};
    for(const k of Object.keys(v).sort()){if(k==='__proto__'||k==='constructor'||k==='prototype'||k.length>128)throw Error('Unsafe '+label+' metadata key.');output[k]=copy(v[k],depth+1);}
    return output;
  };
  const result=copy(input,0),data=encoder.encode(JSON.stringify(result));
  if(data.length>MAX_METADATA)throw Error(label+' exceeds metadata byte budget.');
  return{value:result,bytes:data};
}
function meshValidate(p){
 if(!(p?.positions instanceof Float32Array)||p.positions.length<9||p.positions.length%3||!p.positions.every(finite))throw Error('Invalid mesh positions.');
 if(!(p.indices instanceof Uint32Array)||!p.indices.length||p.indices.length%3||!p.indices.every(i=>i<p.positions.length/3))throw Error('Invalid mesh index.');
 for(const [key,size] of [['normals',3],['uv',2],['colors',3]])if(p[key]!==undefined&&(!(p[key] instanceof Float32Array)||p[key].length!==p.positions.length/3*size||!p[key].every(finite)))throw Error('Invalid mesh '+key+'.');
 if(p.colors?.some(v=>v<0||v>1))throw Error('Invalid vertex colors.');
}
function normalsAndTopology(p){
  const ns=new Float32Array(p.positions.length),edges=new Map(),canonical=new Map(),ids=[],q=p.positions;
  // Exact coincident positions are welded only for diagnostics, never emitted.
  for(let i=0;i<q.length;i+=3){const key=q[i]+','+q[i+1]+','+q[i+2];if(!canonical.has(key))canonical.set(key,canonical.size);ids.push(canonical.get(key));}
  let degenerateTriangles=0;
  for(let i=0;i<p.indices.length;i+=3){
    const a=p.indices[i],b=p.indices[i+1],c=p.indices[i+2];
    const x=q[b*3]-q[a*3],y=q[b*3+1]-q[a*3+1],z=q[b*3+2]-q[a*3+2],u=q[c*3]-q[a*3],v=q[c*3+1]-q[a*3+1],w=q[c*3+2]-q[a*3+2];
    const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u;
    if(Math.hypot(nx,ny,nz)<1e-12){degenerateTriangles++;continue;}
    for(const j of [a,b,c]){ns[j*3]+=nx;ns[j*3+1]+=ny;ns[j*3+2]+=nz;}
    for(const [l,r] of [[a,b],[b,c],[c,a]]){const x=ids[l],y=ids[r],key=x<y?x+':'+y:y+':'+x;const e=edges.get(key)??[0,0];e[0]++;e[1]+=x<y?1:-1;edges.set(key,e);}
  }
  let openEdges=0,nonmanifoldEdges=0,inconsistentEdges=0,approxNormals=0;
  for(const e of edges.values()){if(e[0]===1)openEdges++;else if(e[0]>2)nonmanifoldEdges++;else if(e[1]!==0)inconsistentEdges++;}
  const out=p.normals?.slice()??ns;
  for(let i=0;i<out.length;i+=3){const l=Math.hypot(out[i],out[i+1],out[i+2]);if(l>1e-15){out[i]/=l;out[i+1]/=l;out[i+2]/=l;}else{out[i]=0;out[i+1]=1;out[i+2]=0;approxNormals++;}}
  return{normals:out,openEdges,nonmanifoldEdges,inconsistentEdges,degenerateTriangles,approxNormals};
}
function glbWriter(parts){
  const json={asset:{version:'2.0',generator:'Sculta Gap 11'},scene:0,scenes:[{nodes:[]}],nodes:[],meshes:[],materials:[],accessors:[],bufferViews:[],buffers:[]};
  const chunks=[];let offset=0;
  function accessor(array,size,componentType,target,bounds){
    const data=new Uint8Array(array.length*4),dv=new DataView(data.buffer);
    for(let i=0;i<array.length;i++)componentType===5125?dv.setUint32(i*4,array[i],true):dv.setFloat32(i*4,array[i],true);
    const b=json.bufferViews.push({buffer:0,byteOffset:offset,byteLength:data.length,target})-1;chunks.push(data);offset+=data.length;
    return json.accessors.push({bufferView:b,componentType,count:array.length/size,type:size===1?'SCALAR':size===2?'VEC2':'VEC3',...(bounds??{})})-1;
  }
  const matKeys=new Map();
  for(const p of parts){
    const attr={POSITION:accessor(p.positions,3,5126,34962,p.bounds),NORMAL:accessor(p.normals,3,5126,34962)};
    if(p.uv)attr.TEXCOORD_0=accessor(p.uv,2,5126,34962);
    if(p.colors)attr.COLOR_0=accessor(p.colors,3,5126,34962);
    const indices=accessor(p.indices,1,5125,34963),key=JSON.stringify(p.material);
    if(!matKeys.has(key))matKeys.set(key,json.materials.push({name:p.material.name,pbrMetallicRoughness:{baseColorFactor:[...p.material.color,1],metallicFactor:p.material.metalness,roughnessFactor:p.material.roughness},doubleSided:p.openEdges>0})-1);
    const mesh=json.meshes.push({name:p.name,primitives:[{attributes:attr,indices,material:matKeys.get(key),mode:4}]})-1;
    json.scenes[0].nodes.push(json.nodes.push({name:p.name,mesh})-1);
  }
  json.buffers.push({byteLength:offset});let jt=encoder.encode(JSON.stringify(json)),jlen=(jt.length+3)&~3,total=12+8+jlen+8+offset;
  if(total>MAX_PACKAGE)throw Error('GLB exceeds package budget; split the graph into smaller chunks.');
  const out=new Uint8Array(total),dv=new DataView(out.buffer);
  dv.setUint32(0,0x46546c67,true);dv.setUint32(4,2,true);dv.setUint32(8,total,true);dv.setUint32(12,jlen,true);dv.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+jlen);out.set(jt,20);
  let at=20+jlen;dv.setUint32(at,offset,true);dv.setUint32(at+4,0x004e4942,true);at+=8;for(const data of chunks){out.set(data,at);at+=data.length;}
  return out;
}
function zip(files){
  let length=22;for(const [name,bytes] of Object.entries(files))length+=76+name.length*2+bytes.length;
  if(length>MAX_PACKAGE)throw Error('Package exceeds 25 MiB; export a smaller procedural graph.');
  const out=new Uint8Array(length),d=new DataView(out.buffer);let at=0;
  const u16=v=>{d.setUint16(at,v,true);at+=2;},u32=v=>{d.setUint32(at,v,true);at+=4;},write=v=>{out.set(v,at);at+=v.length;};
  const entries=Object.entries(files).map(([name,data])=>{
    const n=encoder.encode(name),checksum=crc32(data),start=at;
    u32(0x04034b50);u16(20);u16(0);u16(0);u16(0);u16(33);u32(checksum);u32(data.length);u32(data.length);u16(n.length);u16(0);write(n);write(data);
    return[n,data,checksum,start];
  });
  const cd=at;
  for(const [n,data,checksum,start] of entries){u32(0x02014b50);u16(20);u16(20);u16(0);u16(0);u16(0);u16(33);u32(checksum);u32(data.length);u32(data.length);u16(n.length);u16(0);u16(0);u16(0);u16(0);u32(0);u32(start);write(n);}
  const csize=at-cd;u32(0x06054b50);u16(0);u16(0);u16(entries.length);u16(entries.length);u32(csize);u32(cd);u16(0);
  return out;
}
const helper=`-- Optional, manually run in Studio's Command Bar after importing the GLB.
-- Select exactly one imported model or MeshPart. No asset upload or network.
local Selection = game:GetService("Selection")
local chosen = Selection:Get()
assert(#chosen == 1, "Select one imported model")
local selected = chosen[1]
assert(selected:IsA("Model") or selected:IsA("MeshPart"), "Select a model or MeshPart")
-- Explicit position (studs), keeping the imported orientation.
local targetPosition = Vector3.new(0, 0, 0)
local anchor = true -- Set false to preserve the imported Anchored settings.
local before = selected:GetPivot()
if anchor then
    if selected:IsA("MeshPart") then selected.Anchored = true end
    for _, item in ipairs(selected:GetDescendants()) do
        if item:IsA("MeshPart") then item.Anchored = true end
    end
end
selected:PivotTo(CFrame.new(targetPosition) * before.Rotation)
print("Placed " .. selected.Name .. "; verify collisions and scale in Studio.")
`;
export function createProceduralRobloxPackage(geometry,{name='Procedural',graph,studsPerUnit=1,maxTriangles=20000,includeHelper=true}={}){
  if(!geometry||!Array.isArray(geometry.parts)||!geometry.parts.length||geometry.parts.length>4096)throw Error('Empty or oversized procedural geometry.');
  if(!finite(studsPerUnit)||studsPerUnit<=0||studsPerUnit>10000)throw Error('Invalid studs per unit.');
  let count=0,vertices=0;for(const p of geometry.parts){meshValidate(p);count+=p.indices.length/3;vertices+=p.positions.length/3;if(count>1000000||vertices>500000)throw Error('Geometry exceeds export budget.');}
  const geo=splitForStudio(geometry,maxTriangles),parts=[],manifestParts=[],warnings=[];
  for(const [i,p] of geo.parts.entries()){
    const positions=Float32Array.from(p.positions,v=>v*studsPerUnit),bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
    for(let j=0;j<positions.length;j++){const k=j%3,v=positions[j];bounds.min[k]=Math.min(bounds.min[k],v);bounds.max[k]=Math.max(bounds.max[k],v);}
    if(!positions.every(finite)||bounds.max.some((v,k)=>v-bounds.min[k]>2048))throw Error('Mesh part exceeds 2048 stud size; split spatially or reduce scale.');
    const diagnostics=normalsAndTopology({...p,positions});const {normals,...topology}=diagnostics;
    const m=plain(p.material)?p.material:{},c=p.color??m.color??[.65,.69,.66];
    const color=Array.isArray(c)&&c.length===3&&c.every(v=>finite(v)&&v>=0&&v<=1)?c.slice():[.65,.69,.66];
    const label='Part_'+String(i+1).padStart(4,'0'),material={name:typeof p.material==='string'?p.material.slice(0,100):typeof m.name==='string'?m.name.slice(0,100):'Material',color,roughness:finite(m.roughness)?Math.max(0,Math.min(1,m.roughness)):.85,metalness:finite(m.metalness)?Math.max(0,Math.min(1,m.metalness)):0};
    parts.push({...p,name:label,positions,normals,bounds,material,...topology});
    manifestParts.push({name:label,originalName:String(p.name??material.name).slice(0,120),triangles:p.indices.length/3,vertices:p.positions.length/3,bounds,material,...topology});
    if(topology.openEdges||topology.nonmanifoldEdges||topology.inconsistentEdges||topology.degenerateTriangles)warnings.push(label+': geometry has border/non-manifold/winding/degenerate diagnostics; verify before Studio use.');
  }
  const glb=glbWriter(parts),metadata=boundedJson(geometry.metadata??{},'Geometry').value;
  const manifest={version:1,name:String(name).slice(0,100),format:'glb',studsPerUnit,importUnit:'Stud',coordinateSystem:'Sculta world: +Y up, X/Z horizontal; baked all geometry in shared coordinates; no per-part offsets required',verification:'Offline geometry/package checks only; Roblox Studio import not performed.',parts:manifestParts,geometryMetadata:metadata,warnings};
  const files={'Procedural.glb':glb,'Manifest.json':boundedJson(manifest,'Manifest').bytes,'README.txt':encoder.encode('Sculta procedural static mesh package. Unzip, open Studio Importer and import Procedural.glb as model (Stud units, preserve individual meshes; do not merge). Verify orientation, scale and materials. Graph.json is editable data for Sculta, not native Roblox nodes. Manifest identifies baked mesh parts, topology warnings and original placement metadata (source graph units; multiply positions by studsPerUnit for Studio). Open terrain, roads, foliage and split mesh surfaces may require collision proxy geometry or mesh closure. No asset IDs are created and no upload occurs. Optional PlaceImported.luau is for manual Command Bar execution after selecting an imported model. Studio import/runtime is not verified.\n')};
  if(graph!==undefined)files['Graph.json']=boundedJson(graph,'Graph').bytes;
  if(includeHelper)files['PlaceImported.luau']=encoder.encode(helper);
  return{bytes:zip(files),manifest,glb};
}
