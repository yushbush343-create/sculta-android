import test from 'node:test';
import assert from 'node:assert/strict';
import {AUDIO_PRESETS} from '../app/src/main/assets/js/vfx-audio-library.mjs';
import {newFlipbook,normalizeFlipbook,frameOf,timeline,erase,straight,between,camera,drawingMesh,showKeys,limit,soundtrack,taper} from '../app/src/main/assets/js/flipbook-core.mjs';
import {createAnimationTrack,sampleAnimationTrack} from '../app/src/main/assets/js/animation-core.mjs';
import {createProject,parseProject,serializeProject} from '../app/src/main/assets/js/project-core.mjs';
import {encodeGif} from '../app/src/main/assets/js/gif.mjs';

const line=(a,b,more)=>frameOf({strokes:[{points:[a,b],...more}]}).strokes[0],near=(a,b)=>a.forEach((x,i)=>assert.ok(Math.abs(x-b[i])<1e-6,a+' is not '+b));

test('a flipbook survives saving in a project and refuses bad drawings',()=>{
  const book=normalizeFlipbook({...newFlipbook(),frames:[{strokes:[{points:[[0,0],[.1,.2,.3]],color:'#FF8800',fill:true}],hold:3},{strokes:[]}]});
  const project=createProject({name:'x',script:'box()',workspace:{position:[1,1,1],target:[0,0,0],flipbook:book}});
  assert.deepEqual(parseProject(serializeProject(project)).workspace.flipbook,book); assert.deepEqual(timeline(book),[0,0,0,1]);
  assert.equal(createProject({name:'x',script:'box()',workspace:{position:[1,1,1],target:[0,0,0]}}).workspace.flipbook,undefined);
  for(const [wrong,words] of [[{strokes:[{points:[]}]},/points/],[{strokes:[{points:[[0,NaN]]}]},/point/],[{strokes:[{points:[[0,0]],color:'red'}]},/Color/],[{strokes:[{points:[[0,0]],layer:'x'}]},/layer/],[{strokes:[],hold:0},/Hold/]]) assert.throws(()=>frameOf(wrong),words);
  assert.throws(()=>normalizeFlipbook({...book,fps:0}),/Frames/); assert.throws(()=>limit({...book,frames:[]}),/frames/);
});
test('the rubber cuts a line in two, removes fills whole and leaves the rest alone',()=>{
  const s=line([-.5,0],[.5,0]),cut=erase([s],[0,0],.1); assert.equal(cut.length,2);
  assert.ok(cut[0].points.at(-1)[0]<-.1&&cut[1].points[0][0]>.1); assert.equal(cut[0].points.length,2); assert.equal(s.points.length,2);
  const same=[s]; assert.equal(erase(same,[0,.4],.1),same); assert.deepEqual(erase([{...s,fill:true}],[0,0],.1),[]);
  assert.equal(straight(Array.from({length:50},(_,i)=>[i/50,0,0])).length,2);
});
test('in-betweens move strokes evenly and blend colour',()=>{
  const a={hold:1,strokes:[line([0,0],[1,0],{color:'#000000'})]},b={hold:1,strokes:[line([0,1],[1,1],{color:'#ffffff'}),line([0,0],[0,1])]},mid=between(a,b,3);
  assert.equal(mid.length,3); near(mid[1].strokes[0].points[0],[0,.5,0]); near(mid[1].strokes[0].points.at(-1),[1,.5,0]); assert.equal(mid[1].strokes[0].color,'#808080');
  assert.deepEqual(mid.map(f=>f.strokes.length),[1,2,2]); assert.throws(()=>between(a,b,0));
});
test('the turned page places points where it sees them',()=>{
  for(const [turn,tilt] of [[0,0],[90,0],[37,-50]]) { const c=camera(turn,tilt); near(c.see(c.place(.3,-.2,.1)),[.3,-.2,.1]); }
  near(camera().place(.3,.2,.1),[.3,.2,.1]); near(camera(90,0).place(0,0,1),[1,0,0]);
});
test('a drawing becomes coloured geometry and each frame shows only in its own time',()=>{
  const m=drawingMesh([line([0,0],[1,0],{color:'#ff0000'}),frameOf({strokes:[{points:[[0,0],[1,0],[1,1],[0,1]],fill:true}]}).strokes[0]],2);
  assert.equal(m.colors.length,m.positions.length); assert.equal(m.normals.length,m.positions.length); assert.ok(m.positions.every(Number.isFinite)&&Math.max(...m.indices)<m.positions.length/3); assert.equal(m.colors[0],1);
  const dot=drawingMesh([frameOf({strokes:[{points:[[0,0]]}]}).strokes[0]]); assert.ok(dot.indices.length>0);
  const on=(keys,t)=>sampleAnimationTrack(createAnimationTrack('a',keys,true),t).scale[0]===1;
  const first=showKeys([[0,2]],5,10,[0,0,0]),middle=showKeys([[2,3]],5,10,[0,0,0]),last=showKeys([[3,5]],5,10,[0,0,0]);
  for(const [t,want] of [[0,0],[.15,0],[.2,1],[.29,1],[.3,2],[.45,2],[.5,2]]) assert.deepEqual([first,middle,last].map(k=>on(k,t)),[0,1,2].map(i=>i===want),String(t));
});
test('GIF bytes decode back to the same colours and timing',async()=>{
  const width=37,height=29,frames=[0,1,2].map(f=>Uint8ClampedArray.from({length:width*height*4},(_,i)=>i%4===3?255:((i>>2)*(f+3)+i%4*70)%7<3?0:255)),g=await encodeGif({width,height,fps:12,frameCount:3,frameAt:i=>frames[i]});
  let p=13+3*(2<<(g[10]&7)),seen=0,time=0; const palette=g.slice(13,p); p+=19;
  while(g[p]===0x21) {
    time+=g[p+4]|g[p+5]<<8; p+=8; assert.equal(g[p],0x2c); p+=10; const bits=g[p++],data=[]; while(g[p]) { data.push(...g.slice(p+1,p+1+g[p])); p+=g[p]+1; } p++;
    const clear=1<<bits;let size=bits+1,table=[],pos=0,last=null;const out=[],reset=()=>{ table=Array.from({length:clear+2},(_,i)=>[i]); size=bits+1; last=null; };
    for(;;) { let code=0; for(let i=0;i<size;i++,pos++) code|=(data[pos>>3]>>(pos&7)&1)<<i; if(code===clear) { reset(); continue; } if(code===clear+1) break;
      const entry=code<table.length?table[code]:[...last,last[0]]; out.push(...entry); if(last&&table.length<4096) table.push([...last,entry[0]]); if(table.length===1<<size&&size<12) size++; last=entry; }
    assert.equal(out.length,width*height); out.forEach((c,i)=>{ for(let k=0;k<3;k++) assert.equal(palette[3*c+k],frames[seen][4*i+k]); }); seen++;
  }
  assert.equal(seen,3); assert.equal(time,25); assert.equal(g[p],0x3b);
});
test('pressure, thin ends and sounds survive the tools',()=>{
  const pen=frameOf({strokes:[{points:[[0,0,0,.2],[.1,0,0,1],[.2,0]]}],sound:AUDIO_PRESETS[0].id});
  assert.deepEqual(pen.strokes[0].points.map(p=>p[3]),[.2,1,1]); assert.throws(()=>frameOf({strokes:[],sound:'nope'}),/Unknown audio/);
  assert.equal(straight([[0,0,0,.2],[.1,0,0,1],[.2,0,0,.2]]).length,3); assert.equal(straight([[0,0,0,1],[.1,0,0,1],[.2,0,0,1]]).length,2);
  const thin=taper([[0,0,0],[1,0,0]]); assert.equal(thin[0][3],.1); assert.equal(thin[8][3],1); assert.equal(thin.at(-1)[3],.1);
  const mid=between(pen,frameOf({strokes:[{points:[[0,1],[.2,1]]}]}),1)[0]; assert.ok(mid.strokes[0].points.every(p=>p.length===4&&p.every(Number.isFinite))); assert.equal(mid.sound,undefined);
  const wide=m=>Math.max(...m.positions.filter((_,i)=>i%3===1)); assert.ok(wide(drawingMesh([{...pen.strokes[0],points:[[0,0,0,.2],[1,0,0,.2]]}]))<.3*wide(drawingMesh([{...pen.strokes[0],points:[[0,0,0],[1,0,0]]}])));
  const book={...newFlipbook(),fps:10,frames:[{hold:5,strokes:[]},{hold:5,strokes:[],sound:AUDIO_PRESETS[0].id}]},track=soundtrack(normalizeFlipbook(book),8000);
  assert.equal(track.left.length,8000); assert.ok(track.left.slice(0,4000).every(x=>x===0)); assert.ok(track.left.slice(4000).some(x=>Math.abs(x)>.01)); assert.equal(soundtrack(newFlipbook()),null);
});
