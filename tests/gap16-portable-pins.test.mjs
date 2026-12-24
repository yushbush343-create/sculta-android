import test from 'node:test';import assert from 'node:assert/strict';
import {createProjectBundle,readProjectBundle,diffBundle,sha256} from '../app/src/main/assets/js/gap16-storage.mjs';
import {createProject,serializeProject,packProject} from '../app/src/main/assets/js/project-core.mjs';
const bytes=id=>new TextEncoder().encode(serializeProject(createProject({name:id,script:'box(1,1,1)'},{id})));
const pin=async (projectId)=>{const value=bytes(projectId);return {projectId,bytes:value,sha256:await sha256(value),bundle:false};};
test('typed portable external project pins deduplicate and survive exact round-trip alongside legacy source assets',async()=>{
 const p=await pin('source-project'),project=bytes('host-project');
 const out=await readProjectBundle(await createProjectBundle(project,{pins:[p,p],assets:[{label:'mesh.obj',bytes:new Uint8Array([1,2,3])}]}));
 assert.equal(out.assets.length,1);assert.equal(out.pins.length,1);assert.deepEqual(out.pins[0],p);assert.equal(out.projectId,'host-project');
 const v1=await readProjectBundle(await createProjectBundle(project,{assets:[]}));assert.deepEqual(v1.pins,[]);
 assert.deepEqual(diffBundle(v1,out).addedPins,[p.sha256]);
});
test('pin integrity and type validation rejects mislabeled or self-recursive project bytes',async()=>{
 const p=await pin('source-project'),host=bytes('host-project');
 await assert.rejects(createProjectBundle(host,{pins:[{...p,sha256:'f'.repeat(64)}]}),/checksum|hash/i);
 await assert.rejects(createProjectBundle(host,{pins:[{...p,projectId:'fake'}]}),/identity/i);
 await assert.rejects(createProjectBundle(host,{pins:[await pin('host-project')]}),/self|cycle/i);
 const nested=await createProjectBundle(bytes('middle-project'),{pins:[p]}),q={projectId:'middle-project',bundle:true,sha256:await sha256(nested),bytes:nested};
 await assert.rejects(createProjectBundle(host,{pins:[q]}),/recursive/i);
});
test('portable pin manifest and payload corruption rejected before project unpack',async()=>{
 const p=await pin('source-project'),host=bytes('host-project');
 const out=await createProjectBundle(host,{pins:[p]});
 out[out.length-1]^=1;
 await assert.rejects(readProjectBundle(out),/checksum/i);
});
