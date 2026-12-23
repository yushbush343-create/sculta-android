// Drag strip for the selected camera's keys (upper lane) and the cuts (lower lane).
// The time fields and buttons remain the keyboard route to the same edits.
import {moveKey,moveShot} from './cinematic.mjs';

const SVG='http://www.w3.org/2000/svg',WIDTH=1000,EDGE=20,HEIGHT=88,GRAB=22;
export const timeToX=(time,duration)=>EDGE+time/duration*(WIDTH-2*EDGE);
export const xToTime=(x,duration)=>Math.min(1,Math.max(0,(x-EDGE)/(WIDTH-2*EDGE)))*duration;

export function createStrip({sequence,camera,commit,pick,report}){
  const svg=document.createElementNS(SVG,'svg');
  for(const [name,value] of Object.entries({viewBox:`0 0 ${WIDTH} ${HEIGHT}`,preserveAspectRatio:'none',width:'100%',height:HEIGHT,
    role:'img','aria-label':'Camera keys and cuts timeline'})) svg.setAttribute(name,value);
  svg.dataset.c='strip';
  svg.style.touchAction='none';
  let drag=null;
  function rect(x,y,width,height,opacity){
    const node=document.createElementNS(SVG,'rect');
    for(const [name,value] of Object.entries({x,y,width,height,fill:'currentColor','fill-opacity':opacity})) node.setAttribute(name,value);
    svg.append(node);
    return node;
  }
  function items(){
    const s=sequence(),keys=s.cameras.find(c=>c.id===camera())?.keys??[];
    return [...keys.map(k=>({lane:0,time:k.time})),...s.shots.map((shot,index)=>({lane:1,time:shot.start,index})).slice(1)];
  }
  let drawn=[];
  function draw(){
    drag=null;
    svg.replaceChildren();
    rect(0,4,WIDTH,38,.08);rect(0,46,WIDTH,38,.08);
    drawn=items().map(item=>{
      const node=rect(timeToX(item.time,sequence().duration)-9,8+item.lane*42,18,30,.9);
      node.dataset.lane=item.lane?'cut':'key';
      node.dataset.time=item.time;
      return {...item,node};
    });
  }
  svg.onpointerdown=event=>{
    const box=svg.getBoundingClientRect(),x=event.clientX-box.left,lane=event.clientY-box.top<box.height/2?0:1;
    const distance=item=>Math.abs(timeToX(item.time,sequence().duration)/WIDTH*box.width-x);
    const item=drawn.filter(i=>i.lane===lane&&distance(i)<=GRAB).sort((a,b)=>distance(a)-distance(b))[0];
    if(!item) return;
    drag={item,start:event.clientX,time:item.time,moved:false};
    svg.setPointerCapture(event.pointerId);
  };
  svg.onpointermove=event=>{
    if(!drag) return;
    drag.moved||=Math.abs(event.clientX-drag.start)>4;
    if(!drag.moved) return;
    const box=svg.getBoundingClientRect(),duration=sequence().duration;
    drag.time=xToTime((event.clientX-box.left)/box.width*WIDTH,duration);
    drag.item.node.setAttribute('x',timeToX(drag.time,duration)-9);
  };
  svg.onpointerup=()=>{
    if(!drag) return;
    const {item,time,moved}=drag;
    drag=null;
    if(!moved) return pick(item.time);
    try{
      const next=item.lane?moveShot(sequence(),item.index,time):moveKey(sequence(),camera(),item.time,time);
      commit(next);
    }catch(error){draw();report(error.message);}
  };
  svg.onpointercancel=draw;
  return {element:svg,draw};
}
