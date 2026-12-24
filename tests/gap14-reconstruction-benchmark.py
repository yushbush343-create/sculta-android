"""Reproducible supported reconstruction benchmark. Original synthetic fixtures.
Usage: python tests/gap14-reconstruction-benchmark.py OUTPUT_DIR
No learned inference or hidden surface accuracy assumed.
"""
import importlib,json,sys,time,hashlib,platform,resource
from pathlib import Path
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ai-worker"))
from providers.reconstruction_visual_hull import VisualHull
from providers.reconstruction_stereo import Stereo

def run(out):
    out.mkdir(parents=True,exist_ok=True);records=[]
    def evaluate(name,provider,operation,request,files,checks):
        folder=out/name;folder.mkdir(exist_ok=True)
        start=time.perf_counter();r=provider.run(operation,request,files,23,folder,lambda *_:None,lambda:False)
        elapsed=time.perf_counter()-start
        raw=(folder/"asset.mesh.json").read_bytes();mesh=json.loads(raw)
        p=np.array(mesh["positions"]).reshape(-1,3);tri=np.array(mesh["indices"]).reshape(-1,3)
        assert len(p)>0 and len(tri)>0 and np.isfinite(p).all()
        assert tri.min()>=0 and tri.max()<len(p)
        assert len(set(map(tuple,np.sort(tri,axis=1))))==len(tri)
        extra=checks(r["metrics"],p,tri)
        records.append({"id":name,"provider":provider.id,"revision":provider.revision,"operation":operation,"seconds":elapsed,"vertices":len(p),"triangles":len(tri),"meshBytes":len(raw),"sha256":hashlib.sha256(raw).hexdigest(),"metrics":r["metrics"],"accuracy":extra,"warnings":r.get("warnings",[])})
    h=importlib.import_module("gap14-reconstruction-http")
    for name,truth in h.fixtures().items():
        files={}
        for d,raw in h.masks(truth).items():
            path=out/(name+"-"+d+".png");path.write_bytes(raw);files[d]=path
        for mode,ds in [("single",["front"]),("multi",list(files))]:
            req={"views":[{"file":d,"direction":d} for d in ds],"bounds":[2,2,2],"resolution":32}
            def accuracy(m,p,tri):
                iou=float(truth.sum()/m["occupiedVoxels"]);assert 0<iou<=1 and min(m["silhouetteIoU"].values())>.999
                return {"silhouetteMinIoU":min(m["silhouetteIoU"].values()),"occupancyIoU":iou,"unknownGeometryExplicit":bool(m["missingViews"]) if mode=="single" else True}
            evaluate(name+"-"+mode,VisualHull(),"image-to-3d" if mode=="single" else "multiview-to-3d",req,{d:files[d] for d in ds},accuracy)
    stereo=importlib.import_module("gap14-stereo");t=stereo.StereoTest();t.setUp()
    try:
        def depth_accuracy(m,p,tri):
            e=np.minimum(abs(p[:,2]+1),abs(p[:,2]+2));assert e.max()<1e-5 and m["consistentMatchFraction"]>.7
            return {"maximumKnownDepthError":float(e.max()),"consistentMatchFraction":m["consistentMatchFraction"],"maxFaceDepthSpan":float(np.max(np.ptp(p[tri,2],axis=1)))}
        evaluate("stereo-depth",Stereo(),"multiview-to-3d",t.input,t.files,depth_accuracy)
        shifted=np.zeros_like(t.right);shifted[3:]=t.right[:-3];t.right=shifted;t.save();t.input["stereo"]["autoVerticalRegistration"]=True
        def registered(m,p,tri):
            assert m["verticalRegistration"]["offsetPixels"]==3
            return {"rowOffsetError":0,**depth_accuracy(m,p,tri)}
        evaluate("stereo-registered-depth",Stereo(),"multiview-to-3d",t.input,t.files,registered)
    finally:t.tearDown()
    depth=importlib.import_module("gap14-tsdf-closed")
    files={};views=[]
    for i,(z,valid,_,_,k,r,t) in enumerate(depth.camera_samples(8,diagonal=True)):
        key="d"+str(i);f=out/(key+".png");Image.fromarray(np.where(valid,np.rint(z/.0001),0).astype(np.uint16)).save(f)
        files[key]=f;views.append({"depthFile":key,"depthScale":.0001,**dict(zip(("fx","fy","cx","cy"),k)),"cameraToWorld":{"rotation":r.ravel().tolist(),"translation":t.tolist()}})
    volume={"min":[-.65]*3,"max":[.65]*3,"resolution":32,"truncation":.08,"integration":"observed-free-space"}
    def sphere_accuracy(m,p,tri):
        err=abs(np.linalg.norm(p,axis=1)-.5);assert np.median(err)<.005 and m["closedConsistentEdges"]
        return {"medianRadialError":float(np.median(err)),"p95RadialError":float(np.percentile(err,95)),"maxRadialError":float(err.max()),"radiusReference":.5}
    evaluate("measured-depth-closed",Stereo(),"multiview-to-3d",{"depthViews":views,"volume":volume},files,sphere_accuracy)
    def open_accuracy(m,p,tri):
        assert m["boundaryEdges"]>0 and not m["closedConsistentEdges"]
        return {"medianRadialError":float(np.median(abs(np.linalg.norm(p,axis=1)-.5))),"unknownSurfaceOpen":True}
    evaluate("measured-depth-partial",Stereo(),"multiview-to-3d",{"depthViews":views[:1],"volume":volume},{views[0]["depthFile"]:files[views[0]["depthFile"]]},open_accuracy)
    # Actual intrinsic solver with known calibration-target input and independent held-out reprojection.
    from reconstruction_camera import calibrate_camera
    fixture=importlib.import_module("gap14-camera-intrinsics").CalibrationTest();data,k,r,t=fixture.data()
    start=time.perf_counter();proof=calibrate_camera(data,(320,240),lambda:False);elapsed=time.perf_counter()-start
    err=max(abs(proof["intrinsics"][x]-k[x]) for x in k);assert err<1e-4 and proof["inliers"]==24
    records.append({"id":"unknown-intrinsics","provider":"local-calibrated-stereo","revision":Stereo.revision,"seconds":elapsed,"metrics":proof,"accuracy":{"maximumIntrinsicsErrorPixels":err,"inliers":24,"knownMetricTarget":True}})
    report={"version":1,"fixtureType":"original synthetic calibrated geometry, no learned model","python":platform.python_version(),"numpy":np.__version__,"host":platform.machine(),"peakProcessRSSKiB":resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,"records":records}
    (out/"reconstruction-benchmark.json").write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps({"cases":len(records),"seconds":sum(x["seconds"] for x in records),"peakRSSKiB":report["peakProcessRSSKiB"]}))
if __name__=="__main__":
    if len(sys.argv)!=2:raise SystemExit("Usage: gap14-reconstruction-benchmark.py OUTPUT_DIR")
    run(Path(sys.argv[1]))
