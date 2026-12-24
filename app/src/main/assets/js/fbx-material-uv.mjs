/** Bounded validation shared by native FBX preflight and actual exporter. */
export function fbxUvSets(geometry,hasPrimaryCorners=false){
  const count=geometry.attributes.position.count,result=[];
  let gap=false;
  for(let i=0;i<4;i++){
    const name=i?'uv'+i:'uv',attribute=geometry.getAttribute(name);
    if(!attribute){if(i||!hasPrimaryCorners)gap=true;continue;}
    const label='UV'+i;
    if(gap)throw Error(`Missing FBX ${'UV'+(i-1)} before ${label}.`);
    if(attribute.itemSize!==2||attribute.count!==count)throw Error(`Invalid FBX ${label} dimensions.`);
    for(let j=0;j<count;j++)if(!Number.isFinite(attribute.getX(j))||!Number.isFinite(attribute.getY(j)))throw Error(`Invalid FBX ${label} coordinates.`);
    result.push({attribute,index:i,name:i?label:'UV'});
  }
  return result;
}

export function fbxMaterialWarnings(mat){
  const warnings=[];
  if(mat.alphaTest>0)warnings.push('FBX alpha cutoff is not encoded; use GLB for alpha masks.');
  if(mat.side===2)warnings.push('FBX double-sided shading is not encoded; use GLB.');
  if(mat.normalScale&&(mat.normalScale.x!==mat.normalScale.y||mat.normalScale.x<0||mat.normalScale.y<0))warnings.push('FBX has one normal strength; signed or independent X/Y strengths are not preserved.');
  if((mat.transmission??0)>0||(mat.thickness??0)>0||(mat.clearcoat??0)>0||(mat.sheen??0)>0||(mat.iridescence??0)>0||(mat.anisotropy??0)>0)warnings.push('FBX advanced physical material lobes are not preserved; use GLB or source.');
  return warnings;
}

/** FBX Phong scalar approximations, not an exact PBR shader. */
export function fbxMaterialScalars(mat){
  const {opacity=1,roughness=.5,metalness=0,normalScale}=mat;
  if(![opacity,roughness,metalness,normalScale?.x??1,normalScale?.y??1].every(Number.isFinite)||[opacity,roughness,metalness].some(x=>x<0||x>1))throw Error('Invalid FBX material scalar properties.');
  return {
    Opacity:opacity,
    TransparencyFactor:1-opacity,
    Shininess:100*(1-roughness)**2,
    ReflectionFactor:metalness,
    BumpFactor:normalScale?Math.max(0,(normalScale.x+normalScale.y)/2):1
  };
}
