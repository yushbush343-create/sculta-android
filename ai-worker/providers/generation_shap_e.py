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

def _model_path():
    raw = os.environ.get("SCULTA_SHAPE_E_SNAPSHOT", "")
    return Path(raw).expanduser() if raw else None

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
    hardware = "CUDA workstation; pinned fp16 snapshot >1.3 GB; no Android inference"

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
            if not torch.cuda.is_available():
                return False, "CUDA unavailable; mobile and CPU inference not qualified."
        except Exception:
            return False, "Torch CUDA could not initialize."
        return True, "Local pinned CUDA snapshot found; hashes checked before loading."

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
        progress(.12, "Loading local learned model")
        # Explicit local classes and component paths avoid remote custom code
        # or stale model_index mappings to legacy pickle-only files.
        safe=dict(local_files_only=True,use_safetensors=True,variant="fp16",torch_dtype=torch.float16)
        tokenizer=CLIPTokenizer.from_pretrained(str(path/"tokenizer"),local_files_only=True)
        _validate_prompt_tokens(tokenizer,prompt)
        if cancelled(): raise RuntimeError("Cancelled")
        prior=PriorTransformer.from_pretrained(str(path/"prior"),**safe)
        renderer=ShapERenderer.from_pretrained(str(path/"renderer"),**safe)
        encoder=CLIPTextModelWithProjection.from_pretrained(str(path/"text_encoder"),**safe)
        scheduler=HeunDiscreteScheduler.from_pretrained(str(path/"scheduler"),local_files_only=True)
        pipe=ShapEPipeline(prior=prior,shap_e_renderer=renderer,text_encoder=encoder,tokenizer=tokenizer,scheduler=scheduler).to("cuda")
        if cancelled(): raise RuntimeError("Cancelled")
        progress(.25, "Generating learned latent")
        # Diffusers Shap-E v0.34 has no denoising callback. Preserve explicit
        # cancel checks around costly stages; never describe cancellation as instant.
        with torch.inference_mode():
            latents=pipe(prompt=prompt,generator=torch.Generator("cuda").manual_seed(seed),
                         num_inference_steps=64,guidance_scale=15.0,output_type="latent").images
            if cancelled(): raise RuntimeError("Cancelled")
            progress(.7,"Decoding learned mesh")
            result=renderer.decode_to_mesh(latents[0][None,:],torch.device("cuda"))
        if cancelled(): raise RuntimeError("Cancelled")
        vertices=result.verts.detach().cpu().float().numpy()
        indices=result.faces.detach().cpu().long().numpy()
        channels=result.vertex_channels or {}
        colors=None
        if all(k in channels for k in ("R","G","B")):
            colors=np.stack([channels[k].detach().cpu().float().numpy().reshape(-1) for k in ("R","G","B")],axis=-1)
        resultdoc,metrics=_normalize_mesh(vertices,indices,colors,size,seed)
        if cancelled(): raise RuntimeError("Cancelled")
        filename="asset.mesh.json"
        (Path(out)/filename).write_text(json.dumps(resultdoc,separators=(",",":"),allow_nan=False),encoding="utf-8")
        progress(1,"Editable mesh decoded")
        return {"assets":[{"name":filename,"kind":"mesh","mime":"application/json"}],
                "metrics":metrics,
                "warnings":["Learned Shap-E low-resolution mesh and vertex color, not production UV/PBR or topology. Style is a prompt adjective. Dimensions are applied by post scaling; cancellation may wait for the current inference stage."],
                "settings":{"steps":64,"guidance":15,"effectivePrompt":prompt,"size":size,"weights":REVISION,"device":"cuda"}}

PROVIDERS=[ShapEProvider()]
