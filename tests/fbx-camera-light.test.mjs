import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {binaryFbx} from '../app/src/main/assets/js/binary-fbx.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';

function sceneFixture(){
  const root=new T.Group(), mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
  root.name='Fixture';mesh.name='Box';root.add(mesh);
  const nest=new T.Group();nest.name='Nest';nest.position.set(.25,.4,-.5);nest.rotation.set(.15,.35,-.22);root.add(nest);
  const camera=new T.PerspectiveCamera(47,16/9,.1,40);camera.name='Perspective';
  camera.position.set(1.2,2.1,3.2);camera.rotation.set(-.4,.6,.3);camera.zoom=1.3;nest.add(camera);
  const child=new T.Group();child.name='CameraChild';child.position.set(.2,.3,.4);camera.add(child);
  const ortho=new T.OrthographicCamera(-4,4,2.25,-2.25,.2,30);ortho.name='Ortho';ortho.position.set(2,1,-3);ortho.rotation.set(.2,-.4,.5);ortho.zoom=1.25;nest.add(ortho);
  const point=new T.PointLight(0xFFFFFF,.65);point.color.setRGB(.4,.5,.7);point.name='Point';point.position.set(-2,2,3);point.castShadow=true;nest.add(point);
  const spot=new T.SpotLight(0xFFFFFF,2,0,.4,.35);spot.color.setRGB(.6,.8,.9);spot.name='Spot';spot.position.set(-.5,4,2);spot.target.position.set(.25,0,1);root.add(spot,spot.target);
  const sun=new T.DirectionalLight(0xFFFFFF,1.2);sun.name='Sun';sun.position.set(1,2,3);sun.rotation.set(.25,.55,.12);sun.target.position.set(0,0,-1);sun.add(sun.target);nest.add(sun);
  const ambient=new T.AmbientLight(0xFFFFFF,.1);ambient.name='Ambient';root.add(ambient);
  const hidden=new T.PointLight();hidden.name='Hidden';hidden.visible=false;root.add(hidden);
  const end=camera.quaternion.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0), Math.PI/3));
  const track=new T.QuaternionKeyframeTrack(camera.uuid+'.quaternion',[0,1],[...camera.quaternion.toArray(),...end.toArray()]);
  const move=new T.VectorKeyframeTrack(camera.uuid+'.position',[0,1],[...camera.position.toArray(),1.4,2.1,3.7]);
  return {root,camera,ortho,point,spot,sun,child,ambient,hidden,clips:[new T.AnimationClip('Pan',1,[track,move])]};
}
function rawText(f){return Buffer.from(binaryFbx(f.root,f.clips)).toString('latin1');}
test('binary FBX encodes camera projection plus punctual light node attributes, retaining animation',()=>{
  const f=sceneFixture(),before=f.camera.quaternion.toArray(),raw=rawText(f);
  for(const name of ['Perspective','Ortho','Point','Spot','Sun'])assert.ok(raw.includes(name+'\0\x01NodeAttribute'),name+' attribute missing');
  for(const property of ['CameraProjectionType','FocalLength','FilmWidth','OrthoZoom','NearPlane','FarPlane','LightType','OuterAngle','InnerAngle','Color','Intensity'])assert.ok(raw.includes(property),property+' missing');
  assert.ok(raw.includes('Pan\0\x01AnimStack'));
  assert.ok(!raw.includes('Ambient\0\x01NodeAttribute'));
  assert.ok(!raw.includes('Hidden\0\x01NodeAttribute'));
  assert.deepEqual(f.camera.quaternion.toArray(),before);
});
test('binary preflight distinguishes supported camera/light subset from omitted properties and types',()=>{
  const f=sceneFixture(),v={modelRoot:f.root,animationTracks:new Map(),riggedMeshes:new Map()};
  const report=preflight(v,'binaryfbx');
  assert.equal(report.errors.length,0);
  assert.match(report.warnings.join('\n'),/Ambient.*not exported/i);
  assert.doesNotMatch(report.warnings.join('\n'),/camera and light properties are not exported/i);
  assert.match(preflight(v,'fbx').warnings.join('\n'),/camera and light properties are not exported/i);
});
test('invalid projection and reversed light range fail before writing binary output',()=>{
  const f=sceneFixture();f.camera.fov=180;
  assert.throws(()=>binaryFbx(f.root,[]),/camera.*projection/i);
  f.camera.fov=47;f.spot.penumbra=1.1;
  assert.throws(()=>binaryFbx(f.root,[]),/light.*cone/i);
});

if(process.env.FBX_CAMERA_LIGHT_FIXTURE){
  const f=sceneFixture(),dir=process.env.FBX_CAMERA_LIGHT_FIXTURE;
  for(const [axis,scale] of [['Y',1],['Z',.5]])writeFileSync(`${dir}/${axis}.fbx`,binaryFbx(f.root,f.clips,{axis,scale}));
  // Independent expected pose sampled from the actual Three scene (not FBX output).
  const camera=f.camera,objects=[f.camera,f.ortho,f.point,f.spot,f.sun,f.child];
  const mixer=new T.AnimationMixer(f.root),action=mixer.clipAction(f.clips[0]);action.setLoop(T.LoopOnce,1);action.clampWhenFinished=true;action.play();
  const samples=[];
  for(const t of [0,.5,1]){
    mixer.setTime(t);f.root.updateWorldMatrix(true,true);
    const entries={};
    for(const obj of objects){
      const pos=obj.getWorldPosition(new T.Vector3());
      const direction=obj.isCamera?obj.getWorldDirection(new T.Vector3()):obj.target?obj.target.getWorldPosition(new T.Vector3()).sub(pos).normalize():null;
      const up=obj.isCamera?new T.Vector3(0,1,0).transformDirection(obj.matrixWorld):null;
      entries[obj.name]={pos:pos.toArray(),direction:direction?.toArray(),up:up?.toArray()};
    }
    samples.push(entries);
  }
  writeFileSync(`${dir}/expected.json`,JSON.stringify({samples,verticalFov:camera.getEffectiveFOV(),aspect:camera.aspect}));
}
