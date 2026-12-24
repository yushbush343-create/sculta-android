// The behaviour graph drawn: each step a box to drag, each "Then" and "On event" an arrow. It edits the same steps as the
// list above it; a box's place is kept on its step as pos [x,y].
const W=112,H=44,SVG='http://www.w3.org/2000/svg';
const node=(tag,attributes={},...children)=>{const n=document.createElementNS(SVG,tag);for(const [k,v] of Object.entries(attributes)) n.setAttribute(k,v);n.append(...children);return n;};
const parts=text=>String(text??'').split(',').map(s=>s.trim()).filter(Boolean);
const label=(step,i)=>step.name||String(i+1);
const place=(step,i)=>step.pos??[8+(i%2)*176,44+i*88];

// steps(): the live list; changed(): redraw whatever else shows it; report(text): say something.
export function installBehaviourCanvas(host,{steps,changed,report}){
  host.innerHTML=`<summary>Behaviour graph</summary>
    <p class="graph-help">Drag a box to move it. To connect: choose the kind of arrow, select the box it leaves, press Connect, then tap the box it goes to. Tap an arrow's label to select it.</p>
    <div class="graph-fields"><label>Arrow<select data-g="kind"><option value="next">Then</option><option value="on">On event</option></select></label>
      <label>Weight or event<input data-g="value" maxlength="40" placeholder="1, or hit"></label></div>
    <div class="graph-actions"><button data-g="connect">Connect</button><button data-g="unlink">Delete arrow</button><button data-g="undo">Undo graph edit</button></div>
    <div class="behaviour-scroll"></div>`;
  const kind=host.querySelector('[data-g=kind]'),value=host.querySelector('[data-g=value]'),scroll=host.querySelector('.behaviour-scroll'),past=[];
  let selected=null,edge=null,linking=false;
  const remember=()=>{past.push(JSON.stringify(steps()));if(past.length>32) past.shift();};
  const done=()=>{changed();draw();};

  function connect(from,to){
    const list=steps(),source=list[from],key=kind.value,target=to<0?['end','back'][-1-to]:label(list[to],to);
    let entry;
    if(key==='on'){
      const event=value.value.trim();
      if(!/^[^,=@]+$/.test(event)) throw Error('Type the event’s name first.');
      entry=event+'='+target;
    }else{
      const weight=value.value.trim()||'1';
      if(!(+weight>0)) throw Error('A weight is a number above 0.');
      entry=target+':'+ +weight;
    }
    remember();
    // Naming a step by its number keeps what already refers to it that way.
    if(to>=0) list[to].name=target;
    const same=part=>key==='on'?part.split('=')[0].trim()===entry.split('=')[0]:part.split(':')[0].trim()===target;
    source[key]=[...parts(source[key]).filter(p=>!same(p)),entry].join(', ');
  }
  function tap(i){
    if(linking){
      linking=false;
      try{connect(selected,i);report('Connected.');}catch(error){report(error.message);}
    }else selected=i<0?null:i;
    edge=null;done();
  }
  function drag(group,i,event){
    const list=steps(),start=place(list[i],i),from=[event.clientX,event.clientY];let at=null;
    group.setPointerCapture(event.pointerId);
    group.onpointermove=e=>{
      const d=[e.clientX-from[0],e.clientY-from[1]];
      if(!at&&Math.hypot(...d)<6) return;
      at=start.map((v,k)=>Math.round(Math.min(900,Math.max(0,v+d[k]))));
      group.setAttribute('transform',`translate(${at})`);
    };
    group.onpointerup=group.onpointercancel=e=>{
      group.onpointermove=group.onpointerup=group.onpointercancel=null;
      if(!at) return e.type==='pointerup'?tap(i):undefined;
      remember();list[i].pos=at;linking=false;done();
    };
  }
  function draw(){
    const list=steps(),boxes=list.map(place),lowest=Math.max(...boxes.map(b=>b[1]))+H+24;
    // end and back are places to go, not steps.
    const ends=[[8,lowest],[178,lowest]],width=Math.max(300,...boxes.map(b=>b[0]+W+8)),height=lowest+H+8;
    const names=new Map(list.map((s,i)=>[label(s,i),i])),where=name=>names.has(name)?names.get(name):name==='end'?-1:name==='back'?-2:null;
    const box=i=>i<0?ends[-1-i]:boxes[i],arrows=[];
    list.forEach((s,i)=>{
      for(const part of parts(s.next)){const [name,weight='1']=part.split(':').map(x=>x.trim());arrows.push({i,to:where(name),key:'next',part,text:'×'+weight});}
      for(const part of parts(s.on)){const [event,name]=part.split('=').map(x=>x.trim());arrows.push({i,to:where(name),key:'on',part,text:event});}
      // With no "Then", the step below follows.
      if(!parts(s.next).length&&list[i+1]) arrows.push({i,to:i+1,key:'fall',text:''});
    });
    const svg=node('svg',{width,height,viewBox:`0 0 ${width} ${height}`,role:'group','aria-label':'Behaviour graph'});
    svg.append(node('defs',{},node('marker',{id:'behaviour-arrow',viewBox:'0 0 8 8',refX:8,refY:4,markerWidth:8,markerHeight:8,orient:'auto'},node('path',{d:'M0 0L8 4L0 8z',class:'behaviour-head'}))));
    const seen=new Map(),labels=[];
    for(const a of arrows){
      if(a.to===null) continue;
      const from=box(a.i),to=box(a.to),centre=b=>[b[0]+W/2,b[1]+H/2],p=centre(from),q=centre(to);
      // Arrows between the same two boxes bow by different amounts, to either side by direction.
      const pair=a.i+'>'+a.to,n=seen.get(pair)??0;seen.set(pair,n+1);
      const d=[q[0]-p[0],q[1]-p[1]],long=Math.hypot(...d),side=long?[-d[1]/long,d[0]/long]:[1,0],bow=30+56*n;
      const mid=long?[(p[0]+q[0])/2+side[0]*bow,(p[1]+q[1])/2+side[1]*bow]:[p[0]+W/2+bow,p[1]-H-bow/2];
      // Stops at the edge of the box it points to.
      const back=[mid[0]-q[0],mid[1]-q[1]],cut=Math.min(Math.abs((W/2+2)/(back[0]||1e-9)),Math.abs((H/2+2)/(back[1]||1e-9)));
      const tip=[q[0]+back[0]*cut,q[1]+back[1]*cut];
      const chosen=edge&&edge.i===a.i&&edge.key===a.key&&edge.part===a.part;
      svg.append(node('path',{d:`M${p}Q${long?mid:[mid[0],mid[1]-H]} ${long?tip:[p[0]+W/2,p[1]]}`,class:`behaviour-edge ${a.key}${chosen?' selected':''}`,'marker-end':'url(#behaviour-arrow)'}));
      if(a.text){
        // Halfway along the curve drawn above.
        const at=long?[(p[0]+2*mid[0]+tip[0])/4,(p[1]+2*mid[1]+tip[1])/4]:[p[0]+.375*W+mid[0]/2-p[0]/2,p[1]-H/2-bow/4];
        const tag=node('g',{class:`behaviour-label ${a.key}${chosen?' selected':''}`,transform:`translate(${at})`,role:'button',tabindex:0,
          'aria-label':`${a.key==='on'?'On '+a.text:'Then, weight '+a.text.slice(1)}: ${label(list[a.i],a.i)} to ${a.to<0?['end','back'][-1-a.to]:label(list[a.to],a.to)}`},
          node('rect',{x:-22,y:-14,width:44,height:28,rx:6}),node('text',{y:4},a.text.slice(0,8)));
        tag.onclick=()=>{edge={i:a.i,key:a.key,part:a.part};selected=null;linking=false;done();};
        tag.onkeydown=e=>{if(e.key==='Enter') tag.onclick();};
        labels.push(tag);
      }
    }
    for(const i of [...list.keys(),-1,-2]){
      const s=list[i],group=node('g',{class:`behaviour-node${i===selected?' selected':''}${i<0?' terminal':''}`,transform:`translate(${box(i)})`,role:'button',tabindex:0,
        'aria-label':i<0?['end','back'][-1-i]:`Step ${label(s,i)}`},
        node('rect',{width:W,height:H,rx:8}),node('text',{x:W/2,y:i<0?27:19},i<0?['end','back'][-1-i]:label(s,i).slice(0,13)));
      if(i>=0){
        group.append(node('text',{x:W/2,y:35,class:'behaviour-detail'},`${i?'':'start · '}${s.duration} s${s.speed?` · ${s.speed} m/s`:''}${s.gesture?' · '+s.gesture:''}`));
        group.onpointerdown=e=>drag(group,i,e);
      }else group.onclick=()=>{if(linking) tap(i);};
      group.onkeydown=e=>{if(e.key==='Enter') tap(i);};
      svg.append(group);
    }
    svg.append(...labels);
    const {scrollLeft,scrollTop}=scroll;scroll.replaceChildren(svg);Object.assign(scroll,{scrollLeft,scrollTop});
  }
  host.querySelector('[data-g=connect]').onclick=()=>{
    if(selected===null||!steps()[selected]) return report('Select the box the arrow leaves first.');
    linking=true;report('Now tap the box it goes to.');
  };
  host.querySelector('[data-g=unlink]').onclick=()=>{
    const step=edge&&steps()[edge.i];
    if(!step||edge.key==='fall') return report('Tap an arrow’s label first.');
    remember();
    const rest=parts(step[edge.key]).filter(p=>p!==edge.part).join(', ');
    if(rest) step[edge.key]=rest;else delete step[edge.key];
    edge=null;report('Arrow deleted.');done();
  };
  host.querySelector('[data-g=undo]').onclick=()=>{
    if(!past.length) return report('No graph edit to undo.');
    steps().splice(0,Infinity,...JSON.parse(past.pop()));
    selected=edge=null;linking=false;report('Graph edit undone.');done();
  };
  host.addEventListener('toggle',draw);
  // forget: another behaviour was loaded, so its edits are not this one's to undo.
  return {draw(){if(host.open) draw();},forget(){past.length=0;selected=edge=null;linking=false;}};
}
