import { editGuide } from './hair.mjs';

export function bindOriginalGroom(getSpec,onEdit){
  const el=id=>document.getElementById('original-groom-'+id);
  const canvas=el('preview'), guide=el('guide'), status=el('status'),ctx=canvas.getContext('2d');
  let guides=[],framing,stroke,revision=0;
  const edits=[];
  const axis=()=>el('view').value==='side'?2:0;
  function frame(){
    const points=guides.flatMap(g=>g.points), a=axis();
    const xs=points.map(p=>p[a]),ys=points.map(p=>p[1]);
    const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
    framing={x:(minX+maxX)/2,y:(minY+maxY)/2,s:Math.min(350/Math.max(.08,maxX-minX),168/Math.max(.08,maxY-minY))};
  }
  const xy=p=>[210+(p[axis()]-framing.x)*framing.s,110-(p[1]-framing.y)*framing.s];
  function draw(){
    if(!guides.length)return;
    ctx.fillStyle='#10191b';ctx.fillRect(0,0,420,220);
    guides.forEach((g,i)=>{
      const active=i===+guide.value;
      ctx.beginPath();
      g.points.forEach((p,j)=>ctx[j?'lineTo':'moveTo'](...xy(p)));
      ctx.strokeStyle=active?'#74e7c8':'#546b63';ctx.lineWidth=active?3:1.5;ctx.stroke();
      if(!active)return;
      g.points.forEach((p,j)=>{
        ctx.beginPath();ctx.arc(...xy(p),j?6:4,0,Math.PI*2);
        ctx.fillStyle=j?'#ffc168':'#82948b';ctx.fill();
      });
    });
  }
  const editCount=()=>edits.length+' guide edit'+(edits.length===1?'':'s');
  function cancelStroke(){
    if(!stroke) return false;
    const {id,guide,base}=stroke;
    stroke=null;
    guides[guide]=base;
    if(canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    status.textContent='Drag canceled · '+editCount()+' kept.';
    return true;
  }
  function invalidate(){
    cancelStroke();
    revision++;edits.length=0;guides=[];
    canvas.hidden=true;guide.disabled=true;el('view').disabled=true;
    status.textContent='Open a fresh preview to edit guides.';
  }
  el('show').onclick=async()=>{
    const options=getSpec();if(!options)return;
    if(cancelStroke()) draw();
    const requested=revision;
    el('show').disabled=true;
    try{
      const {createCharacter}=await import('./character-workflow.mjs');
      await (await import('./human.mjs')).prepareHuman(options);
      if(requested!==revision) return;
      guides=createCharacter(options).groom.guides;
      guide.replaceChildren(...guides.map((_,i)=>new Option('Guide '+(i+1),i)));
      guide.disabled=el('view').disabled=false;canvas.hidden=false;
      status.textContent='Drag a gold point. The gray root stays pinned.';
      frame();draw();
    }catch(e){if(requested===revision)status.textContent=e.message;}
    finally{el('show').disabled=false;}
  };
  guide.onchange=()=>{cancelStroke();draw();};
  el('view').onchange=()=>{if(guides.length){cancelStroke();frame();draw();}};
  el('reset').onclick=()=>{invalidate();onEdit();};
  const position=e=>{
    const r=canvas.getBoundingClientRect();
    return [(e.clientX-r.left)*420/r.width,(e.clientY-r.top)*220/r.height];
  };
  canvas.onpointerdown=e=>{
    if(stroke||!guides.length||edits.length>=64)return;
    const id=+guide.value,p=position(e),list=guides[id].points;
    let point=0,distance=17;
    list.slice(1).forEach((v,i)=>{
      const t=xy(v),d=Math.hypot(t[0]-p[0],t[1]-p[1]);
      if(d<distance){point=i+1;distance=d;}
    });
    if(!point)return;
    canvas.setPointerCapture(e.pointerId);
    stroke={id:e.pointerId,guide:id,point,origin:p,base:guides[id],delta:[0,0,0]};
  };
  canvas.onpointermove=e=>{
    if(stroke?.id!==e.pointerId)return;
    const p=position(e),d=stroke.delta;
    d[axis()]=(p[0]-stroke.origin[0])/framing.s;d[1]=-(p[1]-stroke.origin[1])/framing.s;
    guides[stroke.guide]=editGuide(stroke.base,stroke.point,d);
    draw();
  };
  function finish(e,cancel){
    if(stroke?.id!==e.pointerId)return;
    if(cancel){cancelStroke();draw();return;}
    const {guide,point,delta}=stroke;
    stroke=null;
    if(Math.hypot(...delta)<1e-5)return;
    edits.push({guide,point,delta});
    onEdit();
    status.textContent=editCount()+' · applied when creating';
  }
  canvas.onpointerup=e=>finish(e,false);
  canvas.onpointercancel=e=>finish(e,true);
  canvas.onlostpointercapture=e=>finish(e,true);
  return {edits,invalidate};
}
