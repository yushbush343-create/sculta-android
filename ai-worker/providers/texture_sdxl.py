"""Opt-in local SDXL tile generation. No model downloads or custom code."""
from __future__ import annotations
import hashlib
import importlib.metadata
import os
from pathlib import Path

MODEL = "stabilityai/stable-diffusion-xl-base-1.0"
REVISION = "462165984030d82259a11f4367a4eed129e94a7b"
WEIGHTS = {
    "text_encoder/model.fp16.safetensors": (246144152, "660c6f5b1abae9dc498ac2d21e1347d2abdb0cf6c0c0c8576cd796491d9a6cdd"),
    "text_encoder_2/model.fp16.safetensors": (1389382176, "ec310df2af79c318e24d20511b601a591ca8cd4f1fce1d8dff822a356bcdb1f4"),
    "unet/diffusion_pytorch_model.fp16.safetensors": (5135149760, "83e012a805b84c7ca28e5646747c90a243c65c8ba4f070e2d7ddc9d74661e139"),
    "vae/diffusion_pytorch_model.fp16.safetensors": (167335342, "bcb60880a46b63dea58e9bc591abe15f8350bde47b405f9c38f4be70c6161e68"),
}
DEPENDENCIES = {"diffusers":"0.34.0", "transformers":"4.53.3", "torch":"2.7.1", "safetensors":"0.5.3", "accelerate":"1.8.1"}

def validate_input(spec, files):
    if files:
        raise ValueError("SDXL material adapter is text-only. Local reference tiling handles images.")
    if not isinstance(spec, dict) or set(spec)-{"prompt","negativePrompt","size","steps"}:
        raise ValueError("Unexpected texture model setting.")
    prompt,negative=spec.get("prompt"),spec.get("negativePrompt","")
    if not isinstance(prompt,str) or not prompt.strip() or len(prompt)>1000:
        raise ValueError("Use a prompt up to 1000 characters.")
    if not isinstance(negative,str) or len(negative)>1000:
        raise ValueError("Invalid negative prompt.")
    if spec.get("size",512)!=512 or type(spec.get("steps",25)) is not int or not 15<=spec.get("steps",25)<=40:
        raise ValueError("Use 512 px and 15–40 steps.")
    return prompt.strip(),negative,spec.get("steps",25)

def _path():
    p=os.environ.get("SCULTA_SDXL_SNAPSHOT")
    return Path(p).expanduser() if p else None

def _verify(path,cancelled):
    for rel,(size,digest) in WEIGHTS.items():
        item=path/rel
        if not item.is_file() or item.stat().st_size!=size:
            raise ValueError("Pinned weights absent or wrong size: "+rel)
        h=hashlib.sha256()
        with item.open("rb") as stream:
            while True:
                if cancelled():raise RuntimeError("Cancelled.")
                chunk=stream.read(1024*1024)
                if not chunk:break
                h.update(chunk)
        if h.hexdigest()!=digest:raise ValueError("Pinned model weight SHA-256 mismatch: "+rel)

class SDXLTextureProvider:
    id="sdxl-material"
    operations=["texture"]
    model=MODEL
    revision=REVISION
    license="CreativeML Open RAIL++-M (separate use restrictions)"
    hardware="CUDA workstation; >6.9 GB local fp16 snapshot; no mobile inference"

    def available(self):
        if os.environ.get("SCULTA_SDXL_LICENSE_ACCEPTED")!="1":
            return False,"Review the model's Open RAIL++-M terms before enabling. No weights are bundled."
        path=_path()
        if path is None or any(not (path/k).is_file() or (path/k).stat().st_size!=v[0] for k,v in WEIGHTS.items()):
            return False,"Configure SCULTA_SDXL_SNAPSHOT with the exact local fp16 snapshot."
        for dep,version in DEPENDENCIES.items():
            try:
                if importlib.metadata.version(dep).split("+")[0]!=version:return False,f"Install pinned {dep}=={version} in isolated worker."
            except importlib.metadata.PackageNotFoundError:return False,f"Missing {dep}=={version}."
        try:
            import torch
            if not torch.cuda.is_available():return False,"CUDA unavailable."
        except Exception:return False,"CUDA runtime failed."
        return True,"Local pinned snapshot located; hashes checked before loading."

    def run(self,op,input,files,seed,out,progress,cancelled):
        if op!="texture":raise ValueError("Unsupported operation.")
        prompt,negative,steps=validate_input(input,files)
        ok,msg=self.available()
        if not ok:raise RuntimeError(msg)
        path=_path()
        progress(.03,"Verifying local model weights")
        _verify(path,cancelled)
        if cancelled():raise RuntimeError("Cancelled.")
        import torch
        from diffusers import StableDiffusionXLPipeline,AutoencoderKL,UNet2DConditionModel,EulerDiscreteScheduler
        from transformers import CLIPTokenizer,CLIPTextModel,CLIPTextModelWithProjection
        safe=dict(local_files_only=True,use_safetensors=True,variant="fp16",torch_dtype=torch.float16)
        tsafe=dict(local_files_only=True,use_safetensors=True,variant="fp16",torch_dtype=torch.float16)
        # Explicit classes, no arbitrary remote pipeline code or pickle.
        enc1=CLIPTextModel.from_pretrained(path/"text_encoder",**tsafe)
        enc2=CLIPTextModelWithProjection.from_pretrained(path/"text_encoder_2",**tsafe)
        vae=AutoencoderKL.from_pretrained(path/"vae",**safe)
        unet=UNet2DConditionModel.from_pretrained(path/"unet",**safe)
        tok1=CLIPTokenizer.from_pretrained(path/"tokenizer",local_files_only=True)
        tok2=CLIPTokenizer.from_pretrained(path/"tokenizer_2",local_files_only=True)
        scheduler=EulerDiscreteScheduler.from_pretrained(path/"scheduler",local_files_only=True)
        pipe=StableDiffusionXLPipeline(vae=vae,text_encoder=enc1,text_encoder_2=enc2,tokenizer=tok1,tokenizer_2=tok2,unet=unet,scheduler=scheduler).to("cuda")
        def update(pipeline,index,timestep,callback_kwargs):
            if cancelled():raise RuntimeError("Cancelled.")
            progress(.15+.75*(index+1)/steps,"Generating diffuse texture")
            return callback_kwargs
        with torch.inference_mode():
            result=pipe("Flat surface photo, orthographic squared material swatch, evenly lit: "+prompt,
                negative_prompt="objects, cast shadow, perspective, scene, letters, watermark, "+negative,
                width=512,height=512,num_inference_steps=steps,generator=torch.Generator(device="cuda").manual_seed(seed),
                callback_on_step_end=update)
        if cancelled():raise RuntimeError("Cancelled.")
        result.images[0].convert("RGB").save(out/"basecolor.png")
        del pipe
        torch.cuda.empty_cache()
        return {"assets":[{"name":"basecolor.png","kind":"image","mime":"image/png"}],
            "metrics":{"width":512,"height":512},
            "warnings":["Neural diffuse texture candidate; not calibrated BRDF or measured roughness/normal. Editor can estimate other channels."],
            "settings":{"prompt":prompt,"negativePrompt":negative,"steps":steps,"seed":seed}}

PROVIDERS=[SDXLTextureProvider()]
