import * as T from '../vendor/three/build/three.module.js';
import {node as n,int} from './fbx-wire.mjs';

const field=(key,...values)=>n(key,values);
const number=(key,value)=>field('P',key,'Number','','A',value);
const enumeration=(key,value)=>field('P',key,'enum','','',int(value));
const boolean=(key,value)=>field('P',key,'bool','','',int(value?1:0));
const degrees=T.MathUtils.radToDeg;
const inches=mm=>mm/25.4;
const finite=(...values)=>values.every(Number.isFinite);
const cameraBasis=()=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.PI/2);
const lightBasis=()=>new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),Math.PI/2);

/** Describe the subset of FBX 7.4 camera/light attributes supported by this writer.
 *  NodeAttribute optical/lighting parameters follow FBX conventions rather than
 *  the renderer-specific Three.js object state. Light intensity numeric values
 *  are mapped to an FBX percent; that is not photometric equivalence.
 */
export function fbxSceneAttribute(obj,scale=1){
  const warnings=[];
  const descriptor=(kind,properties,rotation)=>({kind,rotation,warnings,fields:[
    field('TypeFlags',kind),field('GeometryVersion',int(124)),n('Properties70',[],properties)
  ]});
  if(obj.isPerspectiveCamera||obj.isOrthographicCamera){
    const perspective=obj.isPerspectiveCamera;
    if(!finite(obj.near,obj.far,obj.zoom)||obj.zoom<=0||obj.near<0||obj.far<=obj.near||perspective&&obj.near===0)
      throw Error('Invalid FBX camera projection (near, far or zoom).');
    const base=[enumeration('CameraProjectionType',perspective?0:1),
      number('NearPlane',obj.near*scale),number('FarPlane',obj.far*scale)];
    if(perspective){
      if(!finite(obj.fov,obj.aspect,obj.filmGauge,obj.filmOffset)||obj.fov<=0||obj.fov>=180||obj.aspect<=0||obj.filmGauge<=0)
        throw Error('Invalid FBX camera projection (field of view, aspect or sensor).');
      const width=obj.getFilmWidth(),height=obj.getFilmHeight(),focal=obj.getFocalLength()*obj.zoom;
      base.push(number('FilmWidth',inches(width)),number('FilmHeight',inches(height)),
        number('FocalLength',focal),number('FilmOffsetX',inches(obj.filmOffset)),
        number('FilmAspectRatio',obj.aspect),enumeration('ApertureMode',3),
        enumeration('GateFit',2),enumeration('AspectRatioMode',1),number('AspectWidth',obj.aspect),number('AspectHeight',1),
        number('FieldOfView',degrees(2*Math.atan(width/(2*focal)))),number('FieldOfViewX',degrees(2*Math.atan(width/(2*focal)))),number('FieldOfViewY',obj.getEffectiveFOV()));
    }else{
      const {left,right,top,bottom}=obj;
      if(!finite(left,right,top,bottom)||right<=left||top<=bottom)throw Error('Invalid FBX camera projection (orthographic bounds).');
      const width=(right-left)/obj.zoom,height=(top-bottom)/obj.zoom;
      base.push(number('OrthoZoom',Math.max(width,height)*scale),number('FilmWidth',inches(36)),number('FilmHeight',inches(36*height/width)),
        number('FilmAspectRatio',width/height),enumeration('AspectRatioMode',1),number('AspectWidth',width/height),number('AspectHeight',1));
      if(left+right!==0||top+bottom!==0)warnings.push('Off-center orthographic bounds are not exported; retain GLB or source.');
    }
    if(obj.view?.enabled)warnings.push('Camera view offsets/crop are not exported; retain source.');
    return descriptor('Camera',base,cameraBasis());
  }
  if(obj.isPointLight||obj.isDirectionalLight||obj.isSpotLight){
    if(!finite(obj.intensity,...obj.color.toArray())||obj.intensity<0||obj.color.toArray().some(channel=>channel<0||channel>1))
      throw Error('Invalid FBX light intensity or color.');
    const type=obj.isPointLight?0:obj.isDirectionalLight?1:2;
    const base=[enumeration('LightType',type),field('P','Color','Color','','A',...obj.color.toArray()),
      number('Intensity',obj.intensity*100),boolean('CastLight',true),boolean('CastShadow',obj.castShadow),
      boolean('CastShadows',obj.castShadow),enumeration('DecayType',type===1?0:2)];
    if(type===2){
      if(!finite(obj.angle,obj.penumbra)||obj.angle<=0||obj.angle>Math.PI/2||obj.penumbra<0||obj.penumbra>1)
        throw Error('Invalid FBX light cone.');
      base.push(number('OuterAngle',degrees(2*obj.angle)),number('InnerAngle',degrees(2*obj.angle*(1-obj.penumbra))));
    }
    let rotation=lightBasis();
    if(type!==0){
      // A GLTF-loaded spotlight faces local -Z, whereas Three.js lights can
      // point at an independent target. Freeze the actual local direction
      // from the source pose; never mutate the light or its children.
      const target=obj.target?.getWorldPosition(new T.Vector3());
      if(!target||!finite(...target.toArray()))throw Error('Invalid FBX light target.');
      obj.worldToLocal(target);
      if(target.lengthSq()<1e-16)throw Error('Invalid FBX light target (same position as light).');
      const direction=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,-1),target.normalize());
      rotation=direction.multiply(rotation);
      if(obj.target.parent!==obj)warnings.push('Independent light target is baked at export pose; animated aim constraints are not exported.');
    }
    if(type!==1&&(obj.distance!==0||obj.decay!==2))warnings.push('Light range or custom decay is not exported; retain GLB or source.');
    warnings.push('FBX intensity uses numeric percent mapping; renderer-specific light units and shadow settings may differ.');
    return descriptor('Light',base,rotation);
  }
  return null;
}
