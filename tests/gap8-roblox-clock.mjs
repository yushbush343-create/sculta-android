// Optional independent execution of actual generated Luau with a deterministic, mocked scheduler.
// LUAU=/path/to/luau node tests/gap8-roblox-clock.mjs
import {exportRoblox} from '../app/src/main/assets/js/vfx-roblox.mjs';
import {createSimulation} from '../app/src/main/assets/js/vfx-sim.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const folder=await mkdtemp(join(tmpdir(),'sculta-luau-'));
const pre=`
local now=0
local queue={}
local births={}
local dt=1/60
local task={}
function task.wait(sec) coroutine.yield(sec or dt) end
function task.spawn(fn) table.insert(queue,{co=coroutine.create(fn),at=now}) end
local os={clock=function() return now end}
local workspace={}
local function newType() return {new=function(...) return setmetatable({}, {__mul=function()return {}end}) end} end
local CFrame=newType()
local Vector3=newType()
local Vector2=newType()
local Color3=newType()
local NumberRange=newType()
local NumberSequence=newType()
local ColorSequence=newType()
local NumberSequenceKeypoint=newType()
local ColorSequenceKeypoint=newType()
local Enum=setmetatable({}, {__index=function()return {}end})
local Instance={}
function Instance.new(class)
 return {Emit=function(self,count) table.insert(births,{name=self.Name,time=now,count=count}) end,Destroy=function(self) self.Parent=nil end}
end
local function generated()
`;
const post=`
end
local effect=generated()
local handle=effect.new(workspace,CFrame.new())
handle:play()
while #queue>0 do
 table.sort(queue,function(a,b) return a.at<b.at end)
 local item=table.remove(queue,1)
 if item.at>=4.2 then break end
 now=item.at
 local ok,wait=coroutine.resume(item.co)
 if not ok then error(wait) end
 if coroutine.status(item.co)~="dead" then
  item.at=now+math.max(dt,math.ceil((wait or dt)/dt-1e-8)*dt)
  table.insert(queue,item)
 end
end
for _,b in ipairs(births) do print(b.name,math.round(b.time*60)/60,b.count) end
`;
try { for(const loop of [false,true]){
 const asset={id:'timing',duration:1,loop,emitters:[{id:'early',loop:true,duration:.5,spawn:{rate:0,bursts:[{time:0,count:1}]}},{id:'late',loop:false,duration:.5,delay:1.5,spawn:{rate:0,bursts:[{time:0,count:1}]}}]};
 const file=join(folder,'timing-'+loop+'.luau');
 await writeFile(file,pre+exportRoblox(asset).script+post);
 const actual=execFileSync(process.env.LUAU??'luau',[file],{encoding:'utf8'}).trim().split('\n').map(line=>{
  const [id,time,count]=line.split('\t'); return [id,Math.round(Number(time)*60),Number(count)];
 });
 const expected=[],sim=createSimulation(asset);
 for(let i=0;i<252;i++){sim.step(1/60);for(const e of sim.drainEvents()) if(e.type==='birth') expected.push([e.emitter,Math.round(e.time*60),1]);}
 sim.dispose();
 const order=(a,b)=>a[1]-b[1]||a[0].localeCompare(b[0]);
 assert.deepEqual(actual.sort(order),expected.sort(order));
 console.log('actual generated Luau vs CPU births:',loop?'loop':'one-shot',actual.length);
}} finally { await rm(folder,{recursive:true,force:true}); }
