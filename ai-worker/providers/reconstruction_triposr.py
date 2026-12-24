"""Optional TripoSR single-image learned reconstruction.

Strictly local model files; pinned official source checkout; no learned inference
is qualified by the setup checks. Never request gated access or download files.
"""
from __future__ import annotations
import hashlib,importlib.util,json,os,subprocess,sys
from pathlib import Path
SOURCE="107cefdc244c39106fa830359024f6a2f1c78871"
REVISION="5b521936b01fbe1890f6f9baed0254ab6351c04a"
DINO_CONFIG_REVISION="f205d5d8e640a89a2b8ef0369670dfc37cc07fc2"
FILES={
 "config.yaml":(987,"74ca708ce086bf68e97709ea6b3d91f14717921c04691e84043f0eb8fcc68e62"),
 "model.ckpt":(1677246742,"429e2c6b22a0923967459de24d67f05962b235f79cde6b032aa7ed2ffcd970ee"),
 "dino-config.json":(454,"b87c0270b97db085fd82cf114a761fd0f62ae7914fbd407c752a2260646b689c"),
}
REQUIRED=("torch","torchmcubes","numpy","PIL","omegaconf","transformers","trimesh","einops","rembg","imageio","huggingface_hub")

def _fail(ok,message):
    if not ok:raise ValueError(message)
def _paths():
    code=os.getenv("SCULTA_TRIPOSR_CODE","");snapshot=os.getenv("SCULTA_TRIPOSR_SNAPSHOT","")
    return (Path(code).resolve(),Path(snapshot).resolve()) if code and snapshot else (None,None)
def _trusted_source(code):
    if not code.is_dir():return False
    try:
        def git(*args):
            return subprocess.run(["git","-C",str(code),*args],check=True,capture_output=True,text=True,timeout=10).stdout.strip()
        return git("rev-parse","HEAD")==SOURCE and not git("status","--porcelain","--untracked-files=all") and not git("ls-files","--others","--ignored","--exclude-standard")
    except (OSError,subprocess.SubprocessError):return False
def _pinned(snapshot,cancelled,progress):
    for name,(size,expected) in FILES.items():
        path=snapshot/name;_fail(path.is_file() and path.stat().st_size==size,"Missing pinned model/config file: "+name)
        h=hashlib.sha256()
        with path.open("rb") as stream:
            for block in iter(lambda:stream.read(1024*1024),b""):
                if cancelled():raise RuntimeError("Cancelled")
                h.update(block)
        _fail(h.hexdigest()==expected,"Pinned hash mismatch: "+name)
        progress(.04,"Verified "+name)
def _request(input,files):
    views=input.get("views")
    _fail(isinstance(views,list) and len(views)==1 and isinstance(views[0],dict),"TripoSR accepts one masked image, not a calibrated multiview set.")
    view=views[0];key=view.get("file");_fail(isinstance(key,str) and key in files and len(files)==1,"Expected exactly one uploaded reference image.")
    bounds=input.get("bounds");_fail(isinstance(bounds,list) and len(bounds)==3 and all(type(v) in (int,float) and .001<=v<=1000 for v in bounds),"Invalid output dimensions.")
    return files[key],view.get("background"),view.get("tolerance",20),bounds
def prepare_image(path,background=None,tolerance=20):
    import numpy as np
    from PIL import Image
    with Image.open(path) as image:
        _fail(2<=image.width and 2<=image.height and image.width*image.height<=16_000_000,"Reference image outside pixel budget.")
        rgba=np.array(image.convert("RGBA"))
    alpha=rgba[...,3]
    if background is None:
        _fail((alpha<128).any(),"Supply transparent foreground or explicit background color.")
    else:
        _fail(isinstance(background,list) and len(background)==3 and all(type(c) is int and 0<=c<=255 for c in background),"Invalid background RGB.")
        _fail(type(tolerance) in (int,float) and 0<=tolerance<=255,"Invalid background tolerance.")
        mask=np.max(np.abs(rgba[...,:3].astype(np.int16)-np.array(background)),axis=-1)>tolerance
        alpha=np.where(mask,alpha,0).astype(np.uint8)
    yy,xx=np.where(alpha>=128)
    _fail(len(xx)>0 and not np.all(alpha>=128),"Empty or full-frame foreground mask.")
    cropped=np.dstack((rgba[...,:3],alpha))[yy.min():yy.max()+1,xx.min():xx.max()+1]
    # Square center padding with 85% foreground extent, neutral gray alpha composite.
    foreground=Image.fromarray(cropped,"RGBA");scale=435/max(foreground.size)
    foreground=foreground.resize(tuple(max(1,round(x*scale)) for x in foreground.size),Image.Resampling.LANCZOS)
    canvas=Image.new("RGBA",(512,512),(128,128,128,255))
    canvas.alpha_composite(foreground,((512-foreground.width)//2,(512-foreground.height)//2))
    return canvas.convert("RGB")
def convert_mesh(vertices,faces,colors,bounds,seed):
    import numpy as np
    v=np.asarray(vertices,dtype=np.float64);f=np.asarray(faces)
    _fail(v.ndim==2 and v.shape[1]==3 and 3<=len(v)<=500000 and np.isfinite(v).all(),"Invalid generated vertex array.")
    _fail(f.ndim==2 and f.shape[1]==3 and 1<=len(f)<=1000000 and np.issubdtype(f.dtype,np.integer) and f.min()>=0 and f.max()<len(v),"Invalid generated triangles.")
    # The upstream README notes OBJ may need orientation conversion; use
    # Z-up to Y-up proper rotation. Actual learned orientation not qualified.
    v=v[:,[0,2,1]];v[:,2]*=-1
    lo=v.min(axis=0);hi=v.max(axis=0);ext=hi-lo
    _fail(np.all(ext>1e-7),"Collapsed learned mesh.")
    center=(lo+hi)*.5;center[1]=lo[1];v=(v-center)/ext*np.asarray(bounds)
    keep=np.linalg.norm(np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]]),axis=1)>1e-14
    f=f[keep];_,unique=np.unique(np.sort(f,axis=1),axis=0,return_index=True);f=f[np.sort(unique)]
    _fail(len(f)>0,"No valid learned triangles.")
    out={"version":1,"name":"TripoSR "+str(seed),"positions":v.reshape(-1).tolist(),"indices":f.reshape(-1).tolist(),"materials":[{"name":"Learned surface","color":[1,1,1],"roughness":.8,"metalness":0}]}
    if colors is not None:
        c=np.asarray(colors)
        _fail(c.ndim==2 and c.shape[0]==v.shape[0] and c.shape[1] in (3,4) and np.isfinite(c).all(),"Invalid vertex colors.")
        c=c[:,:3].astype(float)
        if np.issubdtype(np.asarray(colors).dtype,np.integer):c/=255
        c=np.clip(c,0,1);c=np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)
        out["colors"]=c.reshape(-1).tolist()
    return out

class TripoSR:
    id="triposr";operations=["image-to-3d"];model="stabilityai/TripoSR";license="MIT (model card)";revision=REVISION
    hardware="CUDA workstation; >1.67GB checkpoint and upstream ~6GB VRAM; no phone inference"
    def available(self):
        code,snapshot=_paths()
        if code is None:return False,"Configure reviewed local SCULTA_TRIPOSR_CODE and SCULTA_TRIPOSR_SNAPSHOT; no downloads."
        if not _trusted_source(code):return False,"Use clean pinned official TripoSR source checkout."
        if any(not (snapshot/f).is_file() or (snapshot/f).stat().st_size!=x[0] for f,x in FILES.items()):return False,"Missing pinned local checkpoint or config."
        try:
            for package in REQUIRED:
                if importlib.util.find_spec(package) is None:return False,"Missing reviewed dependency "+package
            import torch
            if not torch.cuda.is_available():return False,"CUDA unavailable."
            if tuple(int(x) for x in torch.__version__.split("+")[0].split(".")[:2])<(2,6):return False,"Requires audited Torch >=2.6 weights-only loader."
        except Exception:return False,"Local dependency initialization failed."
        return True,"Pinned source and local files located; all hashes checked before loading."
    def run(self,op,input,files,seed,out,progress,cancelled):
        _fail(op=="image-to-3d","Only one image is supported.")
        path,bg,tolerance,bounds=_request(input,files)
        ok,reason=self.available()
        if not ok:raise RuntimeError(reason)
        code,snapshot=_paths();_pinned(snapshot,cancelled,progress)
        image=prepare_image(path,bg,tolerance)
        if cancelled():raise RuntimeError("Cancelled")
        # Trusted pinned source checkout only. The upstream constructor calls
        # hf_hub_download for the DINO config. Intercept that exact call, never
        # invoke upstream from_pretrained or network fallback.
        import torch
        from omegaconf import OmegaConf
        sys.path.insert(0,str(code))
        old_bytecode=sys.dont_write_bytecode;sys.dont_write_bytecode=True
        try:
            import tsr.system as system
            from tsr.models.tokenizers import image as image_tokenizer
            _fail(Path(system.__file__).resolve().is_relative_to(code),"Unexpected TripoSR source module.")
            _fail(Path(image_tokenizer.__file__).resolve().is_relative_to(code),"Unexpected tokenizer source module.")
            def local_config(*,repo_id,filename,**kwargs):
                _fail(repo_id=="facebook/dino-vitb16" and filename=="config.json" and not kwargs,"Unexpected remote dependency request.")
                return str(snapshot/"dino-config.json")
            original=image_tokenizer.hf_hub_download;image_tokenizer.hf_hub_download=local_config
            try:
                cfg=OmegaConf.load(snapshot/"config.yaml");OmegaConf.resolve(cfg)
                model=system.TSR(cfg)
            finally:image_tokenizer.hf_hub_download=original
            # Do not use upstream torch.load default; never allow unsafe globals.
            ckpt=torch.load(snapshot/"model.ckpt",map_location="cpu",weights_only=True)
            model.load_state_dict(ckpt,strict=True);del ckpt
            model.renderer.set_chunk_size(8192);model=model.eval().to("cuda")
            if cancelled():raise RuntimeError("Cancelled")
            progress(.25,"Running learned image encoder")
            torch.manual_seed(seed)
            with torch.inference_mode():
                codes=model([image],device="cuda")
                if cancelled():raise RuntimeError("Cancelled")
                progress(.6,"Extracting learned mesh")
                mesh=model.extract_mesh(codes,True,resolution=128)[0]
            if cancelled():raise RuntimeError("Cancelled")
            colors=mesh.visual.vertex_colors if getattr(mesh.visual,"kind",None)=="vertex" else None
            data=convert_mesh(mesh.vertices,mesh.faces,colors,bounds,seed)
            name="asset.mesh.json";(Path(out)/name).write_text(json.dumps(data,separators=(",",":"),allow_nan=False),encoding="utf-8")
        finally:
            sys.dont_write_bytecode=old_bytecode;sys.path.remove(str(code))
        return {"assets":[{"name":name,"kind":"mesh","mime":"application/json"}],
                "metrics":{"vertices":len(data["positions"])//3,"triangles":len(data["indices"])//3},
                "warnings":["Single-image learned inference does not recover hidden geometry accurately. Shape extent post-scaled, approximate vertex color and no production UV atlas. No calibrated camera solution."],
                "settings":{"source":SOURCE,"dinoConfigRevision":DINO_CONFIG_REVISION,"resolution":128,"bounds":bounds,"seed":seed}}
PROVIDERS=[TripoSR()]
