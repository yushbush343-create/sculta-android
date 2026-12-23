// Real browser codecs and independent ffprobe/FFmpeg validation. No codec
// support is assumed. Exits with explicit unsupported format records.
import {createServer} from 'node:http';import {readFile,writeFile,mkdir} from 'node:fs/promises';import {resolve} from 'node:path';import {createRequire} from 'node:module';import {execFileSync} from 'node:child_process';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets'),out=process.argv[2]??'/tmp/g910/codecs';await mkdir(out,{recursive:true});
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+'/'))throw Error('path');res.setHeader('Content-Type','text/javascript');res.end(await readFile(p));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g910/chrome/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
try{
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/js/media-codecs.mjs');
 const result=await page.evaluate(async()=>{
  const {probeMediaCodecs,encodeMedia}=await import('/js/media-codecs.mjs'),opts={width:320,height:240,fps:{num:30000,den:1001},frameCount:30,videoBitrate:500000};
  const caps=await probeMediaCodecs(opts),result={caps,files:{},errors:{}};
  for(const format of ['webm','mp4']){
   if(!caps[format].video)continue;
   try{
    const pcm=new Float32Array(48048);for(let i=0;i<pcm.length;i++)pcm[i]=.2*Math.sin(i/48000*Math.PI*2*440);
    const blob=await encodeMedia({...opts,format,audio:caps[format].audio?{left:pcm,right:pcm,rate:48000}:null,frameAt:i=>{
      const rgba=new Uint8Array(opts.width*opts.height*4);
      for(let y=0;y<opts.height;y++)for(let x=0;x<opts.width;x++){const at=(y*opts.width+x)*4;rgba[at]=(x+i*4)%256;rgba[at+1]=(y*2)%256;rgba[at+2]=i*8;rgba[at+3]=255;}
      return {width:opts.width,height:opts.height,rgba};
    }});
    const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=10000)binary+=String.fromCharCode(...bytes.subarray(i,i+10000));result.files[format]=btoa(binary);
   }catch(e){result.errors[format]=e.message;}
  }
  return result;
 });
 console.log('CAPS',JSON.stringify(result.caps),'ENCODE_ERRORS',JSON.stringify(result.errors));
 assert.deepEqual(result.errors,{});
 const records={};
 for(const [format,base64]of Object.entries(result.files)){
  const file=out+'/codec-fixture.'+format;await writeFile(file,Buffer.from(base64,'base64'));
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams','-show_format','-of','json',file],{encoding:'utf8'}));
  const video=probe.streams.find(s=>s.codec_type==='video'),audio=probe.streams.find(s=>s.codec_type==='audio');
  assert.equal(video.nb_read_frames,'30');assert.equal(video.width,320);assert.equal(video.height,240);assert.equal(video.codec_name,format==='mp4'?'h264':'vp8');if(result.caps[format].audio)assert.equal(audio.codec_name,format==='mp4'?'aac':'opus');else assert(!audio);
  execFileSync('ffmpeg',['-v','error','-i',file,'-f','null','-']);
  let pcmFrames=null;
  if(audio){const decoded=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a','-ac','2','-ar','48000','-f','f32le','pipe:1'],{maxBuffer:8*1024*1024});pcmFrames=decoded.length/8;
   if(format==='webm')assert.equal(pcmFrames,48048);else assert(Math.abs(pcmFrames-48048)<1600);}
  const timestamps=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time','-of','json',file],{encoding:'utf8'})).packets.map(p=>Number(p.pts_time));
  assert(timestamps.every((t,i)=>Math.abs(t-i*1001/30000)<.00051),'Frame timestamp outside container precision');

  const duration=Number(probe.format.duration);assert(Math.abs(duration-1.001)<.06,'Duration differs: '+duration);
  records[format]={bytes:Buffer.from(base64,'base64').length,video:video.codec_name,audio:audio?.codec_name??null,frames:video.nb_read_frames,duration,start:video.start_time,audioStart:audio?.start_time??null,pcmFrames};
 }
 console.log('VERIFIED',JSON.stringify(records));
}finally{await browser.close();server.close();}
