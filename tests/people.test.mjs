import {readWear} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {CONTROLS,DEFAULTS,fromSpec,toSpec} from '../app/src/main/assets/js/person-controls.mjs';
import {PEOPLE,randomPerson} from '../app/src/main/assets/js/people.mjs';
import {ANCESTRY,BODY_SHAPES,FEATURES,UNEVEN,loadWear,wearNeeds} from '../app/src/main/assets/js/human.mjs';
import {animateCharacter,createCharacter,rigCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {recipe} from '../app/src/main/assets/js/character-recipe.mjs';

const made=async spec=>{await loadWear(wearNeeds(spec),readWear);return createCharacter(spec);};

test('every shape the generator knows has exactly one slider',()=>{
  const at=CONTROLS.map(c=>c.at);assert.equal(new Set(CONTROLS.map(c=>c.id)).size,CONTROLS.length);assert.equal(new Set(at).size,at.length);
  for(const [group,names] of [['face',FEATURES],['build',BODY_SHAPES],['uneven',UNEVEN],['ancestry',ANCESTRY]]) for(const n of names) assert.ok(at.includes(`${group}.${n}`),`${group}.${n}`);
});

test('settings survive the trip through a recipe, and neutral sliders stay out of it',async()=>{
  const values={...DEFAULTS},plain=toSpec(values);
  assert.deepEqual(fromSpec(plain),values);
  assert.deepEqual(Object.keys(plain.face),['eyeOpen']);assert.equal(plain.uneven,undefined);
  Object.assign(values,{body:'heavy',figure:40,belly:35,'face-noseTip':-22,'uneven-jaw':18,'ancestry-asian':60,skin:'deep',freckles:30,hair:'hair-bob','hair-color':'#112233',dress:'overalls',top:'',bottom:'','dress-damage':45,shoes:'trainers','shoes-color':'#abcdef',rig:'light',surface:'512',shoulders:110});
  const spec=toSpec(values);
  assert.deepEqual(spec.wear,[{id:'overalls',damage:45},{id:'trainers',color:'#abcdef'}]);assert.equal(spec.surface,512);assert.equal(spec.face.noseTip,-.22);
  assert.deepEqual(fromSpec(JSON.parse(JSON.stringify(recipe(spec,'wave').spec))),{...values,'dress-color':values['dress-color']});
  await made(spec);
});

test('recipes from before skin maps come back as they were made',()=>{
  const old={bodyType:'slim',heightMeters:1.8,build:{figure:.2,muscle:0,weight:-.6},proportions:{height:100,arms:104},face:{eyeSize:.2},skinTone:'tan',irisColor:'#4a7a8c',lipTint:'#ffffff',hair:{seed:7,style:'back',color:'#6f583e',length:.12,strands:80,curl:0,edits:[]}};
  const v=fromSpec(old),s=toSpec(v);
  assert.equal(v.surface,'0');assert.equal(v.rig,'light');assert.equal(v.hair,'');assert.equal(v.top,'');assert.equal(s.wear,undefined);assert.equal(s.hair.style,'back');assert.equal(s.face.eyeSize,.2);assert.equal(s.face.eyeOpen,undefined);
});

test('presets and random people are valid, repeatable and different from each other',async()=>{
  const seen=new Set();
  for(const [name,make] of Object.entries(PEOPLE)){const c=await made(toSpec(fromSpec(make)));seen.add(c.meshes[0].positions.slice(3000,3060).join());assert.ok(c.meshes.length>=6,name);}
  assert.deepEqual(randomPerson(5),randomPerson(5));
  for(let seed=1;seed<=30;seed++){
    const spec=randomPerson(seed),c=await made(spec);assert.deepEqual(toSpec(fromSpec(spec)),spec,`seed ${seed} does not fit the controls`);
    seen.add(c.meshes[0].positions.slice(3000,3060).join());
    if(seed<6){const {root}=buildCharacterExport(animateCharacter(rigCharacter(c)));// 55 bones, 20 followers, Root, and whatever long hair or a skirt hangs on.
      const body=root.getObjectByName('Body');assert.equal(body.skeleton.bones.length,76+(body.userData.scultaSprings?.chains.flatMap(c=>c.ids).length??0));
      // glTF asks for joint 0 in slots without weight.
      root.traverse(o=>{const w=o.geometry?.attributes.skinWeight?.array,j=o.geometry?.attributes.skinIndex?.array;if(w) assert.ok(w.every((v,i)=>v||!j[i]),o.name+' names a joint it does not use');});}
  }
  assert.equal(seen.size,30+Object.keys(PEOPLE).length);
});
