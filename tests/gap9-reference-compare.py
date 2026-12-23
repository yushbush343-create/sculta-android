"""Compare linear float RGBA arrays of matching CPU and Cycles fixtures; render inspection side-by-side."""
import sys,json
import numpy as np
from PIL import Image,ImageDraw
a,b,w,h,out=sys.argv[1:];w,h=int(w),int(h)
x=np.fromfile(a,'<f4').reshape(h,w,4)[...,:3];y=np.fromfile(b,'<f4').reshape(h,w,4)[...,:3]
report=dict(width=w,height=h,scultaMean=float(x.mean()),blenderMean=float(y.mean()),linearRMSE=float(np.sqrt(np.mean((x-y)**2))),linearMAE=float(np.abs(x-y).mean()),pixelCorrelation=float(np.corrcoef(x.flatten(),y.flatten())[0,1]))
print(json.dumps(report));open(out+'.json','w').write(json.dumps(report,indent=2))
def im(z):
    z=np.maximum(0,z);z=z/(1+z);z=np.where(z<=.0031308,12.92*z,1.055*z**(1/2.4)-.055)
    return Image.fromarray(np.uint8(np.clip(z*255+.5,0,255))).resize((w*5,h*5),Image.Resampling.NEAREST)
sheet=Image.new('RGB',(w*10,h*5+50),'#202630');sheet.paste(im(x),(0,0));sheet.paste(im(y),(w*5,0));d=ImageDraw.Draw(sheet);d.text((8,h*5+6),'Sculta CPU (128 spp)',fill='white');d.text((w*5+8,h*5+6),'Blender Cycles CPU (128 spp)',fill='white');d.text((8,h*5+25),f"Linear RMSE {report['linearRMSE']:.4f} / correlation {report['pixelCorrelation']:.4f} / mean {report['scultaMean']:.4f} vs {report['blenderMean']:.4f}",fill='white');sheet.save(out+'.png')
