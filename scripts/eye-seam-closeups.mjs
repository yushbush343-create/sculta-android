// Matched close-ups of the closed left eyelid seam (Gap 3, Phase 3).
//   node scripts/eye-seam-closeups.mjs REPO OUT [CAMDIR]
// Loads the character code from REPO (a checkout or worktree), writes per
// preset the slit depth and posed skin (Blink L 0/0.5/1) to OUT/*.json, and
// renders them with the vendored three.js in Chromium to OUT/img. Cameras
// come from the rest rim in CAMDIR (default OUT), so pass the "before" OUT as
// CAMDIR when rendering "after" to get identical framing. Eyeballs are not
// drawn: a slit shows as the dark background through the skin.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const [repo,out,camDir=out]=process.argv.slice(2);
if(!out){console.error('usage: eye-seam-closeups.mjs REPO OUT [CAMDIR]');process.exit(2);}
fs.mkdirSync(path.join(out,'img'),{recursive:true});
const {buildFixture}=await import(path.resolve(repo,'scripts/character-lid-crease.mjs'));
for(const body of ['average','child'])for(const setting of [0,1,-1,'blinkFixture']){
  const fx=buildFixture(body,setting),p=fx.positions,b=fx.blink[0].array,fp=fx.character.facePoints;
  // slit: gap between the two closed lids along the seam (same measure as the test)
  const rim=fp.eyeRims[0],closed=i=>[0,1,2].map(k=>p[3*i+k]+b[3*i+k]);
  const xs=rim.map(i=>p[3*i]),a=xs.indexOf(Math.min(...xs)),c=xs.indexOf(Math.max(...xs));
  const lid=(f,t)=>{const o=[];for(let k=f;;k=(k+1)%rim.length){o.push(closed(rim[k]));if(k===t)break;}return o.sort((u,v)=>u[0]-v[0]);};
  const one=lid(a,c),two=lid(c,a);
  const at=(P,x)=>{for(let k=1;k<P.length;k++)if(x<=P[k][0]){const t=(x-P[k-1][0])/((P[k][0]-P[k-1][0])||1);return [1,2].map(j=>P[k-1][j]+t*(P[k][j]-P[k-1][j]));}return [P.at(-1)[1],P.at(-1)[2]];};
  let gap=0;for(const q of [...one,...two]){const u=at(one,q[0]),v=at(two,q[0]);gap=Math.max(gap,Math.hypot(u[0]-v[0],u[1]-v[1]));}
  const pose=w=>Array.from(p,(x,i)=>x+w*b[i]);
  const rimPts=rim.map(i=>[p[3*i],p[3*i+1],p[3*i+2]]);
  fs.writeFileSync(path.join(out,`${body}-${setting}.json`),JSON.stringify({gapMm:gap*1000,origin:fp.left,
    span:[Math.min(...xs),Math.max(...xs)],rim:rimPts,indices:Array.from(fx.indices),
    poses:{0:pose(0),50:pose(.5),100:pose(1)}}));
  console.log(body,setting,'slit mm',(gap*1000).toFixed(3));
}
const three=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../app/src/main/assets/vendor/three/build');
const browser=await chromium.launch();const page=await browser.newPage({viewport:{width:480,height:480}});
await page.route('http://local/**',r=>r.fulfill({path:path.join(three,path.basename(new URL(r.request().url()).pathname)),contentType:'text/javascript'}));
await page.route('http://local/',r=>r.fulfill({contentType:'text/html',body:`<body style="margin:0"><script type="importmap">{"imports":{"three":"http://local/three.module.js"}}</script></body>`}));
await page.goto('http://local/');
await page.evaluate(async()=>{const T=await import('three');
  const r=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});r.setSize(480,480);r.setClearColor(0x20242a);document.body.appendChild(r.domElement);
  const mesh=(p,i,color,wire)=>{const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(i);g.computeVertexNormals();
    const m=new T.Group();m.add(new T.Mesh(g,new T.MeshStandardMaterial({color,roughness:.6,side:T.FrontSide})));
    if(wire)m.add(new T.LineSegments(new T.WireframeGeometry(g),new T.LineBasicMaterial({color:0,transparent:true,opacity:.2})));return m;};
  window.draw=(d,cam)=>{const s=new T.Scene();
    s.add(mesh(d.skin,d.indices,0xc9a08a,cam.wire));
    s.add(new T.HemisphereLight(0xffffff,0x404050,1.2));const l=new T.DirectionalLight(0xffffff,2.2);l.position.set(...cam.light);s.add(l);
    const h=cam.half,c=new T.OrthographicCamera(-h,h,h,-h,.001,5);c.position.set(...cam.eye);c.up.set(0,1,0);c.lookAt(...cam.target);
    r.render(s,c);return r.domElement.toDataURL('image/png');};});
for(const f of fs.readdirSync(out).filter(f=>f.endsWith('.json'))){
  const d=JSON.parse(fs.readFileSync(path.join(out,f))),ref=JSON.parse(fs.readFileSync(path.join(camDir,f)));
  const [x0,x1]=ref.span,w=x1-x0,rim=ref.rim,t=[(x0+x1)/2,rim.reduce((s,q)=>s+q[1],0)/rim.length,Math.max(...rim.map(q=>q[2]))];
  // front with wireframe; then tight oblique views along the seam (middle,
  // outer third) and from below, where a slit shows as dark dashes.
  const tOuter=[x0+.25*w,t[1],t[2]];
  const views={front:[0,0,.3,t,.85],seam:[-.2,-.06,.2,t,.3],seamouter:[-.2,-.06,.2,tOuter,.3],under:[0,-.12,.25,t,.3]};
  for(const [name,[a,b,c,tt,k]] of Object.entries(views))for(const w8 of ['0','50','100']){
    const v=[a,b,c],eye=tt.map((x,i)=>x+v[i]),cam={eye,target:tt,half:k*w,wire:name==='front',light:[tt[0]-.1,tt[1]+.25,tt[2]+.3]};
    const url=await page.evaluate(([d,cam])=>window.draw(d,cam),[{skin:d.poses[w8],indices:d.indices},cam]);
    fs.writeFileSync(path.join(out,'img',`${f.slice(0,-5)}-${name}-${w8}.png`),Buffer.from(url.split(',')[1],'base64'));
  }
}
await browser.close();
