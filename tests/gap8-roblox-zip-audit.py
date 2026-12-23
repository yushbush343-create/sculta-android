"""Offline verification of browser-exported Roblox packages.
Usage: python tests/gap8-roblox-zip-audit.py --compiler /path/to/luau-compile ZIP_DIRECTORY [ZIP_DIRECTORY ...]
Requires Pillow and official Luau compiler. Does not execute scripts or contact Roblox.
"""
from argparse import ArgumentParser
from collections import Counter
from io import BytesIO
import json
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile

from PIL import Image

parser = ArgumentParser(description=__doc__)
parser.add_argument('--compiler', required=True)
parser.add_argument('folders', nargs='+', type=Path)
args = parser.parse_args()
files = sorted({p for folder in args.folders for p in folder.glob('*.zip')})
if not files:
    parser.error('No ZIP packages were found.')
dimensions = Counter()
images = 0
with tempfile.TemporaryDirectory() as tmp:
    script = Path(tmp) / 'Effect.luau'
    for package in files:
        with ZipFile(package) as z:
            names = z.namelist()
            assert z.testzip() is None, package
            assert len(set(names)) == len(names), package
            assert {'Effect.txt', 'Effect.json', 'Report.json', 'README.txt'} <= set(names), package
            effect = json.loads(z.read('Effect.json'))
            report = json.loads(z.read('Report.json'))
            assert effect['format'] == 'sculta-vfx', package
            assert report['studioChecked'] is False, package
            assert all(report['counts'][k] == sum(x['level'] == k for x in report['losses']) for k in report['counts']), package
            script.write_bytes(z.read('Effect.txt'))
            subprocess.run([args.compiler, '--null', str(script)], check=True, capture_output=True)
            for name in names:
                if name.endswith('.png'):
                    with Image.open(BytesIO(z.read(name))) as image:
                        image.load()
                        assert image.mode == 'RGBA' and image.width == image.height and image.width <= 1024, (package, name)
                        assert image.getchannel('A').getextrema()[1] > 0, (package, name)
                        dimensions[image.size] += 1
                        images += 1
        print('OK', package)
print(f'Passed {len(files)} packages; {images} PNG images; dimensions {dict(dimensions)}. Studio runtime was not tested.')
