import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter} from '../app/src/main/assets/js/character-workflow.mjs';

test('generation owns its input and later parameter edits cannot rewrite its spec',()=>{
 const input={face:{eyeSize:.1},proportions:{arms:100},hair:{seed:42,edits:[]}};
 const built=createCharacter(input);
 input.face.eyeSize=.5;input.proportions.arms=90;input.hair.edits.push({});
 assert.equal(built.spec.face.eyeSize,.1);
 assert.equal(built.spec.proportions.arms,100);
 assert.deepEqual(built.spec.hair.edits,[]);
});

test('versioned character edits branch, replay, and evict oldest recipes',async()=>{
 const {recipeHistory,recipe}=await import('../app/src/main/assets/js/character-recipe.mjs');
 const make=seed=>recipe({hair:{seed}},'wave');
 const history=recipeHistory(make(1));
 for(let i=2;i<=40;i++)history.push(make(i));
 const last=history.undo();assert.equal(last.spec.hair.seed,39);
 last.spec.hair.seed=98;
 assert.deepEqual(history.redo(),make(40));assert.deepEqual(history.undo(),make(39));
 history.push(make(50));assert.equal(history.redo(),null);
 let count=0;while(history.undo())count++;
 assert.equal(count,30);
 assert.throws(()=>make(-1));assert.throws(()=>make(Infinity));
});

test('seed changes hair only and saved guide edits are isolated',async()=>{
 const {recipe}=await import('../app/src/main/assets/js/character-recipe.mjs');
 const spec={hair:{seed:42,edits:[{guide:0,point:1,delta:[.001,0,0]}]}};
 const snapshot=recipe(spec,'wave'),built=createCharacter(spec);
 spec.hair.edits[0].delta[0]=.002;
 assert.equal(snapshot.spec.hair.edits[0].delta[0],.001);
 assert.equal(built.spec.hair.edits[0].delta[0],.001);
 const other=createCharacter({hair:{...snapshot.spec.hair,seed:43}});
 assert.deepEqual(other.meshes[0],built.meshes[0]);
 assert.notDeepEqual(other.meshes[1].positions,built.meshes[1].positions);
 assert.throws(()=>recipe({hair:{seed:1,edits:Array(65).fill(spec.hair.edits[0])}},'wave'));
});
