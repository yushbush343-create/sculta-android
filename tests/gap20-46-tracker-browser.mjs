// G20.46: draw a mask by touch on real encoded video in the app, track it both ways, undo and redo.
// PLAYWRIGHT, CHROMIUM and FFMPEG name the tools. An optional argument saves a picture.
import {createServer} from 'node:http';import {mkdtemp,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve,extname} from 'node:path';import {createRequire} from 'node:module';import {execFileSync} from 'node:child_process';import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT??'playwright'),root=resolve('app/src/main/assets');
const W=640,H=360,N=75,CUT=60,pose=t=>({x:180+4*t,y:180+40*Math.sin(t/10)});
const hash=(x,y,s)=>{let n=Math.imul(x,374761393)+Math.imul(y,668265263)+Math.imul(s,1274126177)|0;n=Math.imul(n^n>>>13,1274126177);return((n^n>>>16)>>>0)/4294967296;};
const noise=(x,y,s)=>{const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j;return(hash(i,j,s)*(1-a)+hash(i+1,j,s)*a)*(1-b)+(hash(i,j+1,s)*(1-a)+hash(i+1,j+1,s)*a)*b;};
const raw=Buffer.alloc(W*H*3*N);
for(let t=0,o=0;t<N;t++){const p=pose(t);for(let y=0;y<H;y++)for(let x=0;x<W;x++,o+=3){const u=x-p.x,v=y-p.y,disc=t<CUT&&Math.hypot(u,v)<60,c=disc?noise(u/9+90,v/9+90,1):noise(x/12,y/12,t<CUT?2:5);raw[o]=disc?255*c:60*c;raw[o+1]=140*c;raw[o+2]=disc?60*c:255*c;}}
const folder=await mkdtemp(join(tmpdir(),'tracker-')),path=join(folder,'disc.webm');
// A file, not a pipe: WebM only gets its duration when the output can seek.
execFileSync(process.env.FFMPEG??'ffmpeg',['-v','error','-f','rawvideo','-pix_fmt','rgb24','-s',W+'x'+H,'-r','30','-i','-','-c:v','libvpx','-b:v','4M',path],{input:raw});
const video=await readFile(path);await rm(folder,{recursive:true});
const types={'.html':'text/html','.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://x').pathname));if(!p.startsWith(root+'/'))throw Error('path');const data=await readFile(p);res.setHeader('content-type',types[extname(p)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');await page.waitForSelector('#run-button:enabled');
  const media=page.locator('#media-sequencer');
  await page.evaluate(()=>{for(let e=document.querySelector('#media-sequencer');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true;});
  const status=media.locator('.media-sequence-workspace > p[role=status]'),button=name=>media.getByRole('button',{name,exact:true});
  await media.locator('input[type=file]').first().setInputFiles({name:'disc.webm',mimeType:'video/webm',buffer:video});
  await status.filter({hasText:'Media added'}).waitFor().catch(async e=>{throw Error(await status.innerText(),{cause:e});});
  await button('Add disc.webm to timeline').tap();await button('Select clip disc.webm').tap();
  await media.getByLabel('Frame width').fill(String(W));await media.getByLabel('Frame height').fill(String(H));await button('Apply frame format').tap();
  const canvas=media.getByLabel('Sequence preview');await page.waitForFunction(w=>document.querySelector('[aria-label="Sequence preview"]').width===w,W);
  await button('Select clip disc.webm').tap();await media.locator('.media-mask summary').tap();
  assert.equal(await button('Track forward').isDisabled(),true);
  await button('Draw mask').tap();
  // Drag from the middle of the clip to test tracking both ways.
  const seek=async t=>{await media.getByLabel('Timeline playhead').evaluate((e,v)=>{e.value=v;e.dispatchEvent(new Event('input'));},t*24000);await page.waitForTimeout(250);};
  await seek(30);
  const box=await canvas.boundingBox(),p=pose(30),at=(x,y)=>[box.x+x/W*box.width,box.y+y/H*box.height];
  // Real touches: a mouse would not show the page scrolling away with the drag.
  const cdp=await page.context().newCDPSession(page),touch=(type,...point)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:point.length?[{x:point[0],y:point[1]}]:[]});
  await touch('touchStart',...at(p.x-60,p.y-60));for(let i=1;i<=6;i++)await touch('touchMove',...at(p.x-60+20*i,p.y-60+20*i));await touch('touchEnd');
  await status.filter({hasText:'Mask set at the playhead'}).waitFor();
  const started=Date.now();await button('Track forward').tap();await status.filter({hasText:/Mask tracked over|Lost/}).waitFor({timeout:40000});
  console.log(await status.innerText(),Date.now()-started+' ms');
  // It must stop at the cut and leave the playhead there.
  assert.match(await status.innerText(),/^Lost/);await media.getByText((CUT/30).toFixed(3)+' s',{exact:true}).waitFor();await seek(30);
  await button('Track backward').tap();await page.waitForFunction(()=>/· 6\d keys/.test(document.querySelector('.media-mask summary').textContent),{},{timeout:40000});
  console.log(await status.innerText());
  // The shown pixels must be the disc, and only the disc, on both ends of the clip.
  const check=async t=>{
    await seek(t);
    const q=pose(t);let off,ratio;
    // Decoding time varies with load, so wait for the picture instead of a fixed time.
    for(let tries=0;tries<20;tries++){
      const [x,y,area]=await canvas.evaluate(c=>{const {data}=c.getContext('2d').getImageData(0,0,c.width,c.height);let n=0,x=0,y=0;for(let i=0;i<data.length;i+=4)if(data[i+3]>128){n++;x+=i/4%c.width;y+=Math.floor(i/4/c.width);}return[x/n,y/n,n];});
      off=Math.hypot(x-q.x,y-q.y);ratio=area/(Math.PI*3600);
      if(off<5&&Math.abs(ratio-1)<.1)break;
      await page.waitForTimeout(250);
    }
    console.log('frame',t,'off by',off.toFixed(1),'px, area',ratio.toFixed(3));
    assert.ok(off<5&&Math.abs(ratio-1)<.1);
  };
  await check(1);await check(30);await check(57);
  if(process.argv[2]){await canvas.evaluate(e=>e.scrollIntoView({block:'start'}));await page.screenshot({path:process.argv[2]});}
  await button('Undo').tap();await button('Redo').tap();await check(1);
  assert.deepEqual(errors,[]);console.log('PASS mask drawn by touch, tracked both ways, undone and redone');
}finally{await browser.close();server.close();}
