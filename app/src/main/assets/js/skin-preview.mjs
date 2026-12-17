// Wrap only the skin's direct diffuse response. Red spreads farther near the
// terminator, while the normal material still owns specular, opacity and export.
const lambert = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
const response = `vec3 scultaWrap = vec3( 0.50, 0.22, 0.11 );
  vec3 scultaSpread = clamp( ( dot( geometryNormal, directLight.direction ) + scultaWrap )
    / ( ( 1.0 + scultaWrap ) * ( 1.0 + scultaWrap ) ), 0.0, 1.0 );
  vec3 scultaIrradiance = mix( irradiance, scultaSpread * directLight.color, scultaSkinDiffusion );
  reflectedLight.directDiffuse += scultaIrradiance * BRDF_Lambert( material.diffuseColor );`;

export function skinDiffuseShader(chunk) {
  if (!chunk.includes(lambert)) return chunk;
  return 'uniform float scultaSkinDiffusion;\n' + chunk.replace(lambert, response);
}

export class SkinPreview {
  constructor(chunk) {
    this.chunk = skinDiffuseShader(chunk);
    this.strength = { value: 0 };
    this.bound = new WeakSet();
  }

  sync(root, strength) {
    this.strength.value = strength;
    if (root !== this.root) {
      this.root = root;
      this.bodies = [];
      root?.traverse(body => {
        if (body.isSkinnedMesh && body.userData.scultaAnimationId === 'original-character-body') this.bodies.push(body);
      });
    }
    for (const body of this.bodies ?? []) {
      const material = body.material;
      if (!material?.isMeshStandardMaterial || this.bound.has(material)) continue;
      let shared = false;
      root.traverse(mesh => {
        if (mesh !== body && (mesh.material === material || mesh.material?.includes?.(material))) shared = true;
      });
      const skin = shared ? material.clone() : material;
      if (shared) body.material = skin;
      const beforeCompile = skin.onBeforeCompile;
      const cache = skin.customProgramCacheKey();
      skin.onBeforeCompile = (shader, renderer) => {
        beforeCompile.call(skin, shader, renderer);
        shader.uniforms.scultaSkinDiffusion = this.strength;
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', this.chunk);
      };
      skin.customProgramCacheKey = () => cache + ':skin-preview-v1';
      skin.needsUpdate = true;
      this.bound.add(skin);
    }
  }
}
