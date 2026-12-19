// One catalog drives the editor choices and the shared stroke evaluator.
const entries=[
 ['draw','Draw','height'],
 ['clay','Clay','height',.65],
 ['smooth','Smooth','neighbors'],
 ['inflate','Inflate','normal'],
 ['grab','Grab','grab'],
 ['flatten','Flatten','plane'],
 ['crease','Crease','height',-1],
 ['pinch','Pinch','tangent'],
 ['scrape','Scrape','plane',1,'above'],
 ['rotate','Rotate','rotate'],
 ['elastic','Elastic drag','elastic'],
 ['fill','Fill dents','plane',1,'below'],
 ['deflate','Deflate','normal',-1],
 ['spread','Spread','tangent',-1],
 ['draw-sharp','Draw sharp','height',1,undefined,{weightPower:3}],
 ['clay-strip','Clay strip','height',.8,undefined,{footprint:'strip'}],
 ['nudge','Tangent nudge','nudge'],
 ['relax','Tangent relax','neighbors',1,undefined,{tangential:true}],
 ['layer','Height layer','layer'],
 ['fold','Fold','fold'],
];
export const SCULPT_BRUSH_LIBRARY=Object.freeze(entries.map(([id,label,kind,scale=1,side,extra])=>Object.freeze({
 id,label,kind,scale,side,needsNeighbors:kind==='neighbors',needsDrag:kind==='grab'||kind==='elastic'||kind==='nudge',...extra
})));
const catalog=new Map(SCULPT_BRUSH_LIBRARY.map(entry=>[entry.id,entry]));
export const sculptBrushDefinition=id=>catalog.get(id);
