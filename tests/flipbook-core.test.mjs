import test from 'node:test';
import assert from 'node:assert/strict';
import {AUDIO_PRESETS} from '../app/src/main/assets/js/vfx-audio-library.mjs';
import {newFlipbook,normalizeFlipbook,frameOf,timeline,erase,straight,between,camera,drawingMesh,showKeys,limit,mixer,taper,FLIP_LIMITS,packFlipbook,editLayer,editTrack,trackOf,paintStrokes,ticksTo,loudness} from '../app/src/main/assets/js/flipbook-core.mjs';
import {createAnimationTrack,sampleAnimationTrack} from '../app/src/main/assets/js/animation-core.mjs';
import {createProject,parseProject,serializeProject} from '../app/src/main/assets/js/project-core.mjs';
import {parseWav,toWav} from '../app/src/main/assets/js/audio-core.mjs';
import {encodeGif} from '../app/src/main/assets/js/gif.mjs';

const line=(a,b,more)=>frameOf({strokes:[{points:[a,b],...more}]}).strokes[0],near=(a,b)=>a.forEach((x,i)=>assert.ok(Math.abs(x-b[i])<1e-6,a+' is not '+b));

test('a flipbook survives saving in a project and refuses bad drawings',()=>{
  const book=normalizeFlipbook({...newFlipbook(),frames:[{strokes:[{points:[[0,0],[.1,.2,.3]],color:'#FF8800',fill:true}],hold:3},{strokes:[]}]});
  const project=createProject({name:'x',script:'box()',workspace:{position:[1,1,1],target:[0,0,0],flipbook:book}});
  assert.deepEqual(normalizeFlipbook(parseProject(serializeProject(project)).workspace.flipbook),book); assert.deepEqual(timeline(book),[0,0,0,1]);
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
  const book={...newFlipbook(),fps:10,frames:[{hold:5,strokes:[]},{hold:5,strokes:[],sound:AUDIO_PRESETS[0].id}]},track=mixer(normalizeFlipbook(book),null,8000),{left}=track.block(0,8000);
  assert.equal(track.length,8000); assert.ok(left.slice(0,4000).every(x=>x===0)); assert.ok(left.slice(4000).some(x=>Math.abs(x)>.01)); assert.equal(mixer(newFlipbook()),null); assert.equal(mixer(normalizeFlipbook({...book,cue:0}),null,8000),null);
});

const b64=bytes=>Buffer.from(bytes).toString('base64'),pcmOf=t=>parseWav(new Uint8Array(Buffer.from(t.data,'base64')));
const tone=(seconds,rate,f=440)=>Float32Array.from({length:Math.round(seconds*rate)},(_,i)=>.5*Math.sin(i/rate*f*2*Math.PI));
test('a version 1 film keeps its drawing order, its depth in the scene and its music',()=>{
  const pcm=new Int16Array(16000).map((_,i)=>8000*Math.sin(i/10)),old={version:1,fps:12,page:'wide',paper:'#ffffff',frames:[{hold:24,strokes:['front','back','middle'].map((layer,i)=>({points:[[0,0,i/10]],color:'#00000'+i,width:.1,layer}))}],music:{name:'song.mp3',data:b64(new Uint8Array(pcm.buffer))}};
  const book=normalizeFlipbook(old); assert.equal(book.version,2); assert.deepEqual(book.layers.map(l=>l.id),['back','middle','front']);
  const painted=layers=>{ const log=[],plain={save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},quadraticCurveTo(){},stroke(){ log.push(+plain.strokeStyle.at(-1)); }}; paintStrokes(plain,book.frames[0].strokes,{width:16,height:9,layers}); return log; };
  assert.deepEqual(painted(book.layers),[1,2,0]); // back, middle, front whatever was drawn first or nearer
  const z=i=>{ const m=drawingMesh([book.frames[0].strokes[i]],1,book.layers),all=m.positions.filter((_,k)=>k%3===2); return (Math.min(...all)+Math.max(...all))/2-i/10; }; [[0,.012],[1,-.012],[2,0]].forEach(([i,want])=>assert.ok(Math.abs(z(i)-want)<1e-6,z(i)));
  const moved=editLayer(book,'front',{place:1}); assert.deepEqual(painted(moved.layers),[0,1,2]); assert.deepEqual(painted(editLayer(book,'back',{hidden:true}).layers),[2,0]);
  const mix=mixer(book,pcmOf,16000),{left,right}=mix.block(0,32000); assert.equal(mix.length,32000); assert.ok(Math.abs(left[500]-pcm[500]/32768)<1e-6); assert.equal(left[16005],0); assert.deepEqual(left,right);
  assert.throws(()=>normalizeFlipbook({...old,music:{name:'x',data:'<b>'}}),/broken/); assert.throws(()=>normalizeFlipbook({...old,version:3}),/another version/);
});
test('layers can be named, moved, hidden and removed in every frame',()=>{
  let book=normalizeFlipbook({...newFlipbook(),frames:[{strokes:[{points:[[0,0]],layer:'back'},{points:[[0,0]]}]},{strokes:[]}]}); const was=structuredClone(book);
  const next=editLayer(book,undefined,{name:'Hair'}); assert.deepEqual(next.layers.at(-1),{id:'layer-4',name:'Hair'}); assert.deepEqual(book,was);
  assert.equal(frameOf({strokes:[{points:[[0,0]],layer:'layer-4'}]},next.layers).strokes[0].layer,'layer-4'); assert.throws(()=>frameOf({strokes:[{points:[[0,0]],layer:'layer-4'}]}),/Choose a layer/);
  const gone=editLayer(next,'back',{remove:true}); assert.deepEqual(gone.frames.map(f=>f.strokes.length),[1,0]); assert.deepEqual(normalizeFlipbook(JSON.parse(JSON.stringify(packFlipbook(gone)))),gone);
  for(const [id,change,words] of [['nope',{},/Choose a layer/],['back',{name:' '},/name/],['back',{place:9},/Place/]]) assert.throws(()=>editLayer(book,id,change),words);
  for(const id of ['back','middle']) book=editLayer(book,id,{remove:true}); assert.throws(()=>editLayer(book,'front',{remove:true}),/layers/); while(book.layers.length<FLIP_LIMITS.layers) book=editLayer(book); assert.throws(()=>editLayer(book),/layers/);
});
test('3,600 frames share their drawings: small file, same film back, quick edits',()=>{
  const ground=frameOf({strokes:[{points:Array.from({length:60},(_,i)=>[i/60,0]),layer:'back'}]}).strokes[0],poses=Array.from({length:24},(_,k)=>[ground,...frameOf({strokes:[{points:Array.from({length:40},(_,i)=>[i/40,k/24])}]}).strokes]);
  const film=n=>normalizeFlipbook({...newFlipbook(),frames:Array.from({length:n},(_,i)=>({hold:1,strokes:poses[i%24]}))}),book=film(3600),size=b=>JSON.stringify(packFlipbook(b)).length;
  assert.ok(size(book)<200000&&JSON.stringify(book).length>5e6,String(size(book))); assert.ok(size(book)<size(film(300))+3300*40);
  const time=performance.now(),back=normalizeFlipbook(JSON.parse(JSON.stringify(packFlipbook(book)))),took=performance.now()-time; assert.deepEqual(back,book); assert.equal(new Set(back.frames.map(f=>f.strokes)).size,24); assert.ok(took<1000,took+' ms');
  const faster=normalizeFlipbook({...back,fps:24}); assert.equal(faster.frames[30].strokes,faster.frames[6].strokes); assert.equal(ticksTo(back,1000),1000); assert.equal(timeline(back).length,3600);
  assert.throws(()=>film(6001),/frames/); const packed=packFlipbook(book); assert.throws(()=>normalizeFlipbook({...packed,frames:[{hold:1,strokes:[99]}]}),/missing/);
  assert.throws(()=>normalizeFlipbook({...newFlipbook(),frames:Array.from({length:251},(_,k)=>({strokes:[{points:Array.from({length:600},(_,i)=>[i/600,k/300])}]}))}),/full/);
});
test('sound tracks mix with their own trim, level and mute, and stay exact ten minutes in',()=>{
  const rate=48000,l=tone(2,rate),r=tone(2,rate,1000),wav=b64(toWav(l,r,rate)),track=(id,more)=>trackOf({id,name:id,kind:'dialogue',seconds:2,data:wav,...more});
  const book=normalizeFlipbook({...newFlipbook(),frames:Array.from({length:120},()=>({hold:60,strokes:[]})),tracks:[track('a',{start:599,from:.5,to:1.25,gain:.5}),track('b',{start:1,mute:true}),track('c',{start:3,kind:'ambience'})]});
  const mix=mixer(book,pcmOf); assert.equal(mix.length,600*rate); const {left,right}=mix.block(599*rate-10,rate+10);
  assert.ok(left.slice(0,10).every(x=>x===0)); for(const i of [0,1,777,35999]) { assert.ok(Math.abs(left[10+i]-.5*l[rate/2+i])<1e-4); assert.ok(Math.abs(right[10+i]-.5*r[rate/2+i])<1e-4); } assert.equal(left[10+36000],0); assert.ok(mix.block(rate,rate).left.every(x=>x===0));
  const whole=mix.block(3*rate,rate),parts=[0,1,2,3].map(k=>mix.block(3*rate+k*12000,12000).left); assert.deepEqual(Float32Array.from(parts.flatMap(p=>[...p])),whole.left);
  assert.deepEqual(normalizeFlipbook(JSON.parse(JSON.stringify(packFlipbook(book)))),book); assert.deepEqual(loudness({rate,channels:[l]},0,2,4).map(x=>Math.round(x*100)/100),[.5,.5,.5,.5]);
  assert.equal(editTrack(book,'b',{mute:false}).tracks[1].mute,undefined); assert.equal(editTrack(book,'a',{remove:true}).tracks.length,2);
  for(const [change,words] of [[{from:1.5},/trim/i],[{gain:3},/Level/],[{start:-1},/Start/],[{kind:'x'},/broken/]]) assert.throws(()=>editTrack(book,'a',change),words); assert.throws(()=>editTrack(book,'zz',{}),/Choose a sound/);
  assert.throws(()=>limit({...book,tracks:[600,301].map((seconds,i)=>trackOf({id:'t'+i,name:'x',kind:'effects',seconds,data:'AAAA'}))}),/15 minutes/);
});
