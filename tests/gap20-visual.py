"""Compare the pinned SwiftShader fixture. Frames come from Sculta's review cameras."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from PIL import Image, ImageChops

folder = Path(sys.argv[1])
assets = Path(__file__).resolve().parents[1]/'app/src/main/assets'
# The review module defines the nine view directions, orbital path, orthographic
# framing (1.15 times the bounding radius) and sRGB render target settings.
for filename, sha in {
    'js/ai-inspect.mjs':'4389b092a7ef9aa42bc1e3289ca59549ee29b2eff5aeeb7b96cf92d23c514c6f',
    'vendor/three/build/three.module.js':'c8211c69345d2e9949dc7a8ac969380497aa0600a5a8ac6a459c8cd02dd9cb8a'
}.items():
    assert hashlib.sha256((assets/filename).read_bytes()).hexdigest()==sha,filename

refs = json.loads(Path(__file__).with_name('gap20-reference.json').read_text())
for key, reference in refs.items():
    record = json.loads((folder/f'{key}.json').read_text())
    record.pop('heap', None)
    for field, suffix in [('still','review'),('orbit','orbit')]:
        record[field]=hashlib.sha256((folder/f'{key}-{suffix}.png').read_bytes()).hexdigest()
    for field, value in reference.items():
        assert record[field]==value,(key,field,record[field],value)

def frames(stage, suffix):
    with Image.open(folder/f'{stage}-{suffix}.png') as img:
        for i in range(img.n_frames):
            img.seek(i)
            yield img.convert('RGB')

results={}
for kind, n in [('review',1),('orbit',8)]:
    left,right=(list(frames(k,kind)) for k in ('before','after'))
    assert len(left)==len(right)==n
    changed=[sum(any(rgb) for rgb in zip(*[iter(ImageChops.difference(a,b).tobytes())]*3)) for a,b in zip(left,right)]
    assert sum(changed)>0
    results[kind]=changed
    if kind=='orbit':
        for rate in (8,2):
            out=folder/f'fit-{rate}fps.mp4'
            # Preserve every rendered frame and show the same angles side by side.
            subprocess.run(['ffmpeg','-loglevel','error','-y','-i',str(folder/'before-orbit.png'),
                '-i',str(folder/'after-orbit.png'),'-filter_complex',f'hstack,setpts=N/({rate}*TB)',
                '-r',str(rate),'-frames:v','8','-pix_fmt','yuv420p',str(out)],check=True)
            info=subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=nb_frames,duration',
                '-of','json',str(out)])
            stream=json.loads(info)['streams'][0]
            assert int(stream['nb_frames'])==8 and float(stream['duration'])==8/rate,stream
print('Changed pixels per frame',results)
(folder/'visual.json').write_text(json.dumps(results,indent=2))
