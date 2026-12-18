import {trace,recipe,preset,inspect,repair,generate} from './profile-lathe.mjs';

export function bindVessel(view,create){
  const el=name=>document.getElementById('vessel-'+name);
  const report=message=>el('report').textContent=message;
  const canvas=el('canvas'),ctx=canvas.getContext('2d');
  const history=[];
  let spec=preset('Urn'),original=spec.profile.slice(),unit,drag=null;
  const row=()=>el('row').valueAsNumber;
  function remember(){
    history.push({spec:recipe(spec),original});
    if(history.length>32) history.shift();
  }
  function load(value,style=''){
    const next=recipe(value);
    remember();
    spec=next;
    el('style').value=style;
    original=next.profile.slice();
    draw();
  }
  function draw(){
    const r=inspect(spec),p=spec.profile;
    if(!drag) unit=Math.min(416,274/Math.max(...p,...original));
    const y=i=>235+unit*(.5-i/32);
    ctx.fillStyle='#0c1519';
    ctx.fillRect(0,0,600,470);
    ctx.lineWidth=1;
    ctx.strokeStyle='#223737';
    for(let x=0;x<=600;x+=50) ctx.strokeRect(x,0,50,470);
    for(let t=35;t<=435;t+=50) ctx.strokeRect(0,t,600,50);
    function outline(points){
      ctx.beginPath();
      for(let i=0;i<=32;i++) ctx.lineTo(300+unit*points[i],y(i));
      for(let i=32;i>=0;i--) ctx.lineTo(300-unit*points[i],y(i));
      ctx.closePath();
    }
    outline(p);
    const gradient=ctx.createLinearGradient(125,0,475,0);
    gradient.addColorStop(0,spec.color);gradient.addColorStop(.41,'#d2fff970');gradient.addColorStop(.9,spec.color);
    ctx.fillStyle=spec.color;ctx.fill();
    ctx.fillStyle=gradient;ctx.fill();
    ctx.lineWidth=3;ctx.strokeStyle=r.issues.length?'#ffa86b':'#7af2cc';ctx.stroke();
    outline(original);
    ctx.setLineDash([6,6]);ctx.strokeStyle='#e8eeed';ctx.lineWidth=2;ctx.stroke();ctx.setLineDash([]);
    ctx.beginPath();ctx.moveTo(300,y(0));ctx.lineTo(300,y(32));ctx.stroke();
    ctx.fillStyle='#f7c478';
    for(const sign of [-1,1]){
      ctx.beginPath();ctx.arc(300+sign*unit*p[row()],y(row()),8,0,Math.PI*2);ctx.fill();
    }
    for(const key of ['height','wall','flutes','color']) el(key).value=spec[key];
    el('radius').value=Math.round(p[row()]*1000);
    const values={row:row()+1+' / 33',radius:(p[row()]*spec.height).toFixed(1)+' cm',
      height:spec.height+' cm',wall:spec.wall+' mm',flutes:spec.flutes};
    for(const [key,text] of Object.entries(values)) el(key).nextElementSibling.value=text;
    el('json').value=JSON.stringify(spec);
    el('create').disabled=!!r.issues.length;
    el('repair').disabled=!r.issues.length;
    el('undo').disabled=!history.length;
    report(r.width.toFixed(1)+' cm wide × '+r.height+' cm high\n'+(r.issues.join('\n')||'Profile checks passed.'));
  }
  el('style').onchange=()=>load(preset(el('style').value),el('style').value);
  el('row').oninput=draw;
  for(const key of ['height','wall','flutes','radius','color']){
    let editing=false;
    el(key).oninput=e=>{
      if(!editing) remember();
      editing=true;
      if(key==='radius') spec.profile[row()]=e.target.valueAsNumber/1000;
      else spec[key]=key==='color'?e.target.value:e.target.valueAsNumber;
      draw();
    };
    el(key).onchange=()=>editing=false;
  }
  function move(e){
    if(e.pointerId!==drag?.id) return;
    const rect=canvas.getBoundingClientRect();
    const i=Math.max(0,Math.min(32,Math.round(16+32*(235-(e.clientY-rect.top)*470/rect.height)/unit)));
    const radius=Math.min(1.5,Math.abs((e.clientX-rect.left)*600/rect.width-300)/unit);
    const prev=drag.row??i;
    for(let k=Math.min(prev,i);k<=Math.max(prev,i);k++){
      const t=i===prev?1:(k-prev)/(i-prev);
      spec.profile[k]=Math.round(1000*((drag.radius??0)*(1-t)+radius*t))/1000;
    }
    drag.row=i;drag.radius=radius;
    el('row').value=i;
    draw();
  }
  canvas.onpointerdown=e=>{
    if(drag) return;
    canvas.setPointerCapture(e.pointerId);
    remember();drag={id:e.pointerId};move(e);
  };
  canvas.onpointermove=move;
  canvas.onpointerup=canvas.onpointercancel=e=>{
    if(drag?.id!==e.pointerId) return;
    drag=null;
    if(e.type==='pointercancel') undo();
    else draw();
  };
  function undo(){
    const last=history.pop();
    if(last){spec=last.spec;original=last.original;el('style').value='';draw();}
  }
  el('undo').onclick=undo;
  el('repair').onclick=()=>{remember();spec=repair(spec);draw();};
  el('apply').onclick=()=>{
    try{load(JSON.parse(el('json').value));}catch(error){report(error.message);}
  };
  el('load').onclick=()=>{
    try{load(view()?.selectedObject?.userData?.scultaLathe);}
    catch{report('Select a vessel created from a saved profile.');}
  };
  el('image').onclick=()=>{
    try{NativeBridge.chooseReference();}catch{report('Image picking requires the Android app.');}
  };
  window.onNativeReferenceImportError=(_,message)=>report(message);
  window.onNativeReferenceImport=async(_,mime,encoded)=>{
    try{
      if(!['image/png','image/webp','image/jpeg'].includes(mime)||encoded.length>16*1024*1024)
        throw Error('Choose PNG, WebP or JPEG up to 12 MiB.');
      const img=new Image();
      img.src='data:'+mime+';base64,'+encoded;
      await img.decode();
      const c=document.createElement('canvas'),scale=Math.min(1,512/Math.max(img.width,img.height));
      c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);
      const context=c.getContext('2d');
      context.drawImage(img,0,0,c.width,c.height);
      const tile=document.createElement('canvas');
      tile.width=tile.height=16;
      const sample=tile.getContext('2d');
      sample.drawImage(c,0,0,16,16);
      const pixels=sample.getImageData(0,0,16,16).data;
      const detail=Array.from({length:256},(_,i)=>
        (pixels[i*4]*.299+pixels[i*4+1]*.587+pixels[i*4+2]*.114)*pixels[i*4+3]/65025);
      window.dispatchEvent(new CustomEvent('land-reference',{detail}));
      const profile=trace(context.getImageData(0,0,c.width,c.height).data,c.width,c.height);
      load({...spec,profile});
    }catch(error){report(error.message);}
  };
  el('create').onclick=async()=>{
    let mesh;
    try{
      mesh=generate(spec);
      if(await create(mesh)) report('Created '+mesh.geometry.index.count/3+' triangles. Save the project to keep this recipe.');
    }catch(error){report(error.message);}
    finally{mesh?.geometry.dispose();mesh?.material.dispose();}
  };
  draw();
}
