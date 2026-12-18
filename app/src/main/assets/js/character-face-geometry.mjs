// Small head-bound surface meshes follow the front of the generated face.
// These are stylized details, not replacement topology or expression controls.
export function faceDepth(positions, indices, x, y) {
  let front = -Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const bx = positions[b] - positions[a], by = positions[b + 1] - positions[a + 1];
    const cx = positions[c] - positions[a], cy = positions[c + 1] - positions[a + 1];
    const det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-10) continue;
    const dx = x - positions[a], dy = y - positions[a + 1];
    const u = (dx * cy - dy * cx) / det, v = (bx * dy - by * dx) / det;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) {
      front = Math.max(front, (1 - u - v) * positions[a + 2] + u * positions[b + 2] + v * positions[c + 2]);
    }
  }
  return front;
}

// Perimeter distances rather than equal angles keep narrow lip rims from
// clustering at the corners. Both of a patch's rings use the same samples.
function ellipseAngles(rx,ry,segments) {
  const steps=segments*12, turn=2*Math.PI, lengths=[0];
  let x=rx,y=0;
  for(let i=1;i<=steps;i++){
    const a=i/steps*turn, nx=rx*Math.cos(a),ny=ry*Math.sin(a);
    lengths.push(lengths.at(-1)+Math.hypot(nx-x,ny-y));
    x=nx;y=ny;
  }
  let hi=1;
  return Array.from({length:segments},(_,i)=>{
    const distance=i/segments*lengths[steps];
    while(lengths[hi]<distance) hi++;
    const fraction=(distance-lengths[hi-1])/(lengths[hi]-lengths[hi-1]);
    return (hi-1+fraction)/steps*turn;
  });
}

function addPatch(part, x, y, rx, ry, height, segments = 24, inner = 0) {
  const base = part.positions.length / 3;
  const vertex = (dx, dy) => part.positions.push(x + dx, y + dy, height(x + dx, y + dy));
  const perimeter=ellipseAngles(rx,ry,segments);
  for (const radius of inner ? [1, inner] : [1, .5]) {
    for (const angle of perimeter) {
      vertex(rx * radius * Math.cos(angle), ry * radius * Math.sin(angle));
    }
  }
  if (!inner) vertex(0, 0);
  for (let i = 0; i < segments; i++) {
    const a = base + i, b = base + (i + 1) % segments;
    part.indices.push(a, b, a + segments, b, b + segments, a + segments);
    if (!inner) part.indices.push(a + segments, b + segments, base + 2 * segments);
  }
}

export function originalFaceLandmarks(body,indices,{eye,mouth},headH,face){
  const ex=eye[0]+headH*.029*(face.eyeSpacing??0);
  const at=(x,y,fallback)=>{
    const z=faceDepth(body,indices,x,y);
    return [x,y,Number.isFinite(z)?z:fallback];
  };
  return {left:at(-ex,eye[1],eye[2]),right:at(ex,eye[1],eye[2]),mouth:at(mouth[0],mouth[1],mouth[2]),fitScale:headH*.44};
}

export function buildFacialGeometry(body, indices, { eye, mouth }, headH, face, eyes) {
  const parts = Array.from({length: 7}, () => ({ positions: [], indices: [] }));
  const [sclera, iris, pupil, cornea, lips, interior, teeth] = parts;
  const depth = (x, y) => {
    const z = faceDepth(body, indices, x, y);
    return Number.isFinite(z) ? z : eye[2];
  };
  const eyeSize = 1 + .20 * (face.eyeSize ?? 0);
  const eyeWidth = headH * .084 * eyeSize, eyeHeight = headH * .035 * eyeSize;
  for (const side of [-1, 1]) {
    const x = side * (eye[0] + headH * .029 * (face.eyeSpacing ?? 0)), y = eye[1];
    const dome = (x0, y0) => {
      const r = ((x0 - x) / eyeWidth) ** 2 + ((y0 - y) / eyeHeight) ** 2;
      return depth(x0, y0) + headH * (.004 + .029 * Math.max(0, 1 - r));
    };
    const layer = (gap) => (a, b) => dome(a, b) + gap * headH;
    const irisR = eyeHeight * .92, pupilR = irisR * eyes.iris.extras.pupil;
    addPatch(sclera, x, y, eyeWidth, eyeHeight, layer(0));
    addPatch(iris, x, y, irisR, irisR, layer(.010));
    addPatch(pupil, x, y, pupilR, pupilR, layer(.014));
    addPatch(cornea, x, y, eyeWidth * .94, eyeHeight * .96, layer(.021));
  }
  const [mouthX, mouthY] = mouth;
  const mouthW = headH * (.108 + .028 * (face.mouthWidth ?? 0));
  const mouthH = headH * (.018 + .004 * (face.lipFullness ?? 0));
  const mouthSurface = (offset) => (x, y) => depth(x, y) + headH * offset;
  addPatch(lips, mouthX, mouthY, mouthW, mouthH, mouthSurface(.013), 24, .60);
  addPatch(interior, mouthX, mouthY, mouthW * .60, mouthH * .60, mouthSurface(.013));
  for (let i = 0; i < 6; i++) {
    const x = mouthX + ((i + .5) / 6 - .5) * mouthW * .98;
    addPatch(teeth, x, mouthY + mouthH * .14, mouthW * .075, mouthH * .27, mouthSurface(.018), 12);
  }
  return parts.map(({positions, indices}) => ({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }));
}
