import { Box3, DataTexture, Ray, RedFormat, UnsignedByteType, Vector3 } from '../vendor/three/build/three.module.js';

// Approximate the rest-shape thickness at each vertex with an inward normal
// ray. The byte texture is preview-only: no change to model UVs or materials.
const width = 64;
function triangleTree(triangles, points) {
  const box = new Box3();
  for (const triangle of triangles) for (const i of triangle) box.expandByPoint(points[i]);
  if (triangles.length <= 12) return {box,triangles};
  const span = box.getSize(new Vector3());
  const axis = span.x >= span.y && span.x >= span.z ? 'x' : span.y >= span.z ? 'y' : 'z';
  const center = ([a,b,c])=>points[a][axis]+points[b][axis]+points[c][axis];
  triangles.sort((a,b)=>center(a)-center(b));
  const middle = triangles.length >> 1;
  return {box,left:triangleTree(triangles.slice(0,middle),points),
    right:triangleTree(triangles.slice(middle),points)};
}
export function skinScatteringDepth(geometry) {
  const position = geometry?.getAttribute('position'), normal = geometry?.getAttribute('normal');
  const index = geometry?.index;
  const corners = index?.count ?? position?.count ?? 0;
  if (!position || !normal || normal.count !== position.count ||
      !corners || corners % 3 || position.count > 10000 || corners > 60000) return new Uint8Array(0);

  const box = new Box3().setFromBufferAttribute(position);
  const height = box.max.y - box.min.y;
  const depth = new Uint8Array(Math.ceil(position.count/width)*width);
  if (!Number.isFinite(height) || height <= 0) return depth;

  const points = Array.from({length:position.count},(_,i)=>new Vector3().fromBufferAttribute(position,i));
  const triangles = Array.from({length:corners/3},(_,i)=>{
    const at = i*3;
    return index ? [index.getX(at),index.getX(at+1),index.getX(at+2)] : [at,at+1,at+2];
  });
  if (triangles.some(triangle=>triangle.some(i=>!points[i]))) return depth;
  const tree = triangleTree(triangles,points);
  const ray = new Ray(), hit = new Vector3();
  const epsilon = height*1e-5, range = height*.085;
  const nearestHit = (node,i,best)=>{
    if (!ray.intersectsBox(node.box) || node.box.distanceToPoint(ray.origin) >= best) return best;
    if (!node.triangles) return nearestHit(node.right,i,nearestHit(node.left,i,best));
    for (const [a,b,c] of node.triangles) {
      if (a===i || b===i || c===i) continue;
      if (ray.intersectTriangle(points[a],points[b],points[c],false,hit)) {
        const distance = hit.distanceTo(ray.origin);
        if (distance > epsilon) best = Math.min(best,distance);
      }
    }
    return best;
  };
  for (let i = 0; i < position.count; i++) {
    ray.direction.fromBufferAttribute(normal,i).normalize().negate();
    if (!Number.isFinite(ray.direction.lengthSq()) || !ray.direction.lengthSq()) continue;
    ray.origin.copy(points[i]).addScaledVector(ray.direction,epsilon);
    const nearest = nearestHit(tree,i,Infinity);
    depth[i] = Math.round(255*Math.exp(-nearest/range));
  }
  return depth;
}

const lambert = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
const response = `vec3 scultaWrap = vec3( 0.50, 0.22, 0.11 );
  vec3 scultaSpread = clamp( ( dot( geometryNormal, directLight.direction ) + scultaWrap )
    / ( ( 1.0 + scultaWrap ) * ( 1.0 + scultaWrap ) ), 0.0, 1.0 );
  vec3 scultaIrradiance = mix( irradiance, scultaSpread * directLight.color,
    scultaSkinDiffusion * clamp( scultaSkinDepth, 0.0, 1.0 ) );
  reflectedLight.directDiffuse += scultaIrradiance * BRDF_Lambert( material.diffuseColor );`;

export function skinDiffuseShader(chunk) {
  if (!chunk.includes(lambert)) return chunk;
  return 'uniform float scultaSkinDiffusion;\nvarying float scultaSkinDepth;\n' + chunk.replace(lambert, response);
}

export class SkinPreview {
  constructor(chunk) {
    this.chunk = skinDiffuseShader(chunk);
    this.strength = { value: 0 };
    this.bound = new WeakMap();
    this.active = null;
  }

  sync(root, strength) {
    this.strength.value = strength;
    let body;
    root?.traverse(mesh => {
      if (!body && mesh.isSkinnedMesh && mesh.userData.scultaAnimationId === 'original-character-body') body = mesh;
    });
    if (this.active && this.active.body !== body) {
      this.active.uniform.value?.dispose();
      this.active.uniform.value = null;
      this.active = null;
    }
    if (!body || !strength) return;
    const material = body.material;
    if (!material?.isMeshStandardMaterial) return;

    let entry = this.bound.get(material);
    if (!entry) {
      let shared = false;
      root.traverse(mesh => {
        if (mesh !== body && (mesh.material === material || mesh.material?.includes?.(material))) shared = true;
      });
      const skin = shared ? material.clone() : material;
      if (shared) body.material = skin;
      entry = { body, uniform: {value:null} };
      const beforeCompile = skin.onBeforeCompile;
      const cache = skin.customProgramCacheKey();
      skin.onBeforeCompile = (shader, renderer) => {
        beforeCompile.call(skin, shader, renderer);
        shader.uniforms.scultaSkinDiffusion = this.strength;
        shader.uniforms.scultaSkinThickness = entry.uniform;
        shader.vertexShader = `uniform sampler2D scultaSkinThickness;\nvarying float scultaSkinDepth;\n` +
          shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
            ivec2 scultaSize = textureSize(scultaSkinThickness, 0);
            int scultaId = gl_VertexID;
            scultaSkinDepth = scultaId < scultaSize.x * scultaSize.y
              ? texelFetch(scultaSkinThickness, ivec2(scultaId % scultaSize.x, scultaId / scultaSize.x), 0).r : 0.0;`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', this.chunk);
      };
      skin.customProgramCacheKey = () => cache + ':skin-preview-v2';
      skin.needsUpdate = true;
      this.bound.set(skin,entry);
    }
    if (this.active && this.active !== entry) {
      this.active.uniform.value?.dispose();
      this.active.uniform.value = null;
    }
    this.active = entry;
    entry.body = body;
    const geometry = body.geometry;
    const attrs = [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.index];
    const versions = attrs.map(a=>a?.data?.version ?? a?.version);
    if (entry.uniform.value && attrs.every((a,i)=>a===entry.attrs[i] && versions[i]===entry.versions[i])) return;
    const data = skinScatteringDepth(geometry);
    entry.uniform.value?.dispose();
    const texture = new DataTexture(data.length ? data : new Uint8Array(width),width,Math.max(1,data.length/width),RedFormat,UnsignedByteType);
    texture.needsUpdate = true;
    Object.assign(entry,{attrs,versions});
    entry.uniform.value = texture;
  }
}
