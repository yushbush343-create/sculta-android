"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    import base64, sys
    page.wait_for_selector('#run-button:enabled')
    result=page.evaluate("""async()=>{
      const T=await import('/vendor/three/build/three.module.js');
      const {mergeGeometries}=await import('/vendor/three/examples/jsm/utils/BufferGeometryUtils.js');
      const {ScultaViewport}=await import('/js/viewport.mjs');
      const {faces,shape}=await import('/js/morph.mjs');
      const {bytesToBase64}=await import('/js/core.mjs');
      const canvas=document.createElement('canvas'),container=document.createElement('div');
      document.body.append(container);container.append(canvas);
      const v=new ScultaViewport({container,canvas});
      const parts=[];
      function box(w,h,d,x,y) { parts.push(new T.BoxGeometry(w,h,d,3,4,2).translate(x,y,0)); }
      box(.52,.65,.32,0,1.25);
      parts.push(new T.SphereGeometry(.22,24,16).translate(0,1.78,0));
      for(const side of [-1,1]){
        box(.18,1,.2,side*.17,.5);
        box(.74,.16,.18,side*.63,1.49);
      }
      const geometry=mergeGeometries(parts);
      const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color:0x85adbf}));
      mesh.name='StudioFixture';
      v.modelRoot=new T.Group(); v.modelRoot.add(mesh);v.scene.add(v.modelRoot);
      v.prepareEditableMeshes(); v.setSelection(mesh);
      const fbx=v.exportFbxBytes();
      v.createAutoRig(3,'human');
      const m=v.selectedObject;
      const delta=shape(m.geometry,'smile',1,.89,.22);
      delta.name='Smile';m.geometry.morphTargetsRelative=true;
      m.geometry.morphAttributes.position=[delta];m.updateMorphTargets();
      faces.set(m,{active:0,clips:[{name:'Wave',step:false,keyframes:[{time:0,values:[0]},{time:1,values:[1]}]}]});
      v.setActiveRigBone('elbow.L');v.setRigBoneKeyframe(0);
      v.setActiveRigBoneRotation([0,0,60]);v.setRigBoneKeyframe(1);
      const bytes=await v.exportEditedGlb({studio:true});
      const loaded=await v.loader.parseAsync(bytes.buffer,'');
      const target=loaded.scene.getObjectByProperty('isSkinnedMesh',true);
      const mixer=new T.AnimationMixer(loaded.scene);
      mixer.clipAction(loaded.animations[0]).play();mixer.update(.5);
      const elbow=target.skeleton.bones.find(b=>b.userData.scultaBoneId==='elbow.L');
      const checks=[target.skeleton.bones.length,target.morphTargetInfluences[0],elbow.rotation.z];
      v.dispose();container.remove();
      return {glb:bytesToBase64(bytes),fbx:bytesToBase64(fbx),checks};
    }""")
    bones,weight,rotation=result['checks']
    assert bones==18 and abs(weight-.5)<1e-4 and abs(rotation-.523599)<1e-4,result['checks']
    if len(sys.argv)>1:
        for ext in ['glb','fbx']:
            (Path(sys.argv[1])/('StudioFixture.'+ext)).write_bytes(base64.b64decode(result[ext]))
    assert not errors
    print('PASS',result['checks'])
