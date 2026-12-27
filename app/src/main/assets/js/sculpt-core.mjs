import {firstCopies,groupCopies} from './seams.mjs';
import {sculptBrushDefinition} from './sculpt-brush-library.mjs';

function vector3(value, label) {
  if (!Array.isArray(value) || value.length !== 3 || value.some((item) => !Number.isFinite(Number(item)))) {
    throw new TypeError(`${label} must contain three finite numbers.`);
  }
  return value.map(Number);
}

export function resolveSculptBrushRadius(relativeRadius, geometryRadius) {
  const size = Number(relativeRadius);
  const bounds = Number(geometryRadius);
  if (!Number.isFinite(size) || size <= 0) throw new RangeError('Brush radius must be positive.');
  if (!Number.isFinite(bounds) || bounds <= 0) throw new RangeError('Mesh bounds radius must be positive.');
  return size * bounds;
}

export function resolveSculptBrushStrength(relativeStrength, geometryRadius) {
  const strength = Number(relativeStrength);
  const bounds = Number(geometryRadius);
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) throw new RangeError('Brush strength must be between 0 and 1.');
  if (!Number.isFinite(bounds) || bounds <= 0) throw new RangeError('Mesh bounds radius must be positive.');
  return strength * bounds * 0.1;
}

export function shouldApplySculptDab(previousCenter, nextCenter, minimumSpacing) {
  const next = vector3(nextCenter, 'Brush center');
  const spacing = Number(minimumSpacing);
  if (!Number.isFinite(spacing) || spacing < 0) throw new RangeError('Brush spacing must be non-negative.');
  if (previousCenter == null) return true;
  const previous = vector3(previousCenter, 'Previous brush center');
  return Math.hypot(next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]) >= spacing;
}

export function clampSculptCameraDistance(distance, zoomFactor, minimum, maximum) {
  const values = [distance, zoomFactor, minimum, maximum].map(Number);
  if (values.some((value) => !Number.isFinite(value)) || values[0] <= 0 || values[1] <= 0 || values[2] <= 0 || values[3] < values[2]) {
    throw new RangeError('Camera distance and zoom limits must be valid positive values.');
  }
  return Math.min(values[3], Math.max(values[2], values[0] * values[1]));
}

function validatePositions(positions) {
  if (!(positions instanceof Float32Array || positions instanceof Float64Array) ||
      !Number.isInteger(positions.length) || positions.length < 9 || positions.length % 3 !== 0) {
    throw new TypeError('Sculpt positions must be a Float32Array or Float64Array with at least three XYZ vertices.');
  }
}

export function beginSculptStroke(meshId) {
  if (typeof meshId !== 'string' || !meshId.trim()) throw new TypeError('A mesh identifier is required.');
  return { meshId, before: new Map(), sampleCount: 0, closed: false };
}

// `edge` is 1 at the brush centre and 0 at its rim.
const FALLOFFS = {
  smooth: (edge) => edge * edge * (3 - 2 * edge), linear: (edge) => edge,
  sphere: (edge) => Math.sqrt(edge * (2 - edge)), sharp: (edge) => edge * edge, spike: (edge) => edge ** 4, flat: () => 1
};
export const SCULPT_FALLOFFS = Object.keys(FALLOFFS);
export const falloffWeight = (name, edge) => FALLOFFS[name](edge);

export function applySculptSample({
  positions, stroke, center, normal, radius, strength = 0.35, pressure = 1, falloff = 'smooth'
} = {}) {
  validatePositions(positions);
  if (!stroke || stroke.closed || !(stroke.before instanceof Map)) throw new Error('An active sculpt stroke is required.');
  const origin = vector3(center, 'Brush center');
  const direction = vector3(normal, 'Brush normal');
  const normalLength = Math.hypot(...direction);
  if (normalLength < 1e-8) throw new RangeError('Brush normal must not be zero.');
  const unitNormal = direction.map((value) => value / normalLength);
  const brushRadius = Number(radius);
  const brushStrength = Number(strength);
  const brushPressure = Number(pressure);
  if (!Number.isFinite(brushRadius) || brushRadius <= 0) throw new RangeError('Brush radius must be positive.');
  if (!Number.isFinite(brushStrength) || brushStrength < 0 || brushStrength > 1) throw new RangeError('Brush strength must be between 0 and 1.');
  if (!Number.isFinite(brushPressure) || brushPressure < 0 || brushPressure > 1) throw new RangeError('Brush pressure must be between 0 and 1.');
  if (!SCULPT_FALLOFFS.includes(falloff)) throw new TypeError('Falloff must be ' + SCULPT_FALLOFFS.join(', ') + '.');

  let changedCount = 0;
  const radiusSquared = brushRadius * brushRadius;
  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    const offset = vertex * 3;
    const px = positions[offset], py = positions[offset + 1], pz = positions[offset + 2];
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
      throw new TypeError(`Vertex ${vertex} contains a non-finite coordinate.`);
    }
    const dx = px - origin[0];
    const dy = py - origin[1];
    const dz = pz - origin[2];
    const distanceSquared = dx * dx + dy * dy + dz * dz;
    if (distanceSquared >= radiusSquared) continue;
    const distance = Math.sqrt(distanceSquared);
    const edge = 1 - distance / brushRadius;
    const weight = falloffWeight(falloff, edge);
    const amount = brushStrength * brushPressure * weight;
    if (amount <= 1e-8) continue;
    if (!stroke.before.has(vertex)) {
      stroke.before.set(vertex, [positions[offset], positions[offset + 1], positions[offset + 2]]);
    }
    positions[offset] += unitNormal[0] * amount;
    positions[offset + 1] += unitNormal[1] * amount;
    positions[offset + 2] += unitNormal[2] * amount;
    changedCount += 1;
  }
  stroke.sampleCount += 1;
  return { changedCount, touchedVertexCount: stroke.before.size };
}


export function sculptPointerSamples(event) {
  if(event.pointerType!=='pen'||typeof event.getCoalescedEvents!=='function')return [event];
  let batch;
  try{batch=event.getCoalescedEvents();}catch{return [event];}
  if(!Array.isArray(batch)||!batch.length)return [event];
  const out=[],last=batch.length-1;
  const valid=sample=>sample?.pointerType==='pen'&&sample.pointerId===event.pointerId&&
    Number.isFinite(sample.clientX)&&Number.isFinite(sample.clientY)&&Number.isFinite(sample.pressure);
  const same=(a,b)=>a&&a.clientX===b.clientX&&a.clientY===b.clientY&&a.pressure===b.pressure;
  const add=sample=>{if(valid(sample)&&!same(out.at(-1),sample))out.push(sample);};
  if(last>0)add(batch[0]);
  if(last>1){
    // Keep endpoint coverage and spend the middle dab on a pressure peak.
    // Cap event reads so unusually large batches cannot swamp hit testing.
    let middle=batch[Math.floor(last/2)];
    const count=Math.min(32,last-1);
    for(let i=0;i<count;i++){
      const index=count===1?1:1+Math.floor(i*(last-2)/(count-1)),sample=batch[index];
      if(valid(sample)&&(!valid(middle)||sample.pressure>middle.pressure))middle=sample;
    }
    add(middle);
  }
  const final=batch[last];
  if(!same(event,final))add(final);
  out.push(event);
  return out;
}

export function pressureValue(type,pressure,curve='linear') {
  if(type!=='pen' || !Number.isFinite(pressure)) return 1;
  const p=Math.min(1,Math.max(0,pressure));
  return curve==='smooth'?p*p*(3-2*p):curve==='soft'?Math.sqrt(p):curve==='firm'?p*p:p;
}

export function strokeDabs(start,end,step) {
  if(!start) return [end];
  if(!Number.isFinite(step) || step<=0) throw Error('Invalid brush spacing.');
  const delta=end.map((x,i)=>x-start[i]);
  const distance=Math.hypot(...delta);
  const count=Math.floor(distance/step);
  if(count>8) return [end]; // Avoid bridging distant surfaces or flooding a frame.
  return Array.from({length:count},(_,j)=>start.map((x,i)=>x+delta[i]*step*(j+1)/distance));
}

function alphaWeight(alpha,r) {
  if(alpha==='ring') return Math.max(0,1-Math.abs(r-.5)*4);
  if(alpha==='ridges') return .5+.5*Math.cos(10*Math.PI*r);
  if(alpha==='soft') return Math.exp(-5*r*r);
  return 1;
}

function normalizedVector(value, label) {
  const vector = vector3(value, label);
  const length = Math.hypot(...vector);
  if (length < 1e-8) throw new RangeError(`${label} must not be zero.`);
  return vector.map((item) => item / length);
}

const dot3=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function tangentOf(v,n){
  const h=dot3(v,n);
  return v.map((x,i)=>x-h*n[i]);
}
function brushSide(normal,delta){
  let tangent=Array.isArray(delta)&&delta.length===3&&delta.every(Number.isFinite)?tangentOf(delta,normal):[0,0,0];
  if(Math.hypot(...tangent)<1e-8)tangent=Math.abs(normal[2])>.99?[normal[2],0,-normal[0]]:[-normal[1],normal[0],0];
  const [x,y,z]=normalizedVector(tangent,'Brush tangent'),[a,b,c]=normal;
  return [b*z-c*y,c*x-a*z,a*y-b*x];
}

function mirroredVector(value, axis, origin = [0, 0, 0]) {
  const result = [...value];
  const index = { x: 0, y: 1, z: 2 }[axis];
  result[index] = origin[index] * 2 - result[index];
  return result;
}

const preparedProtection=new WeakMap();
function validateVertexProtection(mask,count){
  if(mask!=null&&(!(mask instanceof Float32Array||mask instanceof Float64Array)||
    mask.length!==count||mask.some(v=>!Number.isFinite(v)||v<0||v>1)))
    throw new TypeError('Vertex mask must contain one finite 0–1 value per vertex.');
}
// The viewport passes a private, unchanged stroke snapshot. Public direct
// calls still validate their arrays unless explicitly prepared.
export function prepareStrokeProtection(stroke,mask,count){
  validateVertexProtection(mask,count);
  preparedProtection.set(stroke,mask);
}

export function applySculptBrushSample({
  positions, stroke, center, normal, radius, strength = 0.35, pressure = 1,
  falloff = 'smooth', brush = 'draw', alpha='round', stamp=null, rotation=1, symmetry = [], vertexMask = null, geometryRadius = null,
  vertexNormals = null, neighbors = null, grabDelta = null, symmetryOrigin = [0, 0, 0], spatialIndex = null, onVertexMoved
} = {}) {
  validatePositions(positions);
  if (!stroke || stroke.closed || !(stroke.before instanceof Map)) throw new Error('An active sculpt stroke is required.');
  const definition=sculptBrushDefinition(brush);
  if(!definition)throw new TypeError(`Unsupported sculpt brush: ${String(brush)}.`);
  const {kind,scale,side,needsDrag,needsNeighbors,footprint,weightPower,tangential,neighborCap,featureAware}=definition;
  if(![-1,1].includes(rotation)) throw Error('Invalid brush rotation direction.');
  if(!['round','ring','soft','ridges','stamp'].includes(alpha)) throw Error('Invalid brush alpha.');
  const origin = vector3(center, 'Brush center');
  const direction = normalizedVector(normal, 'Brush normal');
  const brushRadius = Number(radius);
  const brushStrength = Number(strength);
  const brushPressure = Number(pressure);
  if (!Number.isFinite(brushRadius) || brushRadius <= 0) throw new RangeError('Brush radius must be positive.');
  if (!Number.isFinite(brushStrength) || brushStrength < 0 || brushStrength > 1) throw new RangeError('Brush strength must be between 0 and 1.');
  if (!Number.isFinite(brushPressure) || brushPressure < 0 || brushPressure > 1) throw new RangeError('Brush pressure must be between 0 and 1.');
  if (!SCULPT_FALLOFFS.includes(falloff)) throw new TypeError('Falloff must be ' + SCULPT_FALLOFFS.join(', ') + '.');
  if (!Array.isArray(symmetry) || symmetry.some((axis) => !['x', 'y', 'z'].includes(axis)) || new Set(symmetry).size !== symmetry.length) {
    throw new TypeError('Symmetry must contain unique x, y, or z axes.');
  }
  const vertexCount = positions.length / 3;
  if(vertexMask!=null&&(vertexMask!==preparedProtection.get(stroke)||vertexMask.length!==vertexCount))
    validateVertexProtection(vertexMask,vertexCount);
  if (vertexNormals != null && (!(vertexNormals instanceof Float32Array || vertexNormals instanceof Float64Array) || vertexNormals.length !== positions.length)) {
    throw new TypeError('Vertex normals must match the position array.');
  }
  if(featureAware&&!vertexNormals)throw new TypeError('Feature polish requires vertex normals.');
  if (needsNeighbors && (!Array.isArray(neighbors) || neighbors.length !== vertexCount)) {
    throw new TypeError('Smooth brush requires one neighbor list per vertex.');
  }
  const drag = needsDrag ? vector3(grabDelta, 'Grab delta') : null;
  const frameSide=footprint==='strip'||['fold','chisel','rake','curl'].includes(kind)?brushSide(direction,grabDelta):null;
  const frameForward=kind==='chisel'&&frameSide?[
    frameSide[1]*direction[2]-frameSide[2]*direction[1],
    frameSide[2]*direction[0]-frameSide[0]*direction[2],
    frameSide[0]*direction[1]-frameSide[1]*direction[0]
  ]:null;
  const mirrorOrigin = vector3(symmetryOrigin, 'Symmetry origin');
  const mirrorAxes=symmetry.map(axis=>'xyz'.indexOf(axis));
  const fixedPlane=positions instanceof Float32Array?mirrorOrigin.map(Math.fround):mirrorOrigin;
  const centers = [{ center: origin, normal: direction, drag, parity:1, signs:[1,1,1] }];
  let stampWeight;
  if(alpha==='stamp') {
    if(!(stamp instanceof Uint8Array) || stamp.length!==1024) throw Error('Draw a custom alpha first.');
    const [a,b,c]=direction;
    const u=Math.abs(c)>.999?[1,0,0]:normalizedVector([-b,a,0],'Stamp tangent');
    const v=[b*u[2]-c*u[1],c*u[0]-a*u[2],a*u[1]-b*u[0]];
    stampWeight=(signs,x,y,z)=>{
      const pixel=axis=>Math.max(0,Math.min(31,Math.floor(16+16*(
        axis[0]*x*signs[0]+axis[1]*y*signs[1]+axis[2]*z*signs[2])/brushRadius)));
      return stamp[pixel(u)+32*(31-pixel(v))]/255;
    };
  }
  for (const axis of symmetry) {
    const existing = [...centers];
    for (const item of existing) {
      centers.push({
        parity:-item.parity, signs:mirroredVector(item.signs,axis,[0,0,0]),
        center: mirroredVector(item.center, axis, mirrorOrigin),
        normal: mirroredVector(item.normal, axis, [0, 0, 0]),
        drag: item.drag ? mirroredVector(item.drag, axis, [0, 0, 0]) : null
      });
    }
  }
  // Only offsets along a normal need a length. The other brushes already
  // multiply strength by a drag vector or distance in mesh coordinates.
  const displacement = geometryRadius == null ? brushStrength
    : resolveSculptBrushStrength(brushStrength, geometryRadius);
  if (spatialIndex && spatialIndex.positions !== positions) throw new TypeError('Spatial index must match positions.');
  if(spatialIndex&&(brushPressure===0||brushStrength===0)){
    stroke.sampleCount++;
    return {changedCount:0,touchedVertexCount:stroke.before.size};
  }
  let candidates=null;
  if(spatialIndex&&centers.length===1)candidates=spatialIndex.query(origin,brushRadius);
  else if(spatialIndex){
    const seen=new Set(),rows=[];
    for(const {center} of centers){
      const key=center.join(':');
      if(seen.has(key))continue;
      seen.add(key);
      rows.push(spatialIndex.query(center,brushRadius));
    }
    // The grid already returns sorted, unique IDs for one query.
    candidates=rows.length===1?rows[0]:[...new Set(rows.flat())].sort((a,b)=>a-b);
  }
  const dirty = [],staged=spatialIndex&&needsNeighbors&&positions instanceof Float32Array?[]:null;
  const original = spatialIndex && (!needsNeighbors||staged) && positions instanceof Float32Array ? positions : new Float32Array(positions);
  function write(vertex,delta){
    const offset=vertex*3;
    positions[offset]+=delta[0];positions[offset+1]+=delta[1];positions[offset+2]+=delta[2];
    if(spatialIndex)dirty.push(vertex);
    onVertexMoved?.(vertex);
  }
  // Equal weights must choose corresponding frames on reflected vertices.
  // Compare axis bits in fixed order even when the user enabled Y before X.
  const frameRank=(sample,point)=>{
    let rank=0;
    for(const axis of mirrorAxes){
      const mirror=(point[axis]<fixedPlane[axis])!==(origin[axis]<mirrorOrigin[axis]);
      if((sample.signs[axis]<0)!==mirror)rank|=1<<axis;
    }
    return rank;
  };
  const radiusSquared = brushRadius * brushRadius;
  let changedCount = 0;
  for (let i = 0; i < (candidates?.length ?? vertexCount); i += 1) {
    const vertex = candidates ? candidates[i] : i;
    const offset = vertex * 3;
    const maskWeight = vertexMask ? 1 - vertexMask[vertex] : 1;
    if (maskWeight <= 0) continue;
    const point = [original[offset], original[offset + 1], original[offset + 2]];
    if (!point.every(Number.isFinite)) throw new TypeError(`Vertex ${vertex} contains a non-finite coordinate.`);
    let best = null;
    for (const sample of centers) {
      const dx = point[0] - sample.center[0];
      const dy = point[1] - sample.center[1];
      const dz = point[2] - sample.center[2];
      const distanceSquared = dx * dx + dy * dy + dz * dz;
      if (distanceSquared >= radiusSquared) continue;
      const radial=Math.sqrt(distanceSquared)/brushRadius,edge=1-radial;
      const across=frameSide?frameSide[0]*dx*sample.signs[0]+frameSide[1]*dy*sample.signs[1]+frameSide[2]*dz*sample.signs[2]:0;
      const strip=footprint==='strip'?Math.max(0,1-Math.abs(across)/(brushRadius*.46)):1;
      if(strip<=0)continue;
      let weight = falloffWeight(falloff,edge)*(stampWeight?stampWeight(sample.signs,dx,dy,dz):alphaWeight(alpha,1-edge))*strip;
      if(weightPower)weight**=weightPower;
      if (!best || weight > best.weight || (weight===best.weight&&frameRank(sample,point)<frameRank(best,point)))
        best = { ...sample, weight, across, radial };
    }
    if (!best) continue;
    const influence = brushPressure * best.weight * maskWeight;
    const amount = brushStrength * influence;
    if (amount <= 1e-8) continue;
    let delta = [0, 0, 0];
    if (kind==='height') {
      delta = best.normal.map((value) => value * displacement * influence * scale);
    } else if (kind==='rotate'||kind==='curl') {
      // Rodrigues rotation about the hit normal, reversing handedness under reflection.
      const [x,y,z]=point.map((v,i)=>v-best.center[i]);
      const [a,b,c]=best.normal;
      const dot=x*a+y*b+z*c, angle=amount*rotation*best.parity;
      const cross=[b*z-c*y,c*x-a*z,a*y-b*x];
      delta=[x,y,z].map((v,i)=>(v-dot*best.normal[i])*(Math.cos(angle)-1)+cross[i]*Math.sin(angle));
      if(kind==='curl'){
        const lift=Math.max(0,best.across/brushRadius)*displacement*influence*.6;
        delta=delta.map((v,i)=>v+best.normal[i]*lift);
      }
    } else if (kind==='elastic') {
      const r=point.map((x,i)=>(x-best.center[i])/brushRadius);
      const d2=r.reduce((sum,x)=>sum+x*x,0);
      const projection=r.reduce((sum,x,i)=>sum+x*best.drag[i],0);
      const decay=amount/Math.sqrt(1+4*d2);
      delta=best.drag.map((x,i)=>decay*(x+r[i]*projection/(.25+d2)));
    } else if (kind==='plane') {
      const signedDistance = (point[0] - best.center[0]) * best.normal[0] +
        (point[1] - best.center[1]) * best.normal[1] +
        (point[2] - best.center[2]) * best.normal[2];
      if(side==='above'&&signedDistance<=0||side==='below'&&signedDistance>=0)continue;
      delta = best.normal.map((value) => -value * signedDistance * amount);
    } else if (kind==='grab') {
      delta = best.drag.map((value) => value * amount);
    } else if(kind==='nudge'){
      delta=tangentOf(best.drag,best.normal).map(v=>v*amount);
    } else if(kind==='layer'){
      const start=stroke.before.get(vertex)??point,cap=brushRadius*.17;
      const raised=dot3(point.map((v,i)=>v-start[i]),best.normal);
      const add=Math.max(0,Math.min(displacement*influence,cap*amount*.5,cap-raised));
      delta=best.normal.map(v=>v*add);
    } else if(kind==='fold'){
      const profile=Math.sin(Math.PI*best.across/brushRadius);
      delta=best.normal.map(v=>v*displacement*influence*profile);
    } else if(kind==='chisel'){
      const offset=point.map((v,i)=>v-best.center[i]);
      const slope=.35*dot3(frameForward,offset.map((v,i)=>v*best.signs[i]));
      const cut=Math.max(0,dot3(offset,best.normal)-slope)*amount;
      delta=best.normal.map(v=>-v*cut);
    } else if(kind==='radial'){
      const offset=point.map((v,i)=>v-best.center[i]),distance=Math.hypot(...offset);
      const out=distance>1e-8?offset.map(v=>v/distance):best.normal;
      delta=out.map(v=>v*displacement*influence);
    } else if(kind==='dimple'){
      const depression=Math.max(0,1-3*best.radial);
      const rim=Math.max(0,1-Math.abs(best.radial-.58)/.24);
      delta=best.normal.map(v=>v*displacement*influence*(.65*rim-depression));
    } else if(kind==='snake'){
      const length=Math.hypot(...best.drag);
      if(length<1e-8)continue;
      const offset=point.map((v,i)=>v-best.center[i]);
      const lead=Math.max(0,dot3(offset,best.drag)/(length*brushRadius));
      delta=best.drag.map(v=>v*amount*(1+.85*lead));
    } else if(kind==='taper'){
      const offset=point.map((v,i)=>v-best.center[i]);
      const height=Math.max(0,dot3(offset,best.normal)/brushRadius);
      delta=tangentOf(offset,best.normal).map(v=>-v*height*amount);
    } else if(kind==='plateau'){
      const offset=point.map((v,i)=>v-best.center[i]);
      const distance=brushRadius*.16-dot3(offset,best.normal);
      delta=best.normal.map(v=>v*distance*amount);
    } else if(kind==='rake'){
      const grooves=Math.cos(7*Math.PI*best.across/brushRadius);
      delta=best.normal.map(v=>v*displacement*influence*grooves*.55);
    } else if (kind==='tangent') {
      const toward = best.center.map((value, axis) => value - point[axis]);
      const alongNormal = toward.reduce((sum, value, axis) => sum + value * best.normal[axis], 0);
      const tangent = toward.map((value, axis) => value - best.normal[axis] * alongNormal);
      delta = tangent.map((value) => value * amount * scale);
    } else if (kind==='normal') {
      // Hard edges keep one normal per face; moving each copy along its own would tear the edge open.
      if(stroke.copies===undefined){const first=firstCopies(original);stroke.copies=first&&groupCopies(first);}
      const candidate = vertexNormals
        ? [0,1,2].map(axis=>(stroke.copies?.get(vertex)??[vertex]).reduce((sum,id)=>sum+vertexNormals[id*3+axis],0))
        : point.map((value, axis) => value - best.center[axis]);
      const vertexNormal = Math.hypot(...candidate) < 1e-8
        ? best.normal : normalizedVector(candidate, `Vertex ${vertex} normal`);
      delta = vertexNormal.map((value) => value * displacement * influence * scale);
    } else if (kind==='neighbors') {
      const adjacent = neighbors[vertex];
      if (!Array.isArray(adjacent) || !adjacent.length || adjacent.some((id) => !Number.isInteger(id) || id < 0 || id >= vertexCount)) continue;
      const average = [0, 0, 0];
      if(featureAware){
        const basis=vertexNormals.subarray(offset,offset+3),basisLength=Math.hypot(...basis);
        let total=0;
        for(const neighbor of adjacent){
          const k=neighbor*3,n=vertexNormals.subarray(k,k+3),den=basisLength*Math.hypot(...n);
          const similarity=den>1e-8?dot3(basis,n)/den:0;
          const weight=Math.max(0,(similarity-.6)/.4)**2;
          if(weight<=0)continue;
          total+=weight;
          for(let axis=0;axis<3;axis++)average[axis]+=original[k+axis]*weight;
        }
        if(total<=1e-8)continue;
        for(let axis=0;axis<3;axis++)average[axis]/=total;
      }else for (const neighbor of adjacent) {
        for (let axis = 0; axis < 3; axis += 1) average[axis] += original[neighbor * 3 + axis] / adjacent.length;
      }
      delta = average.map((value, axis) => (value - point[axis]) * amount * scale);
      if(tangential)delta=tangentOf(delta,best.normal);
      if(neighborCap){
        const length=Math.hypot(...delta),limit=brushRadius*neighborCap;
        if(length>limit)delta=delta.map(v=>v*limit/length);
      }
    }
    // An on-plane vertex maps to itself. The strongest stamp can win the
    // overlap and still must not move this fixed point across the plane.
    for(const axis of mirrorAxes)if(positions[offset+axis]===fixedPlane[axis])delta[axis]=0;
    if (delta.every((value) => Math.abs(value) <= 1e-8)) continue;
    if (!stroke.before.has(vertex)) stroke.before.set(vertex, point);
    if(staged)staged.push(vertex,delta);
    else write(vertex,delta);
    changedCount += 1;
  }
  // Neighbor calculations all read the pre-dab buffer. Only changed vertices are staged.
  if(staged)for(let i=0;i<staged.length;i+=2)write(staged[i],staged[i+1]);
  if (spatialIndex) spatialIndex.update(dirty);
  stroke.sampleCount += 1;
  return { changedCount, touchedVertexCount: stroke.before.size };
}

export function commitSculptStroke(stroke, positions) {
  validatePositions(positions);
  if (!stroke || stroke.closed || !(stroke.before instanceof Map)) throw new Error('An active sculpt stroke is required.');
  stroke.closed = true;
  if (!stroke.before.size) return null;
  const vertexIndices = Uint32Array.from(stroke.before.keys());
  const before = new Float32Array(vertexIndices.length * 3);
  const after = new Float32Array(vertexIndices.length * 3);
  vertexIndices.forEach((vertex, index) => {
    const offset = vertex * 3;
    before.set(stroke.before.get(vertex), index * 3);
    after.set(positions.subarray(offset, offset + 3), index * 3);
  });
  return { meshId: stroke.meshId, vertexIndices, before, after, sampleCount: stroke.sampleCount };
}

export function cancelSculptStroke(positions, stroke, spatialIndex = null) {
  validatePositions(positions);
  if (!stroke || stroke.closed || !(stroke.before instanceof Map)) return false;
  if (spatialIndex && spatialIndex.positions !== positions) throw new TypeError('Spatial index must match positions.');
  for (const [vertex, values] of stroke.before) positions.set(values, vertex * 3);
  if (spatialIndex) spatialIndex.update(stroke.before.keys());
  stroke.closed = true;
  return true;
}

export function applySculptHistoryEntry(positions, entry, direction = 'undo', spatialIndex = null) {
  validatePositions(positions);
  if (!entry || !(entry.vertexIndices instanceof Uint32Array) ||
      !(entry.before instanceof Float32Array) || !(entry.after instanceof Float32Array) ||
      entry.before.length !== entry.vertexIndices.length * 3 || entry.after.length !== entry.before.length) {
    throw new TypeError('A valid sculpt history entry is required.');
  }
  if (!['undo', 'redo'].includes(direction)) throw new TypeError('History direction must be undo or redo.');
  if (spatialIndex && spatialIndex.positions !== positions) throw new TypeError('Spatial index must match positions.');
  const source = direction === 'undo' ? entry.before : entry.after;
  for (let index = 0; index < entry.vertexIndices.length; index += 1) {
    const vertex = entry.vertexIndices[index];
    if (vertex >= positions.length / 3) throw new RangeError(`History vertex index ${vertex} is out of range.`);
    positions.set(source.subarray(index * 3, index * 3 + 3), vertex * 3);
  }
  if (spatialIndex) spatialIndex.update(entry.vertexIndices);
  return true;
}


export function applySculptMaskSample({mask,stroke,positions,center,radius,face=null,locked=null,strength=1,
 pressure=1,falloff='smooth',mode='paint',symmetry=[],symmetryOrigin=[0,0,0],spatialIndex=null,onMaskChanged}={}){
  validatePositions(positions);
  const vertexCount = positions.length / 3;
  if (!(mask instanceof Float32Array) || mask.length !== vertexCount ||
      mask.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new TypeError('Sculpt mask must contain one finite 0–1 value per vertex.');
  }
  if (!stroke || stroke.closed || !(stroke.before instanceof Map)) throw new Error('An active mask stroke is required.');
  if(spatialIndex&&spatialIndex.positions!==positions)throw new TypeError('Spatial index must match positions.');
  const origin = vector3(center, 'Mask brush center');
  const brushRadius = Number(radius), brushStrength = Number(strength), brushPressure = Number(pressure);
  if (!Number.isFinite(brushRadius) || brushRadius <= 0) throw new RangeError('Mask brush radius must be positive.');
  if (!Number.isFinite(brushStrength) || brushStrength < 0 || brushStrength > 1 ||
      !Number.isFinite(brushPressure) || brushPressure < 0 || brushPressure > 1) throw new RangeError('Mask strength and pressure must be between 0 and 1.');
  if (!SCULPT_FALLOFFS.includes(falloff)) throw new TypeError('Mask falloff must be ' + SCULPT_FALLOFFS.join(', ') + '.');
  if (!['paint', 'erase'].includes(mode)) throw new TypeError('Mask mode must be paint or erase.');
  let changedCount = 0;
  function applyWeight(vertex, weight) {
    if (locked?.[vertex]) return;
    const amount = brushStrength * brushPressure * weight;
    if (amount <= 1e-8) return;
    const next = mode === 'paint' ? mask[vertex] + (1 - mask[vertex]) * amount : mask[vertex] * (1 - amount);
    if (Math.abs(next - mask[vertex]) <= 1e-8) return;
    const value=Math.fround(Math.max(0,Math.min(1,next)));
    if(value===mask[vertex])return;
    if (!stroke.before.has(vertex)) stroke.before.set(vertex, mask[vertex]);
    mask[vertex] = value;
    onMaskChanged?.(vertex);
    changedCount += 1;
  }
  if(!Array.isArray(symmetry)||symmetry.some(axis=>!['x','y','z'].includes(axis))||new Set(symmetry).size!==symmetry.length)
    throw new TypeError('Symmetry must contain unique x, y or z axes.');
  const mirrorOrigin=vector3(symmetryOrigin,'Symmetry origin');
  function reflected(point){
    const points=[point];
    for(const axis of symmetry)points.push(...points.map(item=>mirroredVector(item,axis,mirrorOrigin)));
    return points;
  }
  const centers=reflected(origin),limit=brushRadius*brushRadius;
  // The index may round its distance test differently from the squared mask test.
  const queryRadius=brushRadius*(1+8*Number.EPSILON);
  const distance2=(i,p)=>(positions[i]-p[0])**2+(positions[i+1]-p[1])**2+(positions[i+2]-p[2])**2;
  // If a tiny dab misses all original vertices, paint the hit face and its exact reflected corners.
  const localCandidates=spatialIndex?.query(origin,queryRadius);
  let fallback=null;
  if(face){
    let covered=false;
    if(localCandidates)covered=localCandidates.some(i=>distance2(3*i,origin)<limit);
    else for(let i=0;i<positions.length;i+=3)if(distance2(i,origin)<limit){covered=true;break;}
    if(!covered){
      fallback=new Set();
      const coordinate=positions instanceof Float32Array?Math.fround:value=>value;
      for(const vertex of [face.a,face.b,face.c]){
        if(!Number.isInteger(vertex)||vertex<0||vertex>=vertexCount)throw new RangeError('Invalid mask face index.');
        for(const point of reflected(Array.from(positions.subarray(3*vertex,3*vertex+3))))
          fallback.add(point.map(coordinate).join(','));
      }
    }
  }
  const candidates=localCandidates&&!fallback?(centers.length===1?localCandidates:
    [...new Set([...localCandidates,...centers.slice(1).flatMap(p=>spatialIndex.query(p,queryRadius))])].sort((x,y)=>x-y)):null;
  const visitedCandidates=candidates?.length??vertexCount;
  for(let j=0;j<visitedCandidates;j++){
    const vertex=candidates?candidates[j]:j,i=3*vertex;
    if(fallback?.has(positions[i]+','+positions[i+1]+','+positions[i+2])){applyWeight(vertex,1);continue;}
    let nearest=limit;
    for(const p of centers)nearest=Math.min(nearest,distance2(i,p));
    if(nearest>=limit)continue;
    const edge=1-Math.sqrt(nearest)/brushRadius;
    applyWeight(vertex,falloffWeight(falloff,edge));
  }
  stroke.sampleCount += 1;
  return { changedCount, touchedVertexCount: stroke.before.size, visitedCandidates };
}

export function invertSculptMask(mask) {
  if (!(mask instanceof Float32Array) || mask.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new TypeError('Sculpt mask must be a Float32Array containing values from 0 to 1.');
  }
  for (let index = 0; index < mask.length; index += 1) mask[index] = 1 - mask[index];
  return mask;
}

export function clearSculptMask(mask) {
  if (!(mask instanceof Float32Array) || mask.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new TypeError('Sculpt mask must be a Float32Array containing values from 0 to 1.');
  }
  mask.fill(0);
  return mask;
}

export function commitSculptMaskStroke(stroke, mask) {
  if (!(mask instanceof Float32Array) || !stroke || stroke.closed || !(stroke.before instanceof Map)) throw new Error('An active mask stroke is required.');
  stroke.closed = true;
  if (!stroke.before.size) return null;
  const vertexIndices = Uint32Array.from(stroke.before.keys());
  const before = new Float32Array(vertexIndices.length);
  const after = new Float32Array(vertexIndices.length);
  vertexIndices.forEach((vertex, index) => { before[index] = stroke.before.get(vertex); after[index] = mask[vertex]; });
  return { vertexIndices, before, after };
}

export function applySculptMaskHistory(mask, entry, direction = 'undo') {
  if (!(mask instanceof Float32Array) || !entry || !(entry.vertexIndices instanceof Uint32Array) ||
      !(entry.before instanceof Float32Array) || !(entry.after instanceof Float32Array) ||
      entry.before.length !== entry.vertexIndices.length || entry.after.length !== entry.before.length ||
      !['undo', 'redo'].includes(direction)) throw new TypeError('A valid mask history entry and direction are required.');
  const values = direction === 'undo' ? entry.before : entry.after;
  for (let index = 0; index < entry.vertexIndices.length; index += 1) {
    const vertex = entry.vertexIndices[index];
    if (vertex >= mask.length) throw new RangeError('Mask history vertex index is out of range.');
    mask[vertex] = values[index];
  }
  return true;
}


export const SCULPT_BRUSH_PRESETS = Object.freeze({
  anatomy: Object.freeze({ label: 'Anatomy blockout', brush: 'draw', radius: 0.48, strength: 0.42, falloff: 'smooth' }),
  clay: Object.freeze({ label: 'Clay buildup', brush: 'clay', radius: 0.34, strength: 0.32, falloff: 'smooth' }),
  smooth: Object.freeze({ label: 'Surface polish', brush: 'smooth', radius: 0.42, strength: 0.5, falloff: 'smooth' }),
  crease: Object.freeze({ label: 'Fine crease', brush: 'crease', radius: 0.16, strength: 0.28, falloff: 'linear' }),
  pinch: Object.freeze({ label: 'Pinch detail', brush: 'pinch', radius: 0.18, strength: 0.36, falloff: 'smooth' }),
  inflate: Object.freeze({ label: 'Volume inflate', brush: 'inflate', radius: 0.3, strength: 0.3, falloff: 'smooth' })
});

export function resolveSculptBrushPreset(name) {
  const preset = SCULPT_BRUSH_PRESETS[String(name)];
  if (!preset) throw new TypeError(`Unknown sculpt brush preset: ${String(name)}.`);
  return { brush: preset.brush, radius: preset.radius, strength: preset.strength, falloff: preset.falloff };
}
