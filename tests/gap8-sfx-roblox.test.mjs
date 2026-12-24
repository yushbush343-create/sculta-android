import test from 'node:test';
import assert from 'node:assert/strict';
import {mapToRoblox,exportRoblox,packVfx,unpackVfx} from '../app/src/main/assets/js/vfx-roblox.mjs';
import {bundle} from '../app/src/main/assets/js/surface-roblox.mjs';
import {bakeRobloxPackage} from '../app/src/main/assets/js/vfx-bake.mjs';

const asset={id:'sfx',duration:1,loop:false,emitters:[],sfx:[
{id:'two',sound:'impact',time:.25,gain:.7,pitch:1.2,enabled:true},
{id:'one',sound:'impact',time:0,gain:1,pitch:1,enabled:true},
{id:'disabled',sound:'rain',time:.4,gain:.5,pitch:1,enabled:false},
{id:'end',sound:'wind',time:.999,gain:.4,pitch:.8,enabled:true}]};
test('SFX export maps sorted enabled cues, unique sound files and honest upload limitation',()=>{
 const m=mapToRoblox(asset);
 assert.deepEqual(m.sounds,[{key:'impact',file:'AudioA.wav'},{key:'wind',file:'AudioB.wav'}]);
 assert.deepEqual(m.sfx.map(c=>[c.time,c.sound,c.gain,c.pitch]),[[0,'impact',1,1],[.25,'impact',.7,1.2],[59/60,'wind',.4,.8]]);
 const e=exportRoblox(asset);assert.equal(e.report.studioChecked,false);
 assert.ok(e.report.losses.some(l=>l.feature==='sfx'&&l.detail.includes('upload')));
 assert.match(e.script,/\["impact"\] = "", -- AudioA.wav/);
 assert.ok(!e.script.includes('rbxassetid://123'));
 assert.match(e.script,/\:Play\(\)/);assert.match(e.script,/\:Stop\(\)/);
 assert.equal(unpackVfx(packVfx(asset)).sfx.length,4);
});
test('default surface ZIP stays restricted; opted-in VFX WAV entries are bounded',()=>{
 const bytes=new Uint8Array([1,2,3]);
 assert.throws(()=>bundle({'AudioA.wav':bytes}),/name/);
 assert.ok(bundle({'AudioA.wav':bytes},10000,{audio:true}).length>bytes.length);
 assert.throws(()=>bundle({'../Audio.wav':bytes},10000,{audio:true}),/name/);
 assert.throws(()=>bundle({'AudioA.wav':bytes},1,{audio:true}),/limit/);
});
const entries=zip=>{
 const out={}; const v=new DataView(zip.buffer,zip.byteOffset,zip.byteLength);
 for(let p=0;v.getUint32(p,true)===0x04034b50;){
  const size=v.getUint32(p+18,true),n=v.getUint16(p+26,true),e=v.getUint16(p+28,true),at=p+30+n+e;
  const name=new TextDecoder().decode(zip.subarray(p+30,p+30+n));out[name]=zip.subarray(at,at+size);p=at+size;
 }
 return out;
};
test('audio-only ZIP contains deterministic playable PCM WAV once per sound, plus cue manifest',async()=>{
 const a={...asset,volumes:[],materials:[]}, result=await bakeRobloxPackage({asset:a});
 const files=entries(result.bytes), text=name=>new TextDecoder().decode(files[name]);
 assert.deepEqual(Object.keys(files).filter(n=>n.endsWith('.wav')).sort(),['AudioA.wav','AudioB.wav']);
 for(const file of ['AudioA.wav','AudioB.wav']){
  const wav=files[file],v=new DataView(wav.buffer,wav.byteOffset,wav.byteLength);
  assert.equal(new TextDecoder().decode(wav.subarray(0,4)),'RIFF');
  assert.equal(v.getUint32(24,true),22050);assert.equal(v.getUint16(34,true),16);assert.ok(wav.length>1000);
 }
 assert.match(text('README.txt'),/upload.*audio/i);
 const report=JSON.parse(text('Report.json'));assert.ok(report.losses.some(l=>l.feature==='sfx'));
 assert.deepEqual(entries((await bakeRobloxPackage({asset:a})).bytes)['AudioA.wav'],files['AudioA.wav']);
});

test('SFX loop timing and cleanup run in real Luau with a mocked Roblox scheduler', {skip:!process.env.LUAU && 'Set LUAU to standalone Luau interpreter'}, async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os'),{join}=await import('node:path'),{execFileSync}=await import('node:child_process');
 const folder=await mkdtemp(join(tmpdir(),'sculta-sfx-luau-'));
 const pre=`
local now=0
local queue={}
local plays={}
local stops=0
local dt=1/60
local task={}
function task.wait(sec) coroutine.yield(sec or dt) end
function task.spawn(fn) table.insert(queue,{co=coroutine.create(fn),at=now}) end
local os={clock=function() return now end}
local workspace={}
local function newType() return {new=function(...) return setmetatable({}, {__mul=function()return {}end}) end} end
local CFrame=newType()
local Vector3=newType()
local Instance={}
function Instance.new(class)
 return {
  Emit=function(self,count) end,
  Play=function(self) table.insert(plays,{name=self.Name,time=math.round(now*60),gain=self.Volume,pitch=self.PlaybackSpeed}) end,
  Stop=function(self) stops=stops+1 end,
  Destroy=function(self) self.Parent=nil end
 }
end
local function generated()
`;
 const post=`
end
local effect=generated()
local handle=effect.new(workspace,CFrame.new())
handle:play()
local function advance(untilAt)
 while #queue>0 do
  table.sort(queue,function(a,b)return a.at<b.at end)
  if queue[1].at>=untilAt then break end
  local item=table.remove(queue,1);now=item.at
  local ok,wait=coroutine.resume(item.co);if not ok then error(wait) end
  if coroutine.status(item.co)~="dead" then
   item.at=now+math.max(dt,math.ceil((wait or dt)/dt-1e-8)*dt)
   table.insert(queue,item)
  end
 end
end
advance(1.5);handle:stop();advance(3)
handle:destroy();advance(4)
for _,p in ipairs(plays) do print(p.name,p.time,p.gain,p.pitch) end
print("stops",stops)
print("destroyed",handle.root.Parent==nil)
`;
 try {
 const file=join(folder,'sfx.luau');
 const {script}=exportRoblox({...asset,loop:true});
 await writeFile(file,pre+script.replace('["impact"] = "", --','["impact"] = "123", --').replace('["wind"] = "", --','["wind"] = "rbxassetid://456", --')+post);
 const lines=execFileSync(process.env.LUAU,[file],{encoding:'utf8'}).trim().split('\n');
 const rows=lines.slice(0,-2).map(l=>l.split('\t'));
 assert.deepEqual(rows.map(r=>[r[0],Number(r[1])]),[['one',0],['two',15],['end',59],['one',60],['two',75]]);
 assert.deepEqual(rows[1].slice(2).map(Number),[.7,1.2]);
 assert.ok(Number(lines.at(-2).split('\t')[1])>=6);
 assert.equal(lines.at(-1),'destroyed\ttrue');
 } finally { await rm(folder,{recursive:true,force:true}); }
});
