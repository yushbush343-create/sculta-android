import {graph,node} from './surface-graph.mjs';
import {SurfaceRenderer} from './surface-renderer.mjs';

// Keep the paint source independent of the generator. A cached 256² mask
// costs at most 256 KiB per active generator, even on a 1024² paint layer.
function generated(l,surface){
  const {generator,scale,seed,cutoff}=l.style;
  const stamp=[generator,scale,seed,cutoff].join('/');
  if(l.generated?.stamp===stamp)return l.generated.canvas;
  const params={scale};
  if(generator==='noise'||generator==='cells')params.seed=seed;
  const g=graph([node(generator,'field',0,0,params),
    node('mask','threshold',0,0,{center:cutoff/100,width:.25},{a:'field'}),
    node('surface','out',0,0,{}, {roughnessMap:'threshold'})]);
  const renderer=new SurfaceRenderer();
  try{
    const data=renderer.tile(g,'roughnessMap',256,0,0,256,256);
    for(let i=0;i<data.length;i+=4){data[i+3]=data[i];data[i]=data[i+1]=data[i+2]=255;}
    const ctx=surface(256);
    ctx.putImageData(new ImageData(data,256),0,0);
    l.generated={stamp,canvas:ctx.canvas};
    return ctx.canvas;
  }finally{renderer.dispose();}
}

export function compositor(surface){
  let scratch,group,mask;
  function prepare(ctx,size){
    ctx??=surface(size);
    ctx.globalCompositeOperation='source-over';
    ctx.globalAlpha=1;
    ctx.filter='none';
    ctx.clearRect(0,0,size,size);
    return ctx;
  }
  function layerCanvas(l,size){
    const s=l.style;
    const masked=l.mask||s.generator!=='none';
    if(!masked&&s.brightness===100&&s.contrast===100&&s.saturation===100)return l.ctx.canvas;
    scratch=prepare(scratch,size);
    scratch.filter='brightness('+s.brightness+'%) contrast('+s.contrast+'%) saturate('+s.saturation+'%)';
    scratch.drawImage(l.ctx.canvas,0,0);
    scratch.filter='none';
    if(masked){
      mask=prepare(mask,size);
      if(l.mask)mask.drawImage(l.mask.canvas,0,0);
      if(s.generator!=='none'){
        if(l.mask)mask.globalCompositeOperation='destination-in';
        mask.drawImage(generated(l,surface),0,0,size,size);
      }
      scratch.globalCompositeOperation=s.invert?'destination-out':'destination-in';
      scratch.drawImage(mask.canvas,0,0);
    }
    return scratch.canvas;
  }
  function draw(l,dest,size){
    if(!l.visible)return;
    dest.globalAlpha=l.opacity;
    dest.globalCompositeOperation=l.blend??'source-over';
    dest.drawImage(layerCanvas(l,size),0,0);
  }
  return function composite(dest,layers,size){
    dest.save();
    try{
      for(let i=0;i<layers.length;){
        const s=layers[i].style;
        if(!s.group){draw(layers[i++],dest,size);continue;}
        group=prepare(group,size);
        while(layers[i]?.style.group===s.group)draw(layers[i++],group,size);
        if(s.groupVisible){
          dest.globalCompositeOperation='source-over';
          dest.globalAlpha=s.groupOpacity;
          dest.drawImage(group.canvas,0,0);
        }
      }
    }finally{dest.restore();}
  };
}
