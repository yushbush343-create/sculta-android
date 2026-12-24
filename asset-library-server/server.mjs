import {createServer} from 'node:http';
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,stat,open,truncate,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyRevision,isAssetId} from '../app/src/main/assets/js/asset-library-contract.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
const hashOK=h=>typeof h==='string'&&/^[0-9a-f]{64}$/.test(h);
const idOK=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,96}$/.test(s)&&!['__proto__','constructor','prototype'].includes(s);
const MAX_CHUNK=1024*1024, MAX_JSON=1024*1024, MAX_BLOB=64*1024*1024;
const error=(status,message)=>Object.assign(new Error(message),{status});
function requireOK(ok,status,message){if(!ok)throw error(status,message)}
const own=(o,k)=>Object.hasOwn(o,k)?o[k]:undefined;
async function body(req,limit){const chunks=[];let n=0;for await(const chunk of req){n+=chunk.length;requireOK(n<=limit,413,'request too large');chunks.push(chunk)}return Buffer.concat(chunks)}
async function json(req){try{return JSON.parse((await body(req,MAX_JSON)).toString('utf8'))}catch(e){if(e.status)throw e;throw error(400,'invalid JSON')}}
const safeState=()=>({version:1,assets:{},uploads:{},blobs:{},events:[],reports:{},provenUploads:{}});
export async function createAssetLibraryServer({root,accounts,port=0,uploadTtlMs=24*60*60*1000,now=Date.now}={}){
 requireOK(typeof root==='string'&&Array.isArray(accounts)&&accounts.length>0&&Number.isSafeInteger(uploadTtlMs)&&uploadTtlMs>0&&typeof now==='function',400,'root and accounts required');
 const users=new Map(),tokenDigests=new Set();
 for(const {id,token,quota=128*1024*1024,moderator=false} of accounts){requireOK(idOK(id)&&typeof token==='string'&&token.length>=32&&Number.isSafeInteger(quota)&&quota>=0&&!users.has(id)&&!tokenDigests.has(digest(token)),400,'invalid or duplicate account');tokenDigests.add(digest(token));users.set(id,{hash:Buffer.from(digest(token),'hex'),quota,moderator:moderator===true})}
 await mkdir(root,{recursive:true,mode:0o700});const data=join(root,'state.json'),blobsDir=join(root,'blobs'),uploadsDir=join(root,'uploads');await mkdir(blobsDir,{recursive:true,mode:0o700});await mkdir(uploadsDir,{recursive:true,mode:0o700});
 let state;
 try{state=JSON.parse(await readFile(data,'utf8'));requireOK(state.version===1,500,'unsupported stored state')}catch(e){if(e.code!=='ENOENT')throw e;state=safeState()}
 state.reports??={};state.provenUploads??={};for(const a of Object.values(state.assets))if(a.public&&!a.publicRevision)a.publicRevision=a.head;
 const blobPath=(owner,h)=>join(blobsDir,owner,h),uploadPath=id=>join(uploadsDir,id);
 // A crash may leave bytes beyond the last durable upload offset. Restore the committed prefix.
 for(const u of Object.values(state.uploads)){if(u.expiresAt&&u.expiresAt<=now()){delete state.uploads[u.id];await rm(uploadPath(u.id),{force:true});continue}const s=await stat(uploadPath(u.id)).catch(()=>null);if(s&&s.size>=u.offset){if(s.size>u.offset)await truncate(uploadPath(u.id),u.offset)}else if(u.offset>0)throw error(500,'upload storage corrupted')}
 async function persist(next=state){const file=join(root,'state.tmp');const fd=await open(file,'w',0o600);try{await fd.writeFile(JSON.stringify(next));await fd.sync()}finally{await fd.close()}await rename(file,data);const dir=await open(root,'r');try{await dir.sync()}finally{await dir.close()}state=next}
 await persist();
 const expire=async()=>{const expired=Object.values(state.uploads).filter(u=>u.expiresAt&&u.expiresAt<=now());if(!expired.length)return;for(const u of expired)delete state.uploads[u.id];await persist();for(const u of expired)await rm(uploadPath(u.id),{force:true})};
 const authentic=req=>{const token=/^Bearer ([^ ]{32,512})$/.exec(req.headers.authorization||'')?.[1];requireOK(token,401,'authentication required');const h=Buffer.from(digest(token),'hex');for(const [id,u] of users)if(timingSafeEqual(h,u.hash))return id;throw error(401,'authentication required')};
 const asset=(id)=>own(state.assets,id);
 const permitted=(a,actor,write=false)=>a&&(a.owner===actor||(!a.moderated&&(write?own(a.acl,actor)==='editor':own(a.acl,actor)||a.public)));
 const validLicense=m=>m?.license&&!['unknown','unspecified','unlicensed'].includes(m.license.toLowerCase());
 const availableRevision=(a,actor)=>a?.owner===actor||own(a?.acl??{},actor)?a?.head:a?.publicRevision;
 const readable=(a,actor,rev=availableRevision(a,actor),visited=new Set())=>{
  if(!permitted(a,actor)||!own(a.revisions,rev)||visited.size>=256)return false;
  if(a.owner!==actor&&!own(a.acl,actor)&&(!a.public||a.publicRevision!==rev||!validLicense(a.revisions[rev])))return false;
  const key=JSON.stringify([a.id,rev]);if(visited.has(key))return false;
  visited.add(key);const ok=a.revisions[rev].dependencies.every(d=>readable(asset(d.assetId),actor,d.revisionId,visited));visited.delete(key);return ok;
 };
 const readAsset=(id,actor,write=false)=>{const a=asset(id);requireOK(permitted(a,actor,write),404,'asset unavailable');return a};
 const used=owner=>Object.values(state.blobs).filter(b=>b.owner===owner).reduce((s,b)=>s+b.size,0)+Object.values(state.uploads).filter(u=>u.owner===owner).reduce((s,u)=>s+u.size,0);
 const blobKey=(owner,h)=>owner+':'+h;
 const findBlob=(owner,h)=>own(state.blobs,blobKey(owner,h));
 const proofKey=(actor,id,h)=>JSON.stringify([actor,id,h]);
 const knownBlob=(a,actor,h)=>a.owner===actor||Object.values(a.revisions).some(m=>readable(a,actor,m.revisionId)&&m.blobs.some(b=>b.hash===h))||own(state.provenUploads,proofKey(actor,a.id,h));

 const event=(a,type,extra={})=>state.events.push({seq:state.events.length+1,type,assetId:a.id,...extra});
 const send=(res,v,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(v))};
 const findUpload=(id,actor)=>{const u=own(state.uploads,id);requireOK(u&&u.actor===actor&&(!u.assetId||permitted(asset(u.assetId),actor,true)),404,'upload unavailable');return u};
 // Local reference server serializes writes and reads for consistent ACL/quota checks.
 let tail=Promise.resolve();
 const srv=createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:16384},(req,res)=>{const run=tail.then(async()=>{
  let before=structuredClone(state);
  try{await expire();before=structuredClone(state);
   const actor=authentic(req),url=new URL(req.url,'http://localhost'),p=url.pathname.split('/').filter(Boolean).map(x=>decodeURIComponent(x)),method=req.method;
   requireOK(p[0]==='v1'&&p.every(isAssetId),404,'unknown route');
   if(method==='GET'&&p[1]==='me'&&p.length===2)return send(res,{account:actor,moderator:users.get(actor).moderator});
   if(method==='POST'&&p[1]==='uploads'&&p.length===2){
    const {hash,size,assetId}=await json(req);requireOK(hashOK(hash)&&Number.isSafeInteger(size)&&size>=0&&size<=MAX_BLOB,400,'invalid blob descriptor');
    const owner=assetId?readAsset(assetId,actor,true).owner:actor;requireOK(users.has(owner),403,'asset owner unavailable');
    if(findBlob(owner,hash)&&(!assetId||knownBlob(asset(assetId),actor,hash))){requireOK(findBlob(owner,hash).size===size,409,'blob size mismatch');return send(res,{complete:true,offset:size})}
    requireOK(used(owner)+size<=users.get(owner).quota,413,'quota exceeded');
    requireOK(Object.values(state.uploads).filter(x=>x.actor===actor).length<64,429,'too many upload sessions');
    const id=randomUUID(),u={id,actor,owner,assetId:assetId||null,hash,size,offset:0,expiresAt:now()+uploadTtlMs};await writeFile(uploadPath(id),Buffer.alloc(0),{flag:'wx',mode:0o600});state.uploads[id]=u;await persist();return send(res,u,201)
   }
   if(p[1]==='uploads'&&p.length===3){const u=findUpload(p[2],actor);
    if(method==='GET')return send(res,{id:u.id,offset:u.offset,size:u.size});
    if(method==='DELETE'){delete state.uploads[u.id];await persist();await rm(uploadPath(u.id),{force:true});return send(res,{ok:true})}
    if(method==='PATCH'){
     const rawOffset=req.headers['upload-offset'];const offset=Number(rawOffset);requireOK(typeof rawOffset==='string'&&/^\d+$/.test(rawOffset)&&Number.isSafeInteger(offset)&&offset===u.offset,409,'upload offset mismatch');const bytes=await body(req,MAX_CHUNK);
     requireOK(bytes.length>0&&offset+bytes.length<=u.size,400,'invalid chunk length');requireOK(hashOK(req.headers['upload-checksum'])&&digest(bytes)===req.headers['upload-checksum'],422,'chunk checksum mismatch');
     const pos=await open(uploadPath(u.id),'r+');try{await pos.truncate(offset);let written=0;while(written<bytes.length){const r=await pos.write(bytes,written,bytes.length-written,offset+written);written+=r.bytesWritten;}await pos.sync()}finally{await pos.close()}
     u.offset+=bytes.length;u.expiresAt=now()+uploadTtlMs;await persist();return send(res,{offset:u.offset})
    }
    if(method==='POST'){
     requireOK(u.offset===u.size,409,'upload incomplete');const bytes=await readFile(uploadPath(u.id));requireOK(bytes.length===u.size&&digest(bytes)===u.hash,422,'blob checksum mismatch');
     const dirPath=join(blobsDir,u.owner);await mkdir(dirPath,{recursive:true,mode:0o700});const temp=join(dirPath,u.id+'.tmp');const fd=await open(temp,'w',0o600);try{await fd.writeFile(bytes);await fd.sync()}finally{await fd.close()}await rename(temp,blobPath(u.owner,u.hash));const dir=await open(dirPath,'r');try{await dir.sync()}finally{await dir.close()}
     if(u.assetId&&u.actor!==u.owner)state.provenUploads[proofKey(u.actor,u.assetId,u.hash)]=true;
     state.blobs[blobKey(u.owner,u.hash)]={owner:u.owner,hash:u.hash,size:u.size};delete state.uploads[u.id];await persist();await rm(uploadPath(u.id),{force:true});return send(res,{complete:true,hash:u.hash});
    }
   }
   if(p[1]==='reports'&&p.length===2&&method==='GET'){
    requireOK(users.get(actor).moderator,403,'moderator required');return send(res,{reports:Object.values(state.reports)});
   }
   if(p[1]==='reports'&&p.length===3&&method==='POST'){
    requireOK(users.get(actor).moderator,403,'moderator required');const report=own(state.reports,p[2]);requireOK(report,404,'report unavailable');const {action}=await json(req);requireOK(['hide','dismiss'].includes(action)&&report.status==='open',400,'invalid moderation action');
    report.status=action==='hide'?'hidden':'dismissed';report.decidedBy=actor;report.decidedAt=now();const a=asset(report.assetId);
    if(action==='hide'&&a){a.public=false;a.publicRevision=null;a.moderated=true;event(a,'visibility')}
    await persist();return send(res,{id:report.id,status:report.status});
   }
   if(p[1]==='discover'&&p.length===2&&method==='GET'){
    const query=(url.searchParams.get('query')||'').slice(0,120).toLowerCase();return send(res,{assets:Object.values(state.assets).filter(a=>a.public&&!a.deleted&&readable(a,actor,a.publicRevision)&&a.revisions[a.publicRevision]?.name.toLowerCase().includes(query)).slice(0,200).map(a=>({assetId:a.id,head:a.publicRevision,owner:a.owner,name:a.revisions[a.publicRevision].name,license:a.revisions[a.publicRevision].license,provenance:a.revisions[a.publicRevision].provenance,public:true}))});
   }
   if(p[1]==='assets'&&p.length===2&&method==='GET')return send(res,{assets:Object.values(state.assets).filter(a=>readable(a,actor)&&!a.deleted).map(a=>({assetId:a.id,head:availableRevision(a,actor),owner:a.owner,name:a.revisions[availableRevision(a,actor)].name,public:a.public}))});
   if(p[1]==='revisions'&&p.length===2&&method==='POST'){
    const raw=await json(req);let manifest;try{manifest=await verifyRevision(raw)}catch{throw error(400,'invalid revision')}requireOK(manifest&&typeof manifest==='object',400,'invalid revision');
    let a=asset(manifest.assetId);if(a)readAsset(a.id,actor,true);else{requireOK(!manifest.parentRevisionId,409,'new asset needs no parent');a={id:manifest.assetId,owner:actor,acl:{},public:false,deleted:false,head:null,revisions:{},conflicts:[]};state.assets[a.id]=a}
    if(own(a.revisions,manifest.revisionId))return send(res,{revisionId:manifest.revisionId,conflict:a.conflicts.includes(manifest.revisionId)});
    requireOK(!a.head||manifest.parentRevisionId&&own(a.revisions,manifest.parentRevisionId),409,'unknown parent revision');
    for(const b of manifest.blobs)requireOK(knownBlob(a,actor,b.hash)&&findBlob(a.owner,b.hash)?.size===b.size,409,'required blob missing');
    for(const dep of manifest.dependencies){const d=readAsset(dep.assetId,actor);requireOK(!d.deleted&&own(d.revisions,dep.revisionId),409,'dependency missing');requireOK(d.owner===a.owner&&readable(d,actor,dep.revisionId),409,'dependency permission unsupported')}
    const conflict=a.deleted||a.head!==manifest.parentRevisionId;a.revisions[manifest.revisionId]=manifest;if(conflict)a.conflicts.push(manifest.revisionId);else a.head=manifest.revisionId;event(a,conflict?'conflict':'revision',{revisionId:manifest.revisionId});await persist();return send(res,{revisionId:manifest.revisionId,conflict},201)
   }
   if(p[1]==='assets'&&p.length>=3){
    const a=readAsset(p[2],actor);
    if(p.length===3&&method==='GET'){const rev=url.searchParams.get('revision')||availableRevision(a,actor);requireOK(readable(a,actor,rev),404,'revision unavailable');return send(res,{manifest:a.revisions[rev],deleted:a.deleted,conflicts:a.conflicts.filter(r=>readable(a,actor,r))})}
    if(p.length===3&&method==='DELETE'){requireOK(a.owner===actor,403,'owner required');const {parentRevisionId}=await json(req);requireOK(a.head===parentRevisionId,409,'stale deletion');if(a.deleted)return send(res,{deleted:true});a.deleted=true;event(a,'delete');await persist();return send(res,{deleted:true})}
    if(p[3]==='report'&&p.length===4&&method==='POST'){
     requireOK(a.public&&!a.deleted&&readable(a,actor,a.publicRevision)&&a.owner!==actor,404,'public asset unavailable');const {reason}=await json(req);requireOK(typeof reason==='string'&&reason.trim().length>=3&&reason.length<=1000,400,'invalid report');requireOK(!Object.values(state.reports).some(r=>r.assetId===a.id&&r.actor===actor&&r.status==='open'),409,'report already pending');requireOK(Object.values(state.reports).filter(r=>r.actor===actor&&r.status==='open').length<20,429,'report limit reached');
     const id=randomUUID();state.reports[id]={id,assetId:a.id,revisionId:a.head,actor,reason:reason.trim(),status:'open',createdAt:now()};await persist();return send(res,{id,status:'open'},201);
    }
    if(p[3]==='grant'&&p.length===4&&method==='POST'){requireOK(a.owner===actor,403,'owner required');const {user,role}=await json(req);requireOK(users.has(user)&&user!==actor&&[null,'viewer','editor'].includes(role),400,'invalid grant');if(role)a.acl[user]=role;else delete a.acl[user];event(a,role?'grant':'revoke',{recipient:user});await persist();return send(res,{ok:true})}
    if(p[3]==='publish'&&p.length===4&&method==='POST'){requireOK(a.owner===actor,403,'owner required');const {public:visible,revisionId}=await json(req);const publishRevision=revisionId??a.head;requireOK(typeof visible==='boolean',400,'invalid visibility');requireOK(!visible||!a.moderated,409,'asset hidden by moderation');requireOK(!visible||(!a.deleted&&own(a.revisions,publishRevision)&&validLicense(a.revisions[publishRevision])),400,'license required');a.public=visible;a.publicRevision=visible?publishRevision:null;event(a,'visibility');await persist();return send(res,{public:visible,revisionId:a.publicRevision})}
    if(p[3]==='blob'&&p.length===6&&method==='GET'){const m=own(a.revisions,p[4]);requireOK(!a.deleted&&readable(a,actor,p[4])&&m?.blobs.some(b=>b.hash===p[5]),404,'blob unavailable');const bytes=await readFile(blobPath(a.owner,p[5]));requireOK(digest(bytes)===p[5],500,'stored blob integrity failure');const range=req.headers.range;let from=0,to=bytes.length-1,status=200;
    if(range){const match=/^bytes=(\d+)-(\d*)$/.exec(range);requireOK(match,416,'invalid range');from=Number(match[1]);to=match[2]?Number(match[2]):to;requireOK(Number.isSafeInteger(from)&&Number.isSafeInteger(to)&&from<=to&&to<bytes.length,416,'invalid range');status=206}
    const chunk=bytes.subarray(from,to+1);res.writeHead(status,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Length':chunk.length,'Accept-Ranges':'bytes',...(status===206?{'Content-Range':`bytes ${from}-${to}/${bytes.length}`}:{})});return res.end(chunk)}
   }
   if(p[1]==='changes'&&p.length===2&&method==='GET'){
    const cursor=Number(url.searchParams.get('cursor')||0);requireOK(Number.isSafeInteger(cursor)&&cursor>=0,400,'invalid cursor');
    const changes=state.events.filter(e=>e.seq>cursor&&(e.recipient===actor||(!e.recipient&&readable(asset(e.assetId),actor,e.revisionId||undefined))||asset(e.assetId)?.owner===actor)).map(({recipient,...e})=>e);
    const visible=Object.values(state.assets).filter(a=>!a.deleted&&readable(a,actor)).map(a=>a.id);
    return send(res,{cursor:state.events.length,changes,visible});
   }
   throw error(404,'unknown route')
  }catch(e){state=before;send(res,{error:e.status?e.message:'internal failure'},e.status||500)}
 });tail=run.catch(()=>{});});
 srv.setTimeout(15000,socket=>socket.destroy());await new Promise((resolve,reject)=>{srv.once('error',reject);srv.listen(port,'127.0.0.1',resolve)});
 return {url:'http://127.0.0.1:'+srv.address().port,close:()=>new Promise((resolve,reject)=>srv.close(e=>e?reject(e):resolve()))};
}
