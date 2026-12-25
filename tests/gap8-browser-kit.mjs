import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
export async function open(){
 const root=process.env.ROOT??path.resolve(import.meta.dirname,'../app/src/main/assets');
 const types={'.html':'text/html','.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'};
 const server=createServer(async(q,r)=>{try{const uri=new URL(q.url,'http://localhost').pathname;const name=path.join(root,uri==='/'?'index.html':uri);const body=await readFile(name);r.writeHead(200,{'content-type':types[path.extname(name)]??'application/octet-stream'}).end(body)}catch{r.writeHead(404).end()}}).listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const errors=[];page.on('pageerror',e=>errors.push('pageerror: '+e));page.on('console',m=>{if(m.type()==='error'&&!/favicon|404|ReadPixels/.test(m.text()))errors.push(m.text())});
 page.on('dialog',d=>d.accept());
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');
 return {page,errors,close:async()=>{await browser.close();server.close()}};
}
