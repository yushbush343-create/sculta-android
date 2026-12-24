// Opt-in real WebCodecs stress. Synthetic test pattern, not a production render.
import {createServer} from 'node:http';import {readFile,writeFile,mkdir} from 'node:fs/promises';import {resolve} from 'node:path';import {createRequire} from 'node:module';import {execFileSync} from 'node:child_process';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets'),out=process.argv[2]??'/tmp/g910/codecs-stress';await mkdir(out,{recursive:true});
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+'/'))throw Error('path');res.setHeader('Content-Type','text/javascript');res.end(await readFile(p));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g910/chrome/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--enable-precise-memory-info']});
try{
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/js/media-codecs.mjs');
 const result=await page.evaluate(async()=>{
  const {probeMediaCodecs,encodeMedia,inspectWebM}=await import('/js/media-codecs.mjs');
  const opts={width:64,height:36,fps:24,frameCount:14400,videoBitrate:100000,audioBitrate:16000,audioChannels:1,maxBytes:25*1024*1024,format:'webm'},caps=await probeMediaCodecs(opts);if(!caps.webm.supported)throw Error(caps.webm.reason);
  const rgba=new Uint8Array(opts.width*opts.height*4),frameAt=i=>{for(let k=0;k<rgba.length;k+=4){rgba[k]=(i>>4)&255;rgba[k+1]=(k/4)%64*4;rgba[k+2]=((k/256)|0)*7;rgba[k+3]=255;}return {width:opts.width,height:opts.height,rgba};};
  // Short source with padded silence tests authored audio duration without
  // allocating a 600-second isolated PCM waveform.
  const pcm=new Float32Array(48000);for(let i=0;i<pcm.length;i++)pcm[i]=.15*Math.sin(i/48000*Math.PI*2*440);
  const start=performance.now(),initialHeap=performance.memory?.usedJSHeapSize;let peak=initialHeap??0,completed=0;
  const blob=await encodeMedia({...opts,frameAt,audio:{left:pcm,rate:48000},onProgress:p=>{if(p.stage==='video')completed=p.completed;peak=Math.max(peak,performance.memory?.usedJSHeapSize??0);}});
  const bytes=new Uint8Array(await blob.arrayBuffer()),metadata=inspectWebM(bytes);let binary='';for(let i=0;i<bytes.length;i+=10000)binary+=String.fromCharCode(...bytes.subarray(i,i+10000));
  const controller=new AbortController();let didAbort=false;
  try{await encodeMedia({...opts,frameCount:100,frameAt,onProgress:p=>{if(p.completed===8)controller.abort();},signal:controller.signal});}catch(e){didAbort=e.name==='AbortError';}
  return {base64:btoa(binary),metadata,completed,elapsedMs:performance.now()-start,initialHeap,peakHeap:peak,didAbort};
 });
 const file=out+'/ten-minute-24fps.webm';await writeFile(file,Buffer.from(result.base64,'base64'));delete result.base64;
 assert.equal(result.completed,14400);assert(result.didAbort);assert.equal(result.metadata.duration,600);
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams','-show_format','-of','json',file],{encoding:'utf8'}));
 const video=probe.streams.find(s=>s.codec_type==='video'),audio=probe.streams.find(s=>s.codec_type==='audio');assert.equal(video.nb_read_frames,'14400');assert.equal(video.codec_name,'vp8');assert.equal(audio.codec_name,'opus');assert.equal(Number(probe.format.duration),600);
 execFileSync('ffmpeg',['-v','error','-i',file,'-f','null','-']);
 const pts=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time','-of','csv=p=0',file],{encoding:'utf8'}).trim().split('\n').map(Number);assert.equal(pts.length,14400);assert(pts.every((t,i)=>Math.abs(t-i/24)<.00051));
 const seek=execFileSync('ffmpeg',['-v','error','-ss','599','-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','pipe:1']);assert.equal(seek.length,64*36*4);
 console.log('VERIFIED',JSON.stringify({...result,file,bytes:Number(probe.format.size),frames:video.nb_read_frames,video:video.codec_name,audio:audio.codec_name,duration:Number(probe.format.duration),seekLastSecond:true}));
}finally{await browser.close();server.close();}
