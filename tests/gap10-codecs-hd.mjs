// Real HD video encode validation. Uses one-second deterministic moving canvas
// patterns, authored PCM, FFmpeg decoding and ffprobe packet timing.
import {createServer} from 'node:http';import {readFile,writeFile,mkdir} from 'node:fs/promises';import {resolve} from 'node:path';import {createRequire} from 'node:module';import {execFileSync} from 'node:child_process';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets'),out=process.argv[2]??'/tmp/g910/codecs-hd';await mkdir(out,{recursive:true});
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+'/'))throw Error('path');res.setHeader('Content-Type','text/javascript');res.end(await readFile(p));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g910/chrome/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--enable-precise-memory-info']});
try{
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/js/media-codecs.mjs');
 for(const [width,height,fps] of [[1280,720,24],[1280,720,30],[1920,1080,24],[1920,1080,30]]){
 const result=await page.evaluate(async({width,height,fps})=>{
  const {probeMediaCodecs,encodeMedia}=await import('/js/media-codecs.mjs'),opts={width,height,fps,frameCount:fps,videoBitrate:3500000},caps=await probeMediaCodecs(opts),files={};
  const canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d');
  const frameAt=i=>{const gradient=ctx.createLinearGradient(0,0,width,height);gradient.addColorStop(0,'#082a42');gradient.addColorStop(1,'#bd8b44');ctx.fillStyle=gradient;ctx.fillRect(0,0,width,height);for(let j=0;j<80;j++){ctx.fillStyle='hsl('+((i*8+j*21)%360)+' 70% 65%)';ctx.fillRect((j*137+i*23)%width,(j*67+i*9)%height,48,48);}return canvas;};
  const pcm=new Float32Array(48000);for(let i=0;i<pcm.length;i++)pcm[i]=.2*Math.sin(i/48000*Math.PI*2*440);
  for(const format of ['webm','mp4']){
   if(!caps[format].video)continue;
   const initial=performance.memory?.usedJSHeapSize??0;let peak=initial,start=performance.now();
   const blob=await encodeMedia({...opts,format,audio:caps[format].audio?{left:pcm,right:pcm,rate:48000}:null,frameAt,onProgress:()=>peak=Math.max(peak,performance.memory?.usedJSHeapSize??0)});
   const elapsedMs=performance.now()-start,bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=10000)binary+=String.fromCharCode(...bytes.subarray(i,i+10000));
   files[format]={base64:btoa(binary),initialHeap:initial,peakHeap:peak,elapsedMs};
  }
  return {caps,files};
 },{width,height,fps});
 assert(result.files.webm,'Missing WebM encoder');
 for(const [format,r] of Object.entries(result.files)){
  const file=out+'/'+height+'p-'+fps+'.'+format;await writeFile(file,Buffer.from(r.base64,'base64'));delete r.base64;
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams','-show_format','-of','json',file],{encoding:'utf8'}));
  const v=probe.streams.find(s=>s.codec_type==='video'),a=probe.streams.find(s=>s.codec_type==='audio');
  assert.equal(v.width,width);assert.equal(v.height,height);assert.equal(Number(v.nb_read_frames),fps);assert.equal(v.codec_name,format==='mp4'?'h264':'vp8');assert.equal(Number(probe.format.duration),1);
  const pts=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time','-of','csv=p=0',file],{encoding:'utf8'}).trim().split('\n').map(Number);
  assert.equal(pts.length,fps);assert(pts.every((t,i)=>Math.abs(t-i/fps)<.00051));
  execFileSync('ffmpeg',['-v','error','-i',file,'-f','null','-']);
  let pcmFrames=null;if(a){const pcm=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a','-ac','2','-ar','48000','-f','f32le','pipe:1'],{maxBuffer:8*1024*1024});pcmFrames=pcm.length/8;if(format==='webm')assert.equal(pcmFrames,48000);}
  if(format==='webm')assert.equal(a.codec_name,'opus');
  console.log(JSON.stringify({file,width,height,fps,format,bytes:Number(probe.format.size),video:v.codec_name,audio:a?.codec_name??null,pcmFrames,...r}));
 }
 }
}finally{await browser.close();server.close();}
