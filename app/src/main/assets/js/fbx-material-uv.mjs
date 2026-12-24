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

/** FBX texture mapping uses the inverse transform of its placement. Three's UV
 * matrix is diag(repeat) * R(-angle) * uv + t, so encode FBX scale and the
 * placement translation that precedes inverse rotation/scale. Texture pivot
 * is absorbed in translation. Keep same wrap modes: Blender importer supports
 * repeat or clamp pair, not separate axes/mirrored or arbitrary UVSet routing. */
export function fbxTextureTransform(texture){
  if(texture.channel)throw Error('FBX textures require UV0. Use GLB for alternate UV maps.');
  if(texture.matrixAutoUpdate===false)throw Error('FBX custom UV matrices are unsupported. Use GLB.');
  const {offset,repeat,center,rotation}=texture;
  const vals=[offset.x,offset.y,repeat.x,repeat.y,center.x,center.y,rotation];
  if(!vals.every(Number.isFinite)||repeat.x<=0||repeat.y<=0||repeat.x>1e6||repeat.y>1e6||repeat.x<1e-6||repeat.y<1e-6)throw Error('FBX UV transform needs finite values and positive repeat between 1e-6 and 1e6.');
  if(texture.wrapS!==texture.wrapT||![1000,1001].includes(texture.wrapS))throw Error('FBX requires matching repeat or clamp wrap modes; mirrored/mixed wrap unsupported. Use GLB.');
  const c=Math.cos(rotation),s=Math.sin(rotation),tx=-repeat.x*(c*center.x+s*center.y)+center.x+offset.x,ty=-repeat.y*(-s*center.x+c*center.y)+center.y+offset.y;
  // Solve A * (uv-placement) = A * uv + t for placement.
  const x=-tx/repeat.x,y=-ty/repeat.y;
  return {translation:[c*x-s*y,s*x+c*y,0],rotation:[0,0,-rotation],scale:[repeat.x,repeat.y,1],wrap:texture.wrapS===1001?1:0};
}

/** Only linear UV0, RGBA8 decoded scalar source is baked. */
export function validateFbxScalarTexture(texture){
  if(texture.colorSpace!==''&&texture.colorSpace!=='srgb-linear')throw Error('FBX packed maps require a linear or unassigned color space.');
  const {image}=texture;
  if(!Number.isInteger(image?.width)||!Number.isInteger(image?.height)||image.width<=0||image.height<=0||image.width*image.height>4194304)
    throw Error('FBX packed maps require decoded images up to 4 megapixels.');
  if(image.data&&(!(image.data instanceof Uint8Array||image.data instanceof Uint8ClampedArray)||image.data.length!==image.width*image.height*4))throw Error('FBX packed maps require RGBA8 textures.');
  fbxTextureTransform(texture);
}

/** Three and glTF use G=roughness and B=metalness. FBX's scalar texture
 *  sockets accept grayscale; bake the material scalar into the source value.
 *  The alpha channel is unrelated and must not attenuate the result. */
export function bakeFbxScalarPixels(rgba,channel,factor){
  if(channel!==1&&channel!==2)throw Error('Invalid FBX scalar channel.');
  if(!Number.isFinite(factor)||factor<0||factor>1)throw Error('Invalid FBX scalar factor.');
  if(!(rgba instanceof Uint8Array||rgba instanceof Uint8ClampedArray)||!rgba.length||rgba.length%4||rgba.length>4194304*4)throw Error('Invalid FBX RGBA8 texture data.');
  const pixels=new Uint8ClampedArray(rgba.length);
  for(let i=0;i<rgba.length;i+=4){const v=Math.round(rgba[i+channel]*factor);pixels[i]=pixels[i+1]=pixels[i+2]=v;pixels[i+3]=255;}
  return pixels;
}
