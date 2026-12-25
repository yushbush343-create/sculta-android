"""Opt-in local SDXL tile generation. No model downloads or custom code."""
from __future__ import annotations
import gc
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
# Hugging Face revision metadata: exact Git blob object IDs for small config/tokenizer files.
CONFIG = {
    'scheduler/scheduler_config.json': (479, 'e5bc8421e047838523be7acfb6720f167f7382f6'),
    'text_encoder/config.json': (565, 'cde352ada4bb95fdad2fc503b8121257cef215a6'),
    'text_encoder_2/config.json': (575, 'da1848b5ed17b676f021578838f12c4023b86379'),
    'tokenizer/merges.txt': (524619, '76e821f1b6f0a9709293c3b6b51ed90980b3166b'),
    'tokenizer/special_tokens_map.json': (472, '2c2130b544c0c5a72d5d00da071ba130a9800fb2'),
    'tokenizer/tokenizer_config.json': (737, '2e8612a429492973fe60635b3f44a28b065cfac0'),
    'tokenizer/vocab.json': (1059962, '469be27c5c010538f845f518c4f5e8574c78f7c8'),
    'tokenizer_2/merges.txt': (524619, '76e821f1b6f0a9709293c3b6b51ed90980b3166b'),
    'tokenizer_2/special_tokens_map.json': (460, 'ae0c5be6f35217e51c4c000fd325d8de0294e99c'),
    'tokenizer_2/tokenizer_config.json': (725, 'a8438e020c4497a429240d6b89e0bf9a6e2ffa92'),
    'tokenizer_2/vocab.json': (1059962, '469be27c5c010538f845f518c4f5e8574c78f7c8'),
    'unet/config.json': (1680, 'c8714c90f0e2409156da42781954416cb7df36af'),
    'vae/config.json': (642, 'a66a171ba7c8efb1a8fc3bdc64e65318eade8e13'),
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

def _regular(path,rel,size):
    item=path/rel
    # Require a materialized snapshot; no symlinks in the path to model files.
    current=path
    try:
        if current.is_symlink():return False
        for part in Path(rel).parts:
            current=current/part
            if current.is_symlink():return False
        if not item.is_file():return False
        stat=item.stat()
        return stat.st_size==size and stat.st_nlink==1
    except OSError:return False

def _verify(path,cancelled):
    # Explicit from_pretrained also consults optional files in component
    # directories (e.g. added_tokens.json), so verify the complete inventory.
    table=CONFIG|WEIGHTS
    for folder in {Path(f).parts[0] for f in table if len(Path(f).parts)>1}:
        if cancelled():raise RuntimeError("Cancelled.")
        directory=path/folder
        if directory.is_dir() and not directory.is_symlink():
            for entry in directory.iterdir():
                if entry.relative_to(path).as_posix() not in table:
                    raise ValueError("Unverified file in local component: "+entry.name)
    for rel,(size,digest) in CONFIG.items():
        if cancelled():raise RuntimeError("Cancelled.")
        if not _regular(path,rel,size):raise ValueError("Pinned configuration missing or unsafe: "+rel)
        data=(path/rel).read_bytes()
        # Git blob hash is SHA-1("blob " + byte-size + NUL + bytes); exact
        # object IDs are published at the pinned upstream model revision.
        actual=hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
        if actual!=digest:raise ValueError("Pinned configuration Git blob mismatch: "+rel)

    for rel,(size,digest) in WEIGHTS.items():
        item=path/rel
        if not _regular(path,rel,size):
            raise ValueError("Pinned weights absent or wrong size: "+rel)
        h=hashlib.sha256()
        with item.open("rb") as stream:
            while True:
                if cancelled():raise RuntimeError("Cancelled.")
                chunk=stream.read(1024*1024)
                if not chunk:break
                h.update(chunk)
        if h.hexdigest()!=digest:raise ValueError("Pinned model weight SHA-256 mismatch: "+rel)

def _effective_prompts(prompt,negative,tokenizers):
    positive="Seamless texture, close-up photo, top-down view, evenly lit: "+prompt
    negative="objects, cast shadow, perspective, scene, letters, watermark, "+negative
    # SDXL encodes both positive and negative text through two CLIP
    # tokenizers. The pipeline itself truncates to its model length and
    # does not reject overlength input. Check the exact final strings
    # with special tokens before loading expensive model components.
    for tokenizer in tokenizers:
        for label,text in (("positive",positive),("negative",negative)):
            ids=tokenizer(text,add_special_tokens=True,padding=False,truncation=False,verbose=False).input_ids
            if len(ids)>tokenizer.model_max_length:
                raise ValueError("SDXL "+label+" prompt exceeds its CLIP token budget; shorten the prompt.")
    return positive,negative

def _device(torch):
    if torch.cuda.is_available():return "cuda"
    # CPU needs an explicit operator opt-in: minutes per image and about 12 GB of RAM.
    return "cpu" if os.environ.get("SCULTA_AI_ALLOW_CPU")=="1" else None

class SDXLTextureProvider:
    id="sdxl-material"
    operations=["texture"]
    model=MODEL
    revision=REVISION
    license="CreativeML Open RAIL++-M (separate use restrictions)"
    hardware="CUDA workstation, or CPU with operator opt-in and about 12 GB free RAM; >6.9 GB local fp16 snapshot; no mobile inference"

    def available(self):
        if os.environ.get("SCULTA_SDXL_LICENSE_ACCEPTED")!="1":
            return False,"Review the model's Open RAIL++-M terms before enabling. No weights are bundled."
        path=_path()
        if path is None or any(not _regular(path,k,v[0]) for k,v in (WEIGHTS|CONFIG).items()):
            return False,"Configure SCULTA_SDXL_SNAPSHOT with the exact local fp16 snapshot."
        for dep,version in DEPENDENCIES.items():
            try:
                if importlib.metadata.version(dep).split("+")[0]!=version:return False,f"Install pinned {dep}=={version} in isolated worker."
            except importlib.metadata.PackageNotFoundError:return False,f"Missing {dep}=={version}."
        try:
            import torch
            if _device(torch) is None:return False,"CUDA unavailable."
        except Exception:return False,"Torch runtime failed."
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
        from PIL import Image
        from diffusers import StableDiffusionXLPipeline,AutoencoderKL,UNet2DConditionModel,EulerDiscreteScheduler
        from transformers import CLIPTokenizer,CLIPTextModel,CLIPTextModelWithProjection
        device=_device(torch);cpu=device=="cpu"
        # CPU loads the same fp16 files as float32 and holds one large stage at a time.
        dtype=torch.float32 if cpu else torch.float16
        safe=dict(local_files_only=True,use_safetensors=True,variant="fp16",torch_dtype=dtype)
        tsafe=safe
        # Explicit classes, no arbitrary remote pipeline code or pickle.
        tok1=CLIPTokenizer.from_pretrained(path/"tokenizer",local_files_only=True)
        tok2=CLIPTokenizer.from_pretrained(path/"tokenizer_2",local_files_only=True)
        positive,effective_negative=_effective_prompts(prompt,negative,(tok1,tok2))
        if cancelled():raise RuntimeError("Cancelled.")
        enc1=CLIPTextModel.from_pretrained(path/"text_encoder",**tsafe)
        enc2=CLIPTextModelWithProjection.from_pretrained(path/"text_encoder_2",**tsafe)
        scheduler=EulerDiscreteScheduler.from_pretrained(path/"scheduler",local_files_only=True)
        parts=dict(tokenizer=tok1,tokenizer_2=tok2,scheduler=scheduler)
        text=dict(prompt=positive,negative_prompt=effective_negative)
        if cpu:
            encoder=StableDiffusionXLPipeline(vae=None,unet=None,text_encoder=enc1,text_encoder_2=enc2,**parts)
            with torch.inference_mode():
                text=dict(zip(("prompt_embeds","negative_prompt_embeds","pooled_prompt_embeds","negative_pooled_prompt_embeds"),
                    encoder.encode_prompt(positive,negative_prompt=effective_negative,device=device)))
            del encoder,enc1,enc2;gc.collect()
            enc1=enc2=vae=None
        else:vae=AutoencoderKL.from_pretrained(path/"vae",**safe)
        unet=UNet2DConditionModel.from_pretrained(path/"unet",**safe)
        pipe=StableDiffusionXLPipeline(vae=vae,unet=unet,text_encoder=enc1,text_encoder_2=enc2,**parts).to(device)
        def update(pipeline,index,timestep,callback_kwargs):
            if cancelled():raise RuntimeError("Cancelled.")
            progress(.15+.75*(index+1)/steps,"Generating diffuse texture")
            return callback_kwargs
        with torch.inference_mode():
            # SDXL is trained near 1024 px; a native 512 render draws grid artifacts.
            result=pipe(**text,width=1024,height=1024,num_inference_steps=steps,generator=torch.Generator(device=device).manual_seed(seed),
                callback_on_step_end=update,output_type="latent" if cpu else "pil")
            if cpu:
                latents=result.images
                processor=pipe.image_processor
                del pipe,unet;gc.collect()
                vae=AutoencoderKL.from_pretrained(path/"vae",**safe)
                image=processor.postprocess(vae.decode(latents/vae.config.scaling_factor,return_dict=False)[0])[0]
            else:
                image=result.images[0]
                del pipe
        if cancelled():raise RuntimeError("Cancelled.")
        image.convert("RGB").resize((512,512),Image.LANCZOS).save(out/"basecolor.png")
        if not cpu:torch.cuda.empty_cache()
        return {"assets":[{"name":"basecolor.png","kind":"image","mime":"image/png"}],
            "metrics":{"width":512,"height":512},
            "warnings":["Neural diffuse texture candidate; not calibrated BRDF or measured roughness/normal. Editor can estimate other channels."],
            "settings":{"prompt":prompt,"negativePrompt":negative,"steps":steps,"seed":seed,"renderSize":1024,"device":device,"dtype":str(dtype).removeprefix("torch.")}}

PROVIDERS=[SDXLTextureProvider()]
