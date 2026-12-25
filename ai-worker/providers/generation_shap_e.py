"""Optional OpenAI Shap-E inference, using only verified local safetensors.

No implicit model downloads/installations. See docs/gap14-generation.md.
"""
from __future__ import annotations
import hashlib
import importlib.metadata
import importlib.util
import json
import os
from pathlib import Path

REVISION = "7bd337afdea1c17842e1c3cc45c4e268356dba40"
WEIGHTS = {
    "prior/diffusion_pytorch_model.fp16.safetensors": (
        631435880, "04ad95e7374796a817f5b5a32b885be457b013ffdadf5da2f99883886f417aac"),
    "renderer/diffusion_pytorch_model.fp16.safetensors": (
        452597858, "394d52e159447b2bfb944d3bfa4f438180b72ba40644dc4c730282e7a9b62c65"),
    "text_encoder/model.fp16.safetensors": (
        247324608, "fc42badf529dd83f2f7c3d20fe6bda1e22036162f37c4c668b9e130884e20561"),
}
CONFIG = {
    "prior/config.json": (489, "adc182bfcce5b1f1b311c06c5f8bbc6d4bbbdf29f474460cc7a25815c40ab13f"),
    "renderer/config.json": (496, "34a775996b2412e8703a4a9add265b2cd39b9e4c6b38db4442baaedb0319b220"),
    "text_encoder/config.json": (626, "2aae30af8293e549e2b0f842c6f4bed27e370921d971882e90c0f1a32cef6e53"),
    "scheduler/scheduler_config.json": (276, "dfbcacfd3b975b08c85c433a17a3d59101733a09ef21deb0d4718d27d6a6564c"),
    "tokenizer/vocab.json": (1059962, "e089ad92ba36837a0d31433e555c8f45fe601ab5c221d4f607ded32d9f7a4349"),
    "tokenizer/merges.txt": (524619, "9fd691f7c8039210e0fced15865466c65820d09b63988b0174bfe25de299051a"),
    "tokenizer/tokenizer_config.json": (737, "19d7b034cb0cc3ce9766c2231373ab8aa8991fc72e2c8f76558bfaae3de0d563"),
    "tokenizer/special_tokens_map.json": (472, "c4864a9376a8401918425bed71fc14fc0e81f9b59ec45c1cf96cccb2df508eac"),
}
DEPENDENCIES = {
    "diffusers": "0.34.0", "transformers": "4.53.3", "torch": "2.7.1",
    "safetensors": "0.5.3", "accelerate": "1.8.1"
}

# Marching-cubes lookup table: the fp16 renderer lacks these buffers and diffusers
# 0.34 leaves them zero, which decodes to an empty mesh. Copied from
# shap_e_renderer/diffusion_pytorch_model.bin at REVISION (MIT), sha256
# 2b63c2b52fbff7cc2c0b88b196f169e8adbcc2c298cadab30afe63c8a7241a05.
# One word per corner-sign case; each hex digit is a cube edge, three per triangle.
MC_CASES = (
    "- 048 095 894954 41a 0181a8 095a41 1a55a99a8 5b1 480b15 9b0b10 48118bb89 45a5ba 5b00b88ba 09449aa9b "
    "89b8ba 862 460620 950628 952256654 41a286 62aa21120 a41095628 5295625161a6 5b1628 206046b15 "
    "10b09b628 b19169962146 ba5a45286 0525a25ba2a6 09449aa9b286 a6229aa9b 927 048792 025275 278874475 "
    "41a792 a81801792 752502a41 5171871a8782 b15279 8045b1279 b17712210 8148b182b27b 45a5ba279 "
    "5b00b88ba792 a4b42bb27402 8277b88ba 678798 049947746 860065567 467475 9878671a4 1a0a70079a67 "
    "860065567a41 51aa65567 67879815b 04994774615b 08187186717b 7b1147746 86787945bba4 5baa0560a690679 "
    "867708b07b40ba4 ba67b6 a36 80436a 09536a 54948936a 134364 806603301 643413950 958538836513 15b6a3 "
    "b1548036a 9b0b106a3 48118bb896a3 36bb65564 0680360535b3 4060b609b6b3 b3668bb89 8a2a32 a34430032 "
    "32a28a509 4a5a25a32529 418812213 013032 418812213509 295512213 8a2a325b1 a34430032b15 09b0b18a3328 "
    "a3224a9429149b1 5b4b24428b32 05bb30032 09bb4034b384328 329b39 792a36 480279a36 025275a36 "
    "27887447536a 134364927 806603301927 413436027750 275582185168136 279b156a3 04892715ba36 b17712210a36 "
    "8148b182b27b36a 36bb65564279 0680360535b3792 3644b30b407b027 8368b387b278 79339aa98 4904794a7a37 "
    "5070a77a308a 4a3374475 849439413937 379903301 413384783708750 751371 79339aa985b1 4904794a7a37b15 "
    "b1007b8708378a3 4b147b437a34 7988374384b345b 0790370b35b0 408b37 7b3 b73 0483b7 5093b7 8949543b7 "
    "a4173b 0181a873b 9501a473b 1a55a99a83b7 571731 317157804 739930031 143493489397 a43347745 "
    "80a07aa73057 9409a497a73a 9733a99a8 286b73 460620b73 6289503b7 952256654b73 1a4628b73 62aa2112073b "
    "09541a28673b 5295625161a63b7 571731862 046062573315 739930031628 731197491429462 a43347745862 "
    "6200a65a053a573 9409a497a73a628 9629a693a739 2393b9 b93923480 50bb03302 48583553b823 2393b941a "
    "92393b01aa80 50bb0330241a 1a88512582b523b 925521123 925521123804 023031 148821123 59493492343a "
    "923359a53a05a80 3a4403302 a823a2 3b66b88b9 90b06b046b63 0b503b083863 63bb56654 3b66b88b91a4 "
    "3b99630690a601a 0b503b083863a41 53b5635a61a5 153583386598 046690396359315 086630031 314634 "
    "a4553a935963986 90563a 0a403a063860 3a6 ab6b76 76b6ab048 ab6b76095 489495ab776a b71174476 "
    "1b0b60b76068 b71174476950 b7661b816851895 15aa56657 15aa56657048 09196116a976 4899147197a176a 457476 "
    "680056657 409974476 768978 28778bb8a 0424b22b74ab 28778bb8a095 954429a24a72ab7 1841281b2b72 "
    "1b7721120 1841281b2b72950 195129172b71 a18178157872 1577a12a724a204 28aa7217a197109 14a972 728847745 "
    "205725 428472497094 297 6a22a99ab 6a22a99ab480 b5a52a502a26 6abb2652b582548 4161966921b9 "
    "801168b61b26b92 5022b56b261b641 b51268 5a156a596926 5a156a596926804 26aa12210 16a126182481 592265564 "
    "580568526925 640260 682 8ab8b9 9044a99ab b5008bb8a 54ab5a 8411b88b9 b901b0 8508b581b418 b51 "
    "a1559aa98 9159a194a049 108a18 14a 984594 905 408 - "
).split()

def mc_tables(torch):
    cases=torch.zeros(256,5,3,dtype=torch.long)
    masks=torch.zeros(256,5,dtype=torch.bool)
    for row,word in enumerate(MC_CASES):
        for t in range(0 if word=="-" else len(word)//3):
            cases[row,t]=torch.tensor([int(c,16) for c in word[3*t:3*t+3]])
            masks[row,t]=True
    return cases,masks

def _model_path():
    raw = os.environ.get("SCULTA_SHAPE_E_SNAPSHOT", "")
    return Path(raw).expanduser() if raw else None

def cpu_opted_in():
    """CPU inference takes minutes to hours, so the operator must ask for it."""
    return os.environ.get("SCULTA_AI_ALLOW_CPU") == "1"

# Spinning OpenMP threads stall CPU inference badly on a shared host; must be set before torch loads.
if cpu_opted_in():
    os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")

def _device(torch):
    if torch.cuda.is_available():
        return "cuda"
    return "cpu" if cpu_opted_in() else None

def _safe_component_file(path, file, size):
    item=path/file
    try:
        parts=Path(file).parts
        return not path.is_symlink() and all(not path.joinpath(*parts[:i]).is_symlink() for i in range(1,len(parts)+1)) and item.is_file() and item.stat().st_nlink==1 and item.stat().st_size==size
    except OSError:return False

def _verify_snapshot(path, cancelled, progress, *, exact=False):
    table={**WEIGHTS,**CONFIG}
    if exact:
        # Prevent unverified optional tokenizer/config files from influencing
        # from_pretrained. Use the offline installer to create a clean snapshot.
        for folder in {Path(f).parts[0] for f in table}:
            directory=path/folder
            if directory.is_dir():
                for entry in directory.iterdir():
                    if entry.relative_to(path).as_posix() not in table:
                        raise ValueError(f"Unverified file in local component: {entry.name}. Use the offline installer.")
    for file, (size, digest) in table.items():
        item = path / file
        if not _safe_component_file(path, file, size):
            raise ValueError(f"Missing or wrong-size pinned model file: {file}")
        h = hashlib.sha256()
        with item.open("rb") as stream:
            while True:
                if cancelled():
                    raise RuntimeError("Cancelled")
                data = stream.read(1024 * 1024)
                if not data:
                    break
                h.update(data)
        if h.hexdigest() != digest:
            raise ValueError(f"Pinned model file hash mismatch: {file}")
        progress(.05, f"Verified {file}")


def _input(spec):
    prompt = spec.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt)>2000:
        raise ValueError("Prompt must contain 1–2000 characters.")
    if spec.get("negativePrompt"):
        raise ValueError("Shap-E has no negative-prompt input.")
    style = spec.get("style", "realistic")
    if style not in ("realistic", "stylized", "low-poly"):
        raise ValueError("Unsupported style.")
    size = [spec.get(k, 1) for k in ("width","height","depth")]
    if not all(type(x) in (float,int) and .001 <= x <= 1000 for x in size):
        raise ValueError("Invalid target dimensions.")
    # Style is a prompt adjective, not a controllable topology guarantee.
    return (prompt.strip() + ", " + {"realistic":"realistic", "stylized":"stylized", "low-poly":"low-poly style"}[style]), size

def _validate_prompt_tokens(tokenizer, prompt):
    # Diffusers v0.34.0 ShapEPipeline._encode_prompt silently truncates the
    # CLIP prompt at model_max_length, including any appended style.
    # https://github.com/huggingface/diffusers/blob/v0.34.0/src/diffusers/pipelines/shap_e/pipeline_shap_e.py#L147-L170
    limit=tokenizer.model_max_length
    if len(tokenizer(prompt,padding=False,truncation=False)["input_ids"])>limit:
        raise ValueError(f"Shap-E supports up to {limit} tokens including style and special tokens. Shorten your prompt.")


def _normalize_mesh(vertices, indices, colors, size, seed):
    """Normalize decoded surface only; keep all indexed channels aligned."""
    import numpy as np

    vertices=np.asarray(vertices)
    indices=np.asarray(indices)
    if vertices.ndim!=2 or vertices.shape[1]!=3 or indices.ndim!=2 or indices.shape[1]!=3:
        raise ValueError("Unexpected model mesh shape.")
    if not (3<=len(vertices)<=500000 and 1<=len(indices)<=1000000):
        raise ValueError("Learned mesh exceeds editable mesh budget.")
    if not np.isfinite(vertices).all() or not np.issubdtype(indices.dtype,np.integer) or indices.min()<0 or indices.max()>=len(vertices):
        raise ValueError("Learned mesh has invalid vertices or faces.")
    if colors is not None:
        colors=np.asarray(colors)
        if colors.shape!=vertices.shape or not np.isfinite(colors).all():
            raise ValueError("Invalid generated vertex channels.")
    before_vertices,before_faces=len(vertices),len(indices)

    # Convert Z-up source to Y-up by a proper rotation (determinant +1).
    # Use float64 for geometric predicates to match the editor's JS validator.
    vertices=vertices[:,[0,2,1]].astype(np.float64)
    vertices[:,2]*=-1

    def magnitude(points,faces):
        return np.linalg.norm(np.cross(points[faces[:,1]]-points[faces[:,0]],
                                        points[faces[:,2]]-points[faces[:,0]]),axis=1)

    def compact(points,faces,channels):
        if not len(faces): raise ValueError("No valid learned triangles.")
        referenced,inverse=np.unique(faces,return_inverse=True)
        return points[referenced],inverse.reshape(faces.shape),None if channels is None else channels[referenced]

    def fit(points):
        mn=points.min(axis=0);mx=points.max(axis=0);extent=mx-mn
        if np.any(extent<1e-7): raise ValueError("Collapsed learned mesh.")
        center=(mn+mx)*.5;center[1]=mn[1]
        return ((points-center)/extent*np.asarray(size,dtype=np.float64)).astype(np.float32)

    # Remove collapsed faces before fitting. Otherwise orphan outliers from
    # rejected faces alter requested extents and create undefined vertex normals.
    indices=indices[magnitude(vertices,indices)>0]
    _,unique=np.unique(np.sort(indices,axis=1),axis=0,return_index=True)
    indices=indices[np.sort(unique)]
    vertices,indices,colors=compact(vertices,indices,colors)
    fitted=fit(vertices)
    valid=magnitude(fitted.astype(np.float64),indices)>1e-14
    if not valid.all():
        # Rescale only the surviving indexed surface. Fail safely if float32
        # quantization introduces another degenerate triangle after fitting.
        vertices,indices,colors=compact(vertices,indices[valid],colors)
        fitted=fit(vertices)
        if not (magnitude(fitted.astype(np.float64),indices)>1e-14).all():
            raise ValueError("Learned mesh collapsed at editable precision.")
    resultdoc={"version":1,"name":"Learned mesh "+str(seed),"positions":fitted.reshape(-1).tolist(),
               "indices":indices.reshape(-1).tolist(),
               "materials":[{"name":"Learned surface","color":[1,1,1],"roughness":.8,"metalness":0}]}
    if colors is not None:
        # Diffusers v0.34.0 ShapERenderer.decode_to_mesh already calls
        # _convert_srgb_to_linear on textures before setting vertex_channels:
        # https://github.com/huggingface/diffusers/blob/v0.34.0/src/diffusers/pipelines/shap_e/renderer.py#L1035-L1047
        resultdoc["colors"]=np.clip(colors,0,1).reshape(-1).tolist()
    return resultdoc,{"vertices":len(vertices),"triangles":len(indices),
                      "rejectedFaces":before_faces-len(indices),"removedVertices":before_vertices-len(vertices)}

class ShapEProvider:
    id = "shap-e"
    operations = ["text-to-3d"]
    license = "MIT (model card)"
    model = "openai/shap-e"
    revision = REVISION
    hardware = "CUDA workstation, or CPU by operator opt-in (SCULTA_AI_ALLOW_CPU=1); pinned fp16 snapshot >1.3 GB; no Android inference"

    def available(self):
        path = _model_path()
        if path is None:
            return False, "Configure SCULTA_SHAPE_E_SNAPSHOT with locally installed pinned revision; weights are never fetched automatically."
        if any(not _safe_component_file(path,f,v[0]) for f,v in WEIGHTS.items()):
            return False, "Pinned safetensors absent or wrong size."
        if any(not _safe_component_file(path,f,v[0]) for f,v in CONFIG.items()):
            return False, "Pinned model configurations are incomplete."
        for dep, version in DEPENDENCIES.items():
            try:
                actual=importlib.metadata.version(dep).split("+")[0]
                if actual!=version:
                    return False, f"Install the pinned {dep}=={version} in the isolated worker environment."
            except importlib.metadata.PackageNotFoundError:
                return False, f"Missing {dep}=={version}."
        try:
            import torch
            device=_device(torch)
            if device is None:
                return False, "CUDA unavailable. Set SCULTA_AI_ALLOW_CPU=1 to opt into slow CPU inference."
        except Exception:
            return False, "Torch CUDA could not initialize."
        return True, f"Local pinned snapshot found for {device.upper()}; hashes checked before loading."

    def run(self, op, input, files, seed, out, progress, cancelled):
        if op != "text-to-3d" or files:
            raise ValueError("Shap-E supports text-only generation; send no files.")
        prompt, size = _input(input)
        ok, reason=self.available()
        if not ok:
            raise RuntimeError(reason)
        path=_model_path()
        _verify_snapshot(path,cancelled,progress,exact=True)
        if cancelled(): raise RuntimeError("Cancelled")
        import torch
        import numpy as np
        from diffusers import ShapEPipeline, PriorTransformer, HeunDiscreteScheduler
        from diffusers.pipelines.shap_e.renderer import ShapERenderer
        from transformers import CLIPTokenizer, CLIPTextModelWithProjection
        device=_device(torch)
        progress(.12, "Loading local learned model")
        # Explicit local classes and component paths avoid remote custom code
        # or stale model_index mappings to legacy pickle-only files.
        safe=dict(local_files_only=True,use_safetensors=True,variant="fp16",torch_dtype=torch.float16 if device=="cuda" else torch.float32)
        tokenizer=CLIPTokenizer.from_pretrained(str(path/"tokenizer"),local_files_only=True)
        _validate_prompt_tokens(tokenizer,prompt)
        if cancelled(): raise RuntimeError("Cancelled")
        prior=PriorTransformer.from_pretrained(str(path/"prior"),**safe)
        renderer=ShapERenderer.from_pretrained(str(path/"renderer"),**safe)
        renderer.mesh_decoder.cases,renderer.mesh_decoder.masks=mc_tables(torch)
        encoder=CLIPTextModelWithProjection.from_pretrained(str(path/"text_encoder"),**safe)
        scheduler=HeunDiscreteScheduler.from_pretrained(str(path/"scheduler"),local_files_only=True)
        pipe=ShapEPipeline(prior=prior,shap_e_renderer=renderer,text_encoder=encoder,tokenizer=tokenizer,scheduler=scheduler).to(device)
        if cancelled(): raise RuntimeError("Cancelled")
        progress(.25, "Generating learned latent")
        # Diffusers Shap-E v0.34 has no denoising callback. Preserve explicit
        # cancel checks around costly stages; never describe cancellation as instant.
        with torch.inference_mode():
            latents=pipe(prompt=prompt,generator=torch.Generator(device).manual_seed(seed),
                         num_inference_steps=64,guidance_scale=15.0,output_type="latent").images
            if cancelled(): raise RuntimeError("Cancelled")
            progress(.7,"Decoding learned mesh")
            result=renderer.decode_to_mesh(latents[0][None,:],torch.device(device))
        if cancelled(): raise RuntimeError("Cancelled")
        vertices=result.verts.detach().cpu().float().numpy()
        indices=result.faces.detach().cpu().long().numpy()
        channels=result.vertex_channels or {}
        colors=None
        if all(k in channels for k in ("R","G","B")):
            colors=np.stack([channels[k].detach().cpu().float().numpy().reshape(-1) for k in ("R","G","B")],axis=-1)
        # Shap-E is Z-up, the editor is Y-up: rotate -90 degrees about X (keeps winding).
        vertices=vertices[:,[0,2,1]]*np.asarray([1,1,-1],dtype=vertices.dtype)
        resultdoc,metrics=_normalize_mesh(vertices,indices,colors,size,seed)
        if cancelled(): raise RuntimeError("Cancelled")
        filename="asset.mesh.json"
        (Path(out)/filename).write_text(json.dumps(resultdoc,separators=(",",":"),allow_nan=False),encoding="utf-8")
        progress(1,"Editable mesh decoded")
        return {"assets":[{"name":filename,"kind":"mesh","mime":"application/json"}],
                "metrics":metrics,
                "warnings":["Learned Shap-E low-resolution mesh and vertex color, not production UV/PBR or topology. Style is a prompt adjective. Dimensions are applied by post scaling; cancellation may wait for the current inference stage."],
                "settings":{"steps":64,"guidance":15,"effectivePrompt":prompt,"size":size,"weights":REVISION,"device":device}}

PROVIDERS=[ShapEProvider()]
