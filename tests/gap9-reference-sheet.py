"""Turn actual output images and measured linear EXR/Sculta buffers into QA contact sheet."""
from pathlib import Path
import json, sys
from PIL import Image,ImageDraw,ImageFont
import numpy as np
out=Path(sys.argv[1]);metrics=json.loads((out/'metrics.json').read_text())['fixtures']
canvas=Image.new('RGB',(990,875),'#171e27');d=ImageDraw.Draw(canvas);font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',14);title=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',23)
d.text((20,15),'SCULTA  /  CPU PATH TRACE REFERENCE FIXTURES',font=title,fill='#e8f0fa')
d.text((20,47),'Actual original geometry · high-spp seed reference · not physical Android or final production quality',font=font,fill='#a5bbd0')
for i,m in enumerate(metrics):
    x=20+i%3*325;y=78+i//3*247
    im=Image.open(out/(m['id']+'-reference.png')).convert('RGB').resize((305,207),Image.Resampling.NEAREST)
    canvas.paste(im,(x,y));d.text((x,y+210),m['id'].replace('-',' ').upper()+f"   {m['referenceSpp']} spp",font=font,fill='#cde2f4')
    d.text((x,y+228),f"{m['triangles']:,} tris · {m['milliseconds']/1000:.2f}s ({m['spp']} spp)",font=font,fill='#91a6b9')
d.text((20,835),'SSS: local color approximation. Smoke explosion, time-dependent motion blur and VFX animation not yet verified.',font=font,fill='#f0bf9e')
canvas.save(out/'contact-sheet.png')
