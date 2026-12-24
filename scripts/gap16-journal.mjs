// Local optional durable protocol journal. One host owns a private directory.
// Never place it beneath web assets or publish it: owner capabilities are secrets.
import {open,readFile,mkdir,lstat,rm,realpath} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
const MAX_JOURNAL=192*1024*1024,MAX_ROW=2*1024*1024;
const digest=text=>createHash('sha256').update(text).digest('hex');
export async function openSyncJournal(directory,{assetRoot}={}){
 const requested=resolve(directory);
 if(assetRoot&&(requested===assetRoot||requested.startsWith(assetRoot+sep)))throw Error('Private sync journal must be outside web assets.');
 await mkdir(requested,{recursive:true,mode:0o700});
 const info=await lstat(requested),path=await realpath(requested);
 if(assetRoot&&(path===assetRoot||path.startsWith(assetRoot+sep)))throw Error('Private sync journal must be outside web assets.');if(!info.isDirectory()||info.isSymbolicLink()||info.mode&0o077)throw Error('Sync journal requires a private directory (0700).');
 const lock=join(path,'host.lock');
 // A crash leaves its lock. Refuse live owner, reclaim only if PID does not exist.
 try{
   const old=await lstat(lock);if(!old.isFile()||old.isSymbolicLink()||old.mode&0o077)throw Error('Unsafe journal lock.');
   const pid=Number(await readFile(lock,'utf8'));
   if(!Number.isSafeInteger(pid)||pid<1)throw Error('Invalid journal lock.');
   try{process.kill(pid,0);throw Error('Sync journal already has a live host.');}
   catch(error){if(error.code!=='ESRCH')throw error;}
   await rm(lock);
 }catch(error){if(error.code!=='ENOENT')throw error;}
 const lockFile=await open(lock,'wx',0o600);await lockFile.writeFile(String(process.pid));await lockFile.sync();await lockFile.close();
 const filename=join(path,'authority.ndjson');
 let handle;
 try{
   let info;try{info=await lstat(filename);}catch(error){if(error.code!=='ENOENT')throw error;}
   if(info&&(!info.isFile()||info.isSymbolicLink()||info.mode&0o077||info.size>MAX_JOURNAL))throw Error('Invalid or oversized private sync journal.');
   handle=await open(filename,'a+',0o600);const bytes=await handle.readFile();
   const end=bytes.lastIndexOf(10)+1;
   // Drop only a torn, unacknowledged trailing record, not malformed complete lines.
   if(end!==bytes.length){await handle.truncate(end);await handle.sync();}
   const rows=[],text=bytes.subarray(0,end).toString('utf8');let prev='0'.repeat(64),size=end;
   for(const line of text.split('\n').slice(0,-1)){
    if(!line)throw Error('Invalid empty sync journal record.');
    const row=JSON.parse(line);
    const body=JSON.stringify(row.body);
    if(line.length>MAX_ROW||row.prev!==prev||row.hash!==digest(prev+body))throw Error('Sync journal checksum or chain mismatch.');
    rows.push(row.body);prev=row.hash;
   }
   async function append(body){
    const content=JSON.stringify(body),hash=digest(prev+content),line=JSON.stringify({prev,hash,body})+'\n';
    if(Buffer.byteLength(line)>MAX_ROW||size+Buffer.byteLength(line)>MAX_JOURNAL)throw Error('Sync journal storage budget exhausted.');
    await handle.writeFile(line);await handle.sync();size+=Buffer.byteLength(line);prev=hash;
   }
   let adminToken;
   if(rows.length){if(rows[0]?.type!=='genesis'||typeof rows[0].adminToken!=='string')throw Error('Invalid sync journal genesis.');adminToken=rows.shift().adminToken;}
   else{adminToken=randomUUID()+randomUUID();await append({type:'genesis',adminToken});}
   return {adminToken,rows,append,async close(){try{await handle.close();}finally{await rm(lock,{force:true});}}};
 }catch(error){await handle?.close();await rm(lock,{force:true});throw error;}
}
