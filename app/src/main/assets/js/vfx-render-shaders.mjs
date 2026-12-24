// Gap 8 renderer shaders for THREE.ShaderMaterial. Defines: BILLBOARD | MESH | STRIP, BLEND 0 alpha / 1 additive / 2 premultiplied, LIT,
// MATERIAL (the fragment then needs vec4 vfxMaterial(vec2 uv, float age01, float rand) in front of it).
export const VERTEX = /* glsl */`
uniform float uStretch;
uniform float uPixel;
varying vec2 vUv;
varying vec4 vColor;
varying vec2 vLife;
varying float vDistance;
varying vec3 vN;
#ifdef GPU_STATE
attribute vec4 gPosAge;
attribute vec4 gVelLife;
attribute vec4 gPrevSize;
attribute float gRotation;
attribute float gAlpha;
uniform vec4 gTint;
uniform vec4 gSizeCurve[16];
uniform vec4 gAlphaCurve[16];
uniform vec4 gColorCurve[16];
uniform ivec3 gCounts;
vec3 curveValue(vec4 points[16], int count, float age) {
  for(int i=1; i<16; i++) {
    if(i>=count) break;
    if(age<=points[i].x) return mix(points[i-1].yzw,points[i].yzw,clamp((age-points[i-1].x)/(points[i].x-points[i-1].x),0.,1.));
  }
  return points[count-1].yzw;
}
#else
attribute vec4 iColor;
attribute vec2 iLife;
#ifndef STRIP
attribute vec4 iPosSize;
attribute vec4 iVelRot;
#endif
#endif
void main() {
  vUv = uv;
#ifdef GPU_STATE
  float age = clamp(gPosAge.w/max(gVelLife.w,.00001),0.,1.);
  float particleSize = gPrevSize.w*curveValue(gSizeCurve,gCounts.x,age).x;
  vColor = vec4(gTint.rgb,gAlpha)*vec4(curveValue(gColorCurve,gCounts.z,age),curveValue(gAlphaCurve,gCounts.y,age).x);
  vLife = vec2(age,0.);
  if(gVelLife.w<=0.||particleSize<=0.||vColor.a<=0.) {
    gl_Position=vec4(2.,2.,2.,1.);vN=vec3(0.);vDistance=0.;return;
  }
  vec4 iPosSize=vec4(gPosAge.xyz,particleSize);
  vec4 iVelRot=vec4(gVelLife.xyz,gRotation);
#else
  vColor = iColor;
  vLife = iLife;
#endif
#ifdef STRIP
  vec4 p = viewMatrix * vec4(position, 1.0);
  vN = vec3(0.0, 0.0, 1.0);
#else
  float size = iPosSize.w, angle = iVelRot.w;
  #ifdef BILLBOARD
  vec4 p = viewMatrix * vec4(iPosSize.xyz, 1.0);
  // Specks below two pixels would flicker between pixel centres: keep them that big and dim them instead.
  float least = uPixel * (projectionMatrix[3][3] == 1.0 ? 1.0 : -p.z);
  float tail = size * uStretch;
  if (size < least) { vColor.a *= size / least; size = least; }
  vec2 up = vec2(-sin(angle), cos(angle));
  float along = size;
  if (uStretch > 0.0) {
    vec2 v = (viewMatrix * vec4(iVelRot.xyz, 0.0)).xy;
    float speed = length(v);
    if (speed > 1e-4) { up = v / speed; along += tail * speed; }
  }
  vec2 right = vec2(up.y, -up.x);
  p.xy += right * position.x * size + up * position.y * along;
  vN = vec3(2.0 * (right * position.x + up * position.y), 0.0);
  #else
  // A steady tumble axis per particle.
  vec3 axis = normalize(fract(sin(iLife.y * vec3(12.9898, 78.233, 37.719) + 1.0) * vec3(437.585, 375.853, 591.173)) - 0.4999);
  float c = cos(angle), s = sin(angle);
  vec3 q = position * c + cross(axis, position) * s + axis * dot(axis, position) * (1.0 - c);
  vec3 n = normal * c + cross(axis, normal) * s + axis * dot(axis, normal) * (1.0 - c);
  vec4 p = viewMatrix * vec4(iPosSize.xyz + q * size, 1.0);
  vN = (viewMatrix * vec4(n, 0.0)).xyz;
  #endif
#endif
  vDistance = -p.z;
  gl_Position = projectionMatrix * p;
}`;

export const FRAGMENT = /* glsl */`
uniform highp sampler2D uDepth;
#ifdef VFX_SCREEN_DISTORTION
uniform highp sampler2D uSceneColor;
#endif
uniform vec2 uResolution;
uniform vec2 uNearFar;
uniform bool uOrtho;
uniform float uSoft;
uniform float uEmissive;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform vec3 uAmbient;
varying vec2 vUv;
varying vec4 vColor;
varying vec2 vLife;
varying float vDistance;
varying vec3 vN;
void main() {
#ifdef MATERIAL
  // The source texture may be premultiplied; nonlinear output transfer must
  // operate on straight light, not on the alpha-scaled colour.
  vec4 tex = vfxMaterial(vUv, vLife.x, vLife.y);
  #if BLEND == 2
  tex.rgb /= max(tex.a, 1e-4);
  #endif
#else
  // No material: a soft dot, a soft-edged strip or a plain mesh.
  vec4 tex = vec4(1.0);
  #ifdef BILLBOARD
  tex.a = 1.0 - smoothstep(0.0, 1.0, length(vUv * 2.0 - 1.0));
  #elif defined(STRIP)
  tex.a = 1.0 - smoothstep(0.0, 1.0, abs(vUv.y * 2.0 - 1.0));
  #endif
#endif
  float fade = vColor.a;
  if (uSoft > 0.0) {
    float z = texture2D(uDepth, gl_FragCoord.xy / uResolution).x, n = uNearFar.x, f = uNearFar.y;
    float scene = uOrtho ? n + z * (f - n) : n * f / (f * (1.0 - z) + n * z); // not f - z * (f - n): that cancels to centimetres at near .001, far 10000
    fade *= clamp((scene - vDistance) / uSoft, 0.0, 1.0);
  }
  if (fade * tex.a < 0.003) discard;
#ifdef VFX_SCREEN_DISTORTION
  if (uSceneColorEnabled) {
    // Bounded 10% shift across the full view, not in the sprite texture.
    // The sprite alpha and all lifetime/dissolve curves mask the refraction.
    vec2 screenUv = gl_FragCoord.xy / uResolution;
    vec2 shift = vfxBend(vUv, vLife.x, vLife.y) * .2;
    gl_FragColor = vec4(texture2D(uSceneColor, clamp(screenUv + shift, vec2(0.), vec2(1.))).rgb, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float opacity = tex.a * fade;
    gl_FragColor = vec4(gl_FragColor.rgb * opacity, opacity);
    return;
  }
#endif
  vec3 light = vec3(1.0);
#ifdef LIT
  #ifdef BILLBOARD
  vec3 normalV = vec3(vN.xy, sqrt(max(0.0, 1.0 - dot(vN.xy, vN.xy))));
  #else
  vec3 normalV = vN;
  #endif
  #ifdef MESH
  if (!gl_FrontFacing) normalV = -normalV;
  #endif
  float wrap = dot(normalize(normalV), (viewMatrix * vec4(uLightDir, 0.0)).xyz) * 0.5 + 0.5;
  light = uAmbient + uLightColor * wrap * wrap;
#endif
  gl_FragColor = vec4(tex.rgb * vColor.rgb * (light + uEmissive * .15), 1.0); // full strength washed every hot colour out to white
#if BLEND == 1
  // Light fades before the tone curve; fading its output turns a hot colour, already white there, into grey.
  gl_FragColor.rgb *= tex.a * fade;
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // All three modes share one blend state: src * 1 + dst * (1 - src.a).
#if BLEND == 1
  gl_FragColor.a = 0.0;
#else
  gl_FragColor = vec4(gl_FragColor.rgb * tex.a * fade, tex.a * fade);
#endif
}`;
