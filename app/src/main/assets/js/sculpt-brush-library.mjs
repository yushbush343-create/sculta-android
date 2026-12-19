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
 ['chisel','Bevel chisel','chisel'],
 ['bulge','Radial bulge','radial'],
 ['dimple','Dimple and rim','dimple'],
 ['snake-hook','Snake hook','snake'],
 ['sharpen','Sharpen detail','neighbors',-1,undefined,{neighborCap:.2}],
 ['taper','Taper','taper'],
 ['plateau','Raised plateau','plateau'],
 ['rake','Rake grooves','rake'],
 ['curl','Lift and curl','curl'],
 ['polish','Feature polish','neighbors',1,undefined,{featureAware:true}],
];
export const SCULPT_BRUSH_LIBRARY=Object.freeze(entries.map(([id,label,kind,scale=1,side,extra])=>Object.freeze({
 id,label,kind,scale,side,needsNeighbors:kind==='neighbors',needsDrag:kind==='grab'||kind==='elastic'||kind==='nudge'||kind==='snake',...extra
})));
const catalog=new Map(SCULPT_BRUSH_LIBRARY.map(entry=>[entry.id,entry]));
export const sculptBrushDefinition=id=>catalog.get(id);
