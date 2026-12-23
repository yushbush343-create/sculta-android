import {readWear} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {loadWear,shapePoints,buildHuman,wearFile} from '../app/src/main/assets/js/human.mjs';
import {dressHuman,shownIndices,tear} from '../app/src/main/assets/js/human-wear.mjs';
import {CATALOGUE} from '../app/src/main/assets/js/human-catalogue.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import {PEOPLE} from '../app/src/main/assets/js/people.mjs';

const cloth=CATALOGUE.filter(i=>['top','bottom','dress','shoes','hat'].includes(i.kind));
await loadWear(CATALOGUE.map(i=>i.id),readWear);
const spec=extra=>({bodyType:'average',heightMeters:1.75,face:{},surface:512,rig:'full',skinColor:'#c18a62',...extra});
export function outfit(extra){const s=spec(extra),shape=shapePoints(s),body=buildHuman(s,shape).body;return {...dressHuman(s,shape,body),body,shape,spec:s};}
const at=(p,i)=>new T.Vector3(p[3*i],p[3*i+1],p[3*i+2]);

function solid(part,label){
  const weld=new Map(),id=[...Array(part.positions.length/3).keys()].map(i=>{const k=[0,1,2].map(c=>Math.round(part.positions[3*i+c]*1e6)).join();if(!weld.has(k)) weld.set(k,weld.size);return weld.get(k);}),edges=new Map();
  for(let i=0;i<part.indices.length;i+=3) for(let k=0;k<3;k++){const e=id[part.indices[i+k]]+'>'+id[part.indices[i+(k+1)%3]];edges.set(e,(edges.get(e)??0)+1);}
  // Three sheets can share a line at a collar, so each side of an edge must have as many faces as the other.
  let open=0;for(const [e,n] of edges){const [a,b]=e.split('>');if(a!==b) open+=Math.max(0,n-(edges.get(b+'>'+a)??0));}
  assert.equal(open,0,`${label} has ${open} open edges`);
}
// Share of outer cloth points more than 2 mm straight under visible skin. Beside the edge of left-out skin there is nothing to be under.
export function poke({parts,body,hidden},only){
  const ix=shownIndices(body.indices,hidden),p=body.positions,faces=[];
  for(let i=0;i<ix.length;i+=3){const t=new T.Triangle(at(p,ix[i]),at(p,ix[i+1]),at(p,ix[i+2])),c=t.getMidpoint(new T.Vector3());faces.push({t,c,r:Math.max(...[t.a,t.b,t.c].map(v=>v.distanceTo(c))),n:t.getNormal(new T.Vector3())});}
  const cells=new Map(),size=.08,key=v=>[v.x,v.y,v.z].map(c=>Math.floor(c/size));
  for(const f of faces){const [x,y,z]=key(f.c);for(let i=-1;i<2;i++) for(let j=-1;j<2;j++) for(let k=-1;k<2;k++){const q=[x+i,y+j,z+k].join();if(!cells.has(q)) cells.set(q,[]);cells.get(q).push(f);}}
  let bad=0,seen=0;const q=new T.Vector3();
  for(const part of parts) if(!only||part.kind===only) for(let i=0;i<part.outer;i+=3){
    const v=at(part.positions,i);let best=.05,depth=0;
    for(const f of cells.get(key(v).join())??[]){if(f.c.distanceTo(v)-f.r>best) continue;f.t.closestPointToPoint(v,q);const d=q.distanceTo(v);if(d<best){best=d;depth=v.clone().sub(q).dot(f.n);if(Math.abs(depth)<d*.999) depth=0;}}
    seen++;if(depth<-.002) bad++;
  }
  return bad/seen;
}

test('every piece is closed cloth with thickness, sized for Roblox, on the shared bones',()=>{
  for(const item of cloth){
    const {parts}=outfit({wear:[{id:item.id}],build:{figure:item.gender==='female'?1:-1}}),[part]=parts;
    solid(part,item.id);assert.ok(part.indices.length/3<20000&&part.indices.length/3===item.triangles);
    assert.equal(part.influences.length,part.positions.length/3);
    for(const {boneIndices,weights} of part.influences) assert.ok(Math.abs(weights.reduce((a,b)=>a+b)-1)<1e-6&&boneIndices.every(b=>b<75));
    assert.ok(part.positions.every(Number.isFinite)&&part.uvs.every(v=>v>=0&&v<=1)&&part.uvs.length/2===part.positions.length/3);
  }
});

test('clothes stay outside the visible skin on every body type and at both ends of the build sliders',()=>{
  const sets=[['tee','jeans','leather-brown'],['blouse','skirt'],['suit-jacket','suit-trousers','leather-black'],['shift-dress'],['overalls']];
  const builds=[...Object.keys(BODY_TYPES).map(bodyType=>({bodyType})),{build:{figure:1,weight:1}},{build:{figure:1,muscle:1,bust:1}},{build:{belly:1,seat:1}},{proportions:{shoulders:120,hips:80,arms:110,legs:115}}];
  let worst=0;
  for(const [n,b] of builds.entries()) for(const ids of n<6?[sets[n%5],sets[(n+2)%5]]:[sets[n%5]]){const p=poke(outfit({...b,wear:ids.map(id=>({id}))}));worst=Math.max(worst,p);assert.ok(p<.02,`${JSON.stringify(b)} ${ids}: ${(p*100).toFixed(1)}%`);}
  console.log('# worst share of cloth under skin '+(worst*100).toFixed(2)+'%');
});

test('covered skin is left out, comes back when undressed, and never leaves a gap at an opening',()=>{
  const dressed=outfit({wear:[{id:'tee'},{id:'jeans'}]}),bare=outfit({}),shown=shownIndices(dressed.body.indices,dressed.hidden);
  assert.ok(shown.length<bare.body.indices.length*.8);assert.equal(bare.hidden.length,0);
  assert.deepEqual([...dressed.body.indices],[...bare.body.indices],'the full skin stays on file');
  // Skin still reaches two centimetres past every cuff, collar and hem.
  const rim=new Map();for(let i=0;i<shown.length;i++){const a=dressed.body.rows[shown[i]],b=dressed.body.rows[shown[i%3===2?i-2:i+1]],k=a<b?a+':'+b:b+':'+a;rim.set(k,(rim.get(k)??0)+1);}
  const edge=[...rim].filter(([,n])=>n===1).map(([k])=>+k.split(':')[0]),tee=dressed.parts.find(p=>p.kind==='top'),cuff=Math.max(...tee.positions.filter((_,i)=>i%3===0));
  const reach=Math.max(...edge.map(r=>dressed.shape.p[3*r]));
  assert.ok(reach<cuff-.015,`sleeve skin ends at ${reach}, cuff at ${cuff}`);
});

test('layers do not fight: a shirt clears the trousers under it, trousers clear the shoes',()=>{
  const {parts}=outfit({wear:[{id:'tee'},{id:'jeans'},{id:'leather-brown'}]}),by=Object.fromEntries(parts.map(p=>[p.kind,p]));
  for(const [over,under] of [['top','bottom'],['bottom','shoes']]){
    const a=by[over],b=by[under],tri=[];for(let i=0;i<a.outerIndices.length;i+=3) tri.push(new T.Triangle(...[0,1,2].map(k=>at(a.positions,a.outerIndices[i+k]))));
    let bad=0,seen=0;const q=new T.Vector3(),n=new T.Vector3();
    for(let i=0;i<b.outer;i+=4){const v=at(b.positions,i);let best=.02,depth=0;for(const t of tri){t.closestPointToPoint(v,q);const d=q.distanceTo(v);if(d<best){best=d;t.getNormal(n);depth=v.clone().sub(q).dot(n);if(Math.abs(depth)<d*.999) depth=0;}}if(best<.02){seen++;if(depth>.0015) bad++;}}
    assert.ok((over!=='top'||seen>20)&&bad<=seen*.04,`${under} through ${over}: ${bad}/${seen}`);
  }
});

test('hats press the hair down instead of letting it through',()=>{
  const plain=outfit({hair:{id:'hair-messy',color:'#333333'}}).parts[0],{parts}=outfit({hair:{id:'hair-messy',color:'#333333'},wear:[{id:'fedora'}]}),hair=parts.find(p=>p.kind==='hair'),hat=parts.find(p=>p.kind==='hat');
  const top=p=>Math.max(...p.positions.filter((_,i)=>i%3===1));
  assert.ok(top(hair)<top(hat)-.004&&top(hair)<=top(plain));
});

test('damage opens repeatable holes that grow, and bad input is refused',()=>{
  const size=64,cloth=()=>{const a=new Uint8ClampedArray(size*size*4);a.fill(200);for(let i=3;i<a.length;i+=4) a[i]=255;return a;};
  const holes=(damage,seed=3)=>{const a=tear(cloth(),size,{damage,seed});let n=0;for(let i=3;i<a.length;i+=4) n+=a[i]<128;return n/(size*size);};
  assert.equal(holes(0),0);assert.ok(holes(30)>.01&&holes(60)>holes(30)*1.3&&holes(100)>holes(60)*1.2&&holes(100)<.6);
  assert.deepEqual(tear(cloth(),size,{damage:50,seed:3}),tear(cloth(),size,{damage:50,seed:3}));assert.notDeepEqual(tear(cloth(),size,{damage:50,seed:3}),tear(cloth(),size,{damage:50,seed:4}));
  assert.throws(()=>outfit({wear:[{id:'tee'},{id:'sweater'}]}),/one top/i);
  assert.throws(()=>outfit({wear:[{id:'shift-dress'},{id:'tee'}]}),/dress/i);
  assert.throws(()=>outfit({wear:[{id:'tee',damage:120}]}),/damage/i);
  assert.throws(()=>outfit({wear:[{id:'tee',color:'red'}]}),/color/i);
});

test('without skin maps hair and clothes keep their colours instead of turning white',async()=>{
  const {createCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
  const spec={base:'human',bodyType:'average',rig:'full',hair:{seed:1,id:'hair-side',color:'#6f3010'},wear:[{id:'tee',color:'#204080'},{id:'jeans'},{id:'overalls'}].slice(0,2)};
  const c=createCharacter(spec),mean=m=>[0,1,2].map(k=>{let s=0;for(let i=k;i<m.colors.length;i+=3) s+=m.colors[i];return 3*s/m.colors.length;});
  const [hair,tee,jeans]=['Hair','T_shirt','Jeans'].map(n=>c.meshes.find(m=>m.name===n||m.name.toLowerCase().includes(n.toLowerCase().replace('_',''))));
  for(const m of [hair,tee??c.meshes.at(-2),jeans??c.meshes.at(-1)]){assert.equal(m.colors.length,m.positions.length);assert.ok(m.colors.every(v=>v>=0&&v<=1));assert.ok(Math.max(...mean(m))<.6,m.name+' is still white');}
  assert.ok(mean(hair)[0]>2*mean(hair)[2]);assert.ok(mean(c.meshes.at(-2))[2]>2*mean(c.meshes.at(-2))[0]);
  // Cards need their picture, so grown hair falls back to sculpted locks.
  const grown=createCharacter({...spec,hair:{seed:1,id:'strands',color:'#6f3010'},groom:{beard:1}});
  assert.ok(grown.meshes.find(m=>m.name==='Hair').colors&&!grown.meshes.some(m=>m.texture?.id==='hair-strands'));
  // With maps on the picture brings the colour.
  assert.ok(!createCharacter({...spec,surface:512}).meshes.at(-1).colors);
});

// Visible skin points that have the cloth just behind them and none in front: the skin shows through.
function through({parts,body,hidden}){
  const tri=[];for(const part of parts) if(part.kind!=='hair'&&part.kind!=='hat') for(let i=0;i<part.outerIndices.length;i+=3){const t=new T.Triangle(...[0,1,2].map(k=>at(part.positions,part.outerIndices[i+k])));tri.push({t,c:t.getMidpoint(new T.Vector3()),n:t.getNormal(new T.Vector3())});}
  const ray=new T.Ray(),hit=new T.Vector3();let bad=0;
  for(const v of new Set(shownIndices(body.indices,hidden))){
    const p=at(body.positions,v),n=new T.Vector3().fromArray(body.normals,3*v),near=tri.filter(f=>f.c.distanceToSquared(p)<.0036&&f.n.dot(n)>.5);
    const cast=(dir,far)=>near.some(f=>{ray.set(p,dir);return ray.intersectTriangle(f.t.a,f.t.b,f.t.c,false,hit)&&hit.distanceTo(p)<far;});
    if(near.length&&cast(n.clone().negate(),.012)&&!cast(n,.03)){bad++;if(process.env.DBG)console.log(p.toArray().map(x=>x.toFixed(3)).join(" "));}
  }
  return bad;
}
test('no skin comes through the clothes of the ready-made people',async()=>{
  const {PEOPLE}=await import('../app/src/main/assets/js/people.mjs'),found={};
  for(const [name,person] of Object.entries(PEOPLE)){const bad=through(outfit({...person}));if(bad) found[name]=bad;}
  assert.deepEqual(found,{});
});

test('a tucked shirt goes under the waistband, which keeps its own shape',()=>{
  const bottom=ids=>outfit({wear:ids.map(id=>({id}))}).parts.find(p=>p.kind==='bottom').positions;
  assert.deepEqual(bottom(['tucked-tee','wool-trousers']),bottom(['wool-trousers']));
});

test('no foot shows under the shoes',()=>{
  for(const {id} of cloth.filter(i=>i.kind==='shoes')) for(const figure of [-.9,.9]){
    const {body,hidden}=outfit({wear:[{id}],build:{figure}}),lowest=Math.min(...[...new Set(shownIndices(body.indices,hidden))].map(i=>body.positions[3*i+1]));
    assert.ok(lowest>.025,`${id} at ${figure}: skin ${(lowest*1000).toFixed(0)} mm above the floor shows`);
  }
});

// Looking from eight sides, 2 mm to a dot: a shirt dot with denim less than 3 cm behind it is the shirt showing through.
function showsThrough(P,index,faces,white,front){
  let bad=0,seen=0;
  for(let a=0;a<8;a++){
    const cos=Math.cos(a*Math.PI/4),sin=Math.sin(a*Math.PI/4),near=[new Map(),new Map()];
    for(let t=0;t<index.length/3;t++){
      const v=[0,1,2].map(k=>index[3*t+k]),layer=v.every(white)?0:t<faces&&!v.some(white)?1:-1;
      if(layer<0) continue;
      const [A,B,C]=v.map(i=>[(P[3*i]*cos-P[3*i+2]*sin)/.002,P[3*i+1]/.002,P[3*i]*sin+P[3*i+2]*cos]),det=(B[1]-C[1])*(A[0]-C[0])+(C[0]-B[0])*(A[1]-C[1]);
      if(!det||front&&layer&&det<0) continue;
      for(let x=Math.ceil(Math.min(A[0],B[0],C[0]));x<=Math.max(A[0],B[0],C[0]);x++) for(let y=Math.ceil(Math.min(A[1],B[1],C[1]));y<=Math.max(A[1],B[1],C[1]);y++){
        const i=((B[1]-C[1])*(x-C[0])+(C[0]-B[0])*(y-C[1]))/det,j=((C[1]-A[1])*(x-C[0])+(A[0]-C[0])*(y-C[1]))/det;
        if(i<0||j<0||i+j>1) continue;
        const key=x+','+y,z=i*A[2]+j*B[2]+(1-i-j)*C[2];
        if(!(near[layer].get(key)>=z)) near[layer].set(key,z);
      }
    }
    for(const [key,z] of near[1]){seen++;const gap=near[0].get(key)-z;if(gap>0&&gap<.03) bad++;}
  }
  return {bad,seen};
}

test('the shirt inside the overalls stays under the denim',()=>{
  const {arrays:{color,index},faces}=wearFile('overalls'),white=v=>color[3*v]>150;
  for(const b of [{bodyType:'heavy',heightMeters:1.72},{},{build:{figure:1}},{build:{weight:1}},{build:{muscle:1}}]){
    const {bad,seen}=showsThrough(outfit({...b,wear:[{id:'overalls'}]}).parts[0].positions,index,faces,white);
    assert.ok(seen>100000&&bad<seen*.001,`${JSON.stringify(b)}: white shows through the denim at ${bad} of ${seen} dots`);
  }
  // Faces sunk in one pass still crossed on the bib of a heavy male build: a white spot seen from the front.
  const front=showsThrough(outfit({build:{weight:1,figure:-1},wear:[{id:'overalls'}]}).parts[0].positions,index,faces,white,true);
  assert.ok(front.bad<100,`white spot on the bib: ${front.bad} dots`);
});

test('no skin is drawn behind the close-fitting top of a skirt, where walking would bring it through',()=>{
  for(const b of [{...PEOPLE.Student,hair:{}},{build:{figure:1}},{build:{figure:1,weight:1}},{build:{belly:1,seat:1}}]){
    const {parts:[skirt],body,hidden}=outfit({...b,wear:[{id:'skirt'}]}),faces=[],ix=shownIndices(body.indices,hidden),p=body.positions;
    for(let i=0;i<skirt.outerIndices.length;i+=3) faces.push(new T.Triangle(...[0,1,2].map(k=>at(skirt.positions,skirt.outerIndices[i+k]))));
    const top=Math.max(...skirt.positions.filter((_,i)=>i%3===1)),ray=new T.Ray(),hit=new T.Vector3();
    // Is there cloth straight out from the body's axis, within 2 cm? Skin deeper than that, as in a cleft, cannot come through.
    const under=q=>{ray.origin.copy(q);ray.direction.set(q.x,0,q.z).normalize();return faces.some(f=>ray.intersectTriangle(f.a,f.b,f.c,false,hit)&&hit.distanceTo(q)<.02);};
    let bare=0;
    for(let i=0;i<ix.length;i+=3){
      const c=new T.Vector3();for(let k=0;k<3;k++) c.add(at(p,ix[i+k]));c.divideScalar(3);
      // 5 cm and more below the waist: cloth stays in front even 5 cm higher up.
      if(c.y>top-.1&&Math.abs(c.x)<.3&&under(c)&&under(c.clone().setY(c.y+.05))) bare++;
    }
    assert.equal(bare,0,`${JSON.stringify(b)}: ${bare} skin triangles behind the skirt's waist`);
  }
});

// The lining of a skirt or trousers against the outside of the top over them.
const liningOut=(top,under)=>{const n=top.positions.length/3;return showsThrough([...top.positions,...under.positions],[...top.indices,...Array.from(under.indices.subarray(under.outerIndices.length),i=>i+n)],top.outerIndices.length/3,v=>v>=n).bad;};

test('the lining of a skirt stays under the sweater over it, standing and walking',async()=>{
  const {createCharacter,rigCharacter,animateCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
  const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
  const {clipPose}=await import('../app/src/main/assets/js/springs.mjs'),found={};
  for(const name of ['Student','Grandmother']){
    const {parts}=outfit({...PEOPLE[name]}),top=parts.find(p=>p.kind==='top'),skirt=parts.find(p=>p.kind==='bottom');
    const {root,clips:[clip]}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter(PEOPLE[name])),{preset:'walk'}),{}),pose=clipPose(root,clip),v=new T.Vector3();
    const posed=part=>{const m=root.getObjectByName(part.name),out=new Float32Array(part.positions.length);for(let i=0;i<out.length/3;i++){v.fromBufferAttribute(m.geometry.attributes.position,i);m.applyBoneTransform(i,v).applyMatrix4(m.matrixWorld).toArray(out,3*i);}return {...part,positions:out};};
    let walk=0;
    for(let k=0;k<8;k++){pose(k/8*clip.duration);root.updateMatrixWorld(true);walk+=liningOut(posed(top),posed(skirt));}
    const still=liningOut(top,skirt);if(still||walk>100) found[name]={still,walk};
  }
  assert.deepEqual(found,{});
});

// A shoe in front of a trouser leg cuts its hem into teeth. A little still counts below the hem, where the shoe comes out.
test('shoes stay inside the trouser legs of the ready-made people',()=>{
  const found={};
  for(const name of ['Night nurse','Investigator','Executive','Survivor']){
    const {parts}=outfit({...PEOPLE[name]}),legs=parts.find(p=>p.kind==='bottom'),shoes=parts.find(p=>p.kind==='shoes'),n=legs.positions.length/3;
    const bad=showsThrough([...legs.positions,...shoes.positions],[...legs.indices,...Array.from(shoes.indices,i=>i+n)],legs.outerIndices.length/3,v=>v>=n,true).bad;
    if(bad>(name==='Night nurse'?500:60)) found[name]=bad;
  }
  assert.deepEqual(found,{});
});
