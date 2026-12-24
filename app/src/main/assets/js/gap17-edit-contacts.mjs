// Exclusive edit ownership for captured paint/weight contacts. This only
// arbitrates input; the owning editor performs the real edit and rollback.
export class EditContactGesture {
 constructor(handlers){
  this.h=handlers;this.contacts=new Map();
  this.profile=null;this.editId=null;this.oneId=null;this.pair=null;
 }
 get active(){return this.contacts.size>0;}
 measure(){
  const [a,b]=this.contacts.values();
  return a&&b?{distance:Math.max(1,Math.hypot(b.x-a.x,b.y-a.y)),angle:Math.atan2(b.y-a.y,b.x-a.x),midpoint:{x:(a.x+b.x)/2,y:(a.y+b.y)/2}}:null;
 }
 stopEdit(cancel,end){
  if(this.editId===null)return;
  this.editId=null;this.h.finish(cancel,end);
 }
 down(e){
  if(e.button!==0&&!(e.pointerType==='pen'&&e.button===5))return;
  const id=e.pointerId,type=e.pointerType;
  if(this.contacts.has(id))this.cancelAll();
  const firstType=this.contacts.values().next().value?.type;
  if(firstType&&firstType!=='touch')return;
  if(firstType==='touch'&&type==='mouse')return;
  if(this.contacts.size>=10)return;
  if(firstType==='touch'&&type==='pen')this.cancelAll(); // pen takes priority over palm-first contact
  if(!this.active)this.profile={...this.h.profile()};
  if(!this.h.capture(e)){if(!this.active)this.profile=null;return;}
  this.contacts.set(id,{x:e.clientX,y:e.clientY,type});
  if(this.contacts.size>1){
   this.stopEdit(true);this.oneId=null;this.pair=this.measure();return;
  }
  if(type==='touch'&&this.h.canNavigate&&this.profile.one!=='edit')this.oneId=id;
  else{this.editId=id;this.h.start(e);}
 }
 move(e){
  const current=this.contacts.get(e.pointerId);
  if(!current)return;
  if(current.type==='pen'&&!e.buttons&&e.pressure===0){this.up(e,true);return;}
  const dx=e.clientX-current.x,dy=e.clientY-current.y;
  current.x=e.clientX;current.y=e.clientY;
  if(this.contacts.size>1){
   const next=this.measure(),previous=this.pair;this.pair=next;
   if(this.h.canNavigate&&this.profile.two!=='none'&&previous&&next)this.h.two(previous,next,this.profile);
  }else if(this.oneId===e.pointerId)this.h.one(dx,dy,this.profile);
  else if(this.editId===e.pointerId)this.h.edit(e);
 }
 up(e,cancel=false){
  const id=e.pointerId;
  if(!this.contacts.delete(id))return;
  try{
   if(this.editId===id)this.stopEdit(cancel,e);
  }finally{
   if(this.oneId===id)this.oneId=null;
   this.pair=this.measure();
   if(!this.active)this.profile=null;
   this.h.release(id);
  }
 }
 cancelAll(){
  const ids=[...this.contacts.keys()];
  this.contacts.clear();this.profile=null;this.oneId=null;this.pair=null;
  try{this.stopEdit(true);}
  finally{for(const id of ids)this.h.release(id);}
 }
}

// A tap must remain short and belong to the same interaction mode from down
// to up. A multi-touch sequence or out-and-back drag is never a pick.
export class PickContactGesture{
 constructor(){this.ids=new Set();this.candidate=null;}
 down(e,tool,tap='select'){
  const id=e.pointerId;
  if(this.ids.has(id))this.cancel(e);
  this.ids.add(id);
  if(this.ids.size!==1||e.button!==0||e.isPrimary===false){this.candidate=null;return;}
  if(e.pointerType==='touch'&&tap==='none'){this.candidate=null;return;}
  this.candidate={id,tool,x:e.clientX,y:e.clientY};
 }
 move(e){
  const c=this.candidate;
  if(c?.id===e.pointerId&&Math.hypot(e.clientX-c.x,e.clientY-c.y)>7)this.candidate=null;
 }
 up(e,tool){
  this.move(e);
  const c=this.candidate;
  this.ids.delete(e.pointerId);
  if(c?.id!==e.pointerId)return false;
  this.candidate=null;
  return c.tool===tool;
 }
 cancel(e){
  this.ids.delete(e.pointerId);
  if(this.candidate?.id===e.pointerId)this.candidate=null;
 }
 clear(){this.ids.clear();this.candidate=null;}
}
