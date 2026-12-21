// Render posed skins written by `bend-silhouette.mjs --dump DIR` in Chromium
// with the vendored three.js: same camera, scale and light for every image.
//   node scripts/render-bends.mjs DIR OUT body joint bend deg[,deg...]
// Views: profile (along the bend axis), three-quarter, and a whole-limb view.
// Cameras come from the rig (joint centre and bone directions), so before and
// after images of the same pose match exactly.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
// Playwright is preinstalled globally in CI and QA machines, not a dependency.
const {chromium}=createRequire(import.meta.url)('playwright');

const [dir,out,body,joint,bend,degs]=process.argv.slice(2);
if(!degs){console.error('usage: render-bends.mjs DIR OUT body joint bend deg[,deg...]');process.exit(2);}
const three=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../app/src/main/assets/vendor/three/build');
fs.mkdirSync(out,{recursive:true});
// Only this limb's half of the body (rest x on the joint's side, 3 cm from
// the midline), so the other leg does not hide a knee.
const all=JSON.parse(fs.readFileSync(path.join(dir,`${body}-indices.json`),'utf8'));
const restPose=JSON.parse(fs.readFileSync(path.join(dir,`${body}-${joint}-${bend}-0.json`),'utf8')),sign=Math.sign(restPose.c[0]);
const keep=[];for(let t=0;t<all.length;t+=3)if([0,1,2].every(k=>sign*restPose.positions[3*all[t+k]]>.03))keep.push(all[t],all[t+1],all[t+2]);
const indices=JSON.stringify(keep);
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:480,height:480}});
await page.route('http://local/**',r=>{const f=path.join(three,path.basename(new URL(r.request().url()).pathname));
  r.fulfill({path:f,contentType:f.endsWith('.js')?'text/javascript':'text/html'});});
await page.route('http://local/',r=>r.fulfill({contentType:'text/html',body:`<body style="margin:0;background:#20242a"><script type="importmap">{"imports":{"three":"http://local/three.module.js"}}</script></body>`}));
await page.goto('http://local/');
await page.evaluate(async()=>{
  const T=await import('three');
  const r=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});r.setSize(480,480);r.setClearColor(0x20242a);document.body.appendChild(r.domElement);
  window.draw=(positions,indices,cam)=>{
    const s=new T.Scene(),g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setIndex(indices);g.computeVertexNormals();
    s.add(new T.Mesh(g,new T.MeshStandardMaterial({color:0xc9a08a,roughness:.65,flatShading:false})));
    if(cam.wire)s.add(new T.LineSegments(new T.WireframeGeometry(g),new T.LineBasicMaterial({color:0x000000,transparent:true,opacity:.18})));
    s.add(new T.HemisphereLight(0xffffff,0x404050,1.2));
    const l=new T.DirectionalLight(0xffffff,2.2);l.position.set(...cam.light);s.add(l);
    const h=cam.half,c=new T.OrthographicCamera(-h,h,h,-h,.001,20);
    c.position.set(...cam.eye);c.up.set(...cam.up);c.lookAt(...cam.target);
    r.render(s,c);return r.domElement.toDataURL('image/png');
  };
});
const add=(a,b,k=1)=>a.map((x,i)=>x+k*b[i]),unit=a=>{const l=Math.hypot(...a);return a.map(x=>x/l);};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
for(const deg of degs.split(',')){
  const file=path.join(dir,`${body}-${joint}-${bend}-${deg}.json`),pose=JSON.parse(fs.readFileSync(file,'utf8'));
  // Fixed frame from the rest upper bone and the bend axis of the 150-degree
  // pose, so every angle of one series shares the camera.
  const ref=JSON.parse(fs.readFileSync(path.join(dir,`${body}-${joint}-${bend}-150.json`),'utf8'));
  const {u,n,ring}=ref,side=unit(cross(n,u)),c=add(ref.c,unit(add(ref.u,ref.f)),.8*ring),views={
    profile:{eye:add(c,n,2),up:u,half:4.5*ring,wire:true},
    threequarter:{eye:add(add(c,n,1.4),side,-1.4),up:u,half:4.5*ring,wire:false},
    limb:{eye:add(c,n,3),up:u,half:12*ring,wire:false}
  };
  for(const [name,v] of Object.entries(views)){
    const cam={...v,target:c,light:add(add(v.eye,u,.8),side,-.5)};
    const url=await page.evaluate(([p,i,cam])=>window.draw(p,i,cam),[pose.positions,JSON.parse(indices),cam]);
    fs.writeFileSync(path.join(out,`${body}-${joint}-${bend}-${name}-${deg}.png`),Buffer.from(url.split(',')[1],'base64'));
  }
}
await browser.close();
