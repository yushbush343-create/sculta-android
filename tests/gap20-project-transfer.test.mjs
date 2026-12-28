import test from 'node:test';
import assert from 'node:assert/strict';
import {sendProject} from '../app/src/main/assets/js/project-transfer.mjs';

test('retry sends only remaining bytes after a lost bridge acknowledgement', async()=>{
  const bytes = new Uint8Array(600000).fill(31);
  let lost = true, id, saved = false;
  const chunks = [];
  const bridge = {
    startProject(hash,length){
      assert.equal(length,bytes.length);
      id ??= hash;
      assert.equal(hash,id);
      return chunks.reduce((sum,b)=>sum+b.length,0);
    },
    addProject(hash,offset,text){
      assert.equal(hash,id);
      assert.equal(offset,chunks.length*262144);
      chunks.push(Buffer.from(text,'base64'));
      if(lost){lost=false;throw Error('connection lost')}
      return true;
    },
    finishProject(hash,name,mime){
      assert.equal(hash,id);
      assert.equal(name,'a.scultaproject');
      assert.equal(mime,'application/octet-stream');
      return saved=true;
    }
  };
  const run=()=>sendProject(bridge,'a.scultaproject','application/octet-stream',bytes);
  await run();
  assert.equal(saved,true);
  assert.deepEqual(new Uint8Array(Buffer.concat(chunks)),bytes);
});

test('persistent interruption never opens the file picker',async()=>{
  let attempts=0;
  await assert.rejects(sendProject({
    startProject(){attempts++;return 0},
    addProject(){return false},
    finishProject(){assert.fail('unverified bytes')}
  },'b.scultaproject','application/octet-stream',Uint8Array.of(1)),/interrupted/);
  assert.equal(attempts,2);
});
