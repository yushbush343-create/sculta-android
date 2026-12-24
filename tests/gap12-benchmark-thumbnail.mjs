import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import {resolve,extname} from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets'),server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><title>Thumbnail</title>');return;}const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))throw Error();res.setHeader('content-type','text/javascript');res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:400,height:600}});await page.goto('http://127.0.0.1:'+server.address().port);
 const report=await page.evaluate(async()=>{
  const {materializeBenchmark,renderBenchmarkThumbnail}=await import('/js/asset-library-benchmarks.mjs');const v=await materializeBenchmark('animation-wave');
  const snap=()=>{const a=[];v.root.traverse(o=>a.push([o.uuid,o.position.toArray(),o.quaternion.toArray(),o.scale.toArray()]));return JSON.stringify(a);};
  const before=snap(),first=await renderBenchmarkThumbnail(v.root,v.clips,{size:192}),after=snap();
  const next=await renderBenchmarkThumbnail(v.root,v.clips,{size:192});
  const img=await createImageBitmap(new Blob([first],{type:'image/png'})),canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const data=ctx.getImageData(0,0,img.width,img.height).data;let pixels=0;for(let i=0;i<data.length;i+=4)if(Math.abs(data[i]-data[0])+Math.abs(data[i+1]-data[1])+Math.abs(data[i+2]-data[2])>10)pixels++;img.close();
  v.root.traverse(o=>{o.geometry?.dispose();o.material?.dispose()});
  return {signature:Array.from(first.slice(0,8)),size:first.length,pixels,unchanged:before===after,repeated:first.every((v,i)=>v===next[i])&&first.length===next.length};
 });assert.deepEqual(report.signature,[137,80,78,71,13,10,26,10]);assert.ok(report.pixels>200);assert.ok(report.unchanged);assert.ok(report.repeated);console.log(report);
}finally{await browser.close();server.close();}
