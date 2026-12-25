import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMeshTopology,
  selectedVerticesForComponents,
  transformMeshVertices,
  extrudeSelectedFaces,
  insetSelectedFaces,
  bevelSelectedEdges,
  shouldShowObjectBounds,
  screenSpaceMarkerRadius
} from '../app/src/main/assets/js/mesh-edit-core.mjs';

const square = {
  positions: new Float32Array([
    0, 0, 0,
    1, 0, 0,
    1, 1, 0,
    0, 1, 0
  ]),
  indices: new Uint16Array([0, 1, 2, 0, 2, 3])
};

test('builds unique undirected edges and face adjacency from indexed triangles', () => {
  const topology = buildMeshTopology(square.positions, square.indices);

  assert.equal(topology.vertexCount, 4);
  assert.equal(topology.faceCount, 2);
  assert.equal(topology.edges.length, 5);
  const sharedDiagonal = topology.edges.find((edge) => edge.a === 0 && edge.b === 2);
  assert.deepEqual(sharedDiagonal.faces, [0, 1]);
});

test('rejects malformed or out-of-range triangle indices', () => {
  assert.throws(() => buildMeshTopology([0, 0, 0, 1, 0], [0, 1, 2]), /positions/);
  assert.throws(() => buildMeshTopology(square.positions, [0, 1, 9]), /index 9/);
  assert.throws(() => buildMeshTopology(square.positions, [0, 1]), /triangles/);
});

test('expands a face selection to unique vertices without changing mesh data', () => {
  const topology = buildMeshTopology(square.positions, square.indices);

  assert.deepEqual(
    selectedVerticesForComponents(topology, 'face', [0, 1]),
    [0, 1, 2, 3]
  );
  assert.deepEqual(
    selectedVerticesForComponents(topology, 'edge', [0]),
    [0, 1]
  );
  assert.deepEqual(
    selectedVerticesForComponents(topology, 'vertex', [3, 1, 3]),
    [1, 3]
  );
});

test('translates only selected vertices', () => {
  const moved = transformMeshVertices(square.positions, [1, 2], {
    translate: [2, -1, 0]
  });

  assert.deepEqual([...moved.slice(0, 3)], [0, 0, 0]);
  assert.deepEqual([...moved.slice(3, 6)], [3, -1, 0]);
  assert.deepEqual([...moved.slice(6, 9)], [3, 0, 0]);
  assert.deepEqual([...moved.slice(9, 12)], [0, 1, 0]);
});

test('rotates and scales around the selected vertices centroid', () => {
  const moved = transformMeshVertices(square.positions, [0, 1], {
    scale: [2, 1, 1],
    rotate: [0, 0, 90]
  });

  // The selected endpoints are stretched around their midpoint, then rotated.
  assert.ok(Math.abs(moved[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(moved[1] + 1) < 1e-6);
  assert.ok(Math.abs(moved[3] - 0.5) < 1e-6);
  assert.ok(Math.abs(moved[4] - 1) < 1e-6);
  assert.deepEqual([...moved.slice(6)], [...square.positions.slice(6)]);
});

test('rejects transforms with non-finite values and missing component selections', () => {
  assert.throws(() => transformMeshVertices(square.positions, [], {}), /Select at least one/);
  assert.throws(() => transformMeshVertices(square.positions, [1], {
    translate: [0, Number.NaN, 0]
  }), /finite/);
  assert.throws(() => transformMeshVertices(square.positions, [8], {}), /index 8/);
});


test('extrudes a selected two-triangle quad with one shared top and boundary walls', () => {
  const result = extrudeSelectedFaces(square.positions, square.indices, [0, 1], 2);

  assert.equal(result.positions.length / 3, 8);
  assert.equal(result.indices.length / 3, 12);
  assert.deepEqual(result.topFaceIndices, [2, 3]);
  assert.deepEqual([...result.positions.slice(12)], [
    0, 0, 2,
    1, 0, 2,
    1, 1, 2,
    0, 1, 2
  ]);
});

test('extrudes a single triangle and creates side walls on all three boundary edges', () => {
  const result = extrudeSelectedFaces(square.positions, square.indices, [0], 1);

  assert.equal(result.positions.length / 3, 7);
  assert.equal(result.indices.length / 3, 9);
  assert.deepEqual(result.topFaceIndices, [2]);
});

test('insets one face into an inner triangle and a six-triangle border', () => {
  const result = insetSelectedFaces(square.positions, square.indices, [0], 0.1);

  assert.equal(result.positions.length / 3, 7);
  assert.equal(result.indices.length / 3, 8);
  assert.deepEqual(result.innerFaceIndices, [7]);
  assert.ok(result.positions[12] > 0 && result.positions[12] < 1);
});

test('rejects empty, zero-distance, and excessive face operations', () => {
  assert.throws(() => extrudeSelectedFaces(square.positions, square.indices, [], 1), /Select at least one face/);
  assert.throws(() => extrudeSelectedFaces(square.positions, square.indices, [0], 0), /non-zero/);
  assert.throws(() => insetSelectedFaces(square.positions, square.indices, [0], 0), /positive/);
  assert.throws(() => insetSelectedFaces(square.positions, square.indices, [0], 2), /too large/);
});


test('bevels one real 90-degree crease by trimming both faces, adding a strip and closing its ends', () => {
  const positions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0,
    0, 0, 1
  ]);
  const indices = new Uint16Array([0, 1, 2, 1, 0, 3]);
  const topology = buildMeshTopology(positions, indices);
  const edgeId = topology.edges.findIndex((edge) => edge.a === 0 && edge.b === 1);
  const result = bevelSelectedEdges(positions, indices, [edgeId], 0.1);

  assert.equal(result.positions.length / 3, 8);
  assert.equal(result.indices.length / 3, 8);
  assert.deepEqual(result.bevelFaceIndices, [2]);
  assert.ok(Math.abs(result.positions[13] - 0.1) < 1e-6);
  assert.ok(Math.abs(result.positions[20] - 0.1) < 1e-6);
});

test('rejects boundary, coplanar, over-wide, and adjacent selected-edge bevels', () => {
  const singleTriangle = new Uint16Array([0, 1, 2]);
  const squareTopology = buildMeshTopology(square.positions, square.indices);
  const diagonal = squareTopology.edges.findIndex((edge) => edge.a === 0 && edge.b === 2);
  const tetraPositions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const tetraIndices = new Uint16Array([0, 1, 2, 0, 3, 1, 1, 3, 2, 0, 2, 3]);
  const tetraTopology = buildMeshTopology(tetraPositions, tetraIndices);
  const edge01 = tetraTopology.edges.findIndex((edge) => edge.a === 0 && edge.b === 1);
  const edge02 = tetraTopology.edges.findIndex((edge) => edge.a === 0 && edge.b === 2);
  assert.throws(() => bevelSelectedEdges(square.positions, singleTriangle, [0], 0.1), /exactly two/);
  assert.throws(() => bevelSelectedEdges(square.positions, square.indices, [diagonal], 0.1), /Coplanar/);
  assert.throws(() => bevelSelectedEdges(square.positions, square.indices, [diagonal], 0), /positive/);
  assert.throws(() => bevelSelectedEdges(tetraPositions, tetraIndices, [edge01], 0.6), /too large/);
  assert.throws(() => bevelSelectedEdges(tetraPositions, tetraIndices, [edge01, edge02], 0.1), /share a triangle/);
});


test('shows object bounds only in object selection mode', () => {
  assert.equal(shouldShowObjectBounds('object', true), true);
  assert.equal(shouldShowObjectBounds('vertex', true), false);
  assert.equal(shouldShowObjectBounds('edge', true), false);
  assert.equal(shouldShowObjectBounds('face', true), false);
  assert.equal(shouldShowObjectBounds('object', false), false);
});


test('sizes vertex markers in screen space across camera zoom and viewport sizes', () => {
  const close = screenSpaceMarkerRadius(2, 42, 600, 2);
  const far = screenSpaceMarkerRadius(20, 42, 600, 2);
  const tallerViewport = screenSpaceMarkerRadius(2, 42, 1200, 2);
  assert.ok(Math.abs(far / close - 10) < 1e-10);
  assert.ok(Math.abs(tallerViewport / close - 0.5) < 1e-10);
  assert.ok(close < screenSpaceMarkerRadius(2, 42, 600, 7));
  assert.throws(() => screenSpaceMarkerRadius(0, 42, 600), /positive/);
  assert.throws(() => screenSpaceMarkerRadius(2, 180, 600), /field of view/);
  assert.throws(() => screenSpaceMarkerRadius(2, 42, 0), /viewport height/i);
});

test('extrude, inset and bevel provide UVs for new vertices',()=>{
  const uv=new Float32Array([0,0,1,0,1,1,0,1]);
  const crease=new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,0,1]);
  const edges=new Uint16Array([0,1,2,1,0,3]);
  const edge=buildMeshTopology(crease,edges).edges.findIndex(e=>e.a===0&&e.b===1);
  for(const result of [
    extrudeSelectedFaces(square.positions,square.indices,[0],.1,uv),
    insetSelectedFaces(square.positions,square.indices,[0],.1,uv),
    bevelSelectedEdges(crease,edges,[edge],.1,uv)
  ]) {
    assert.equal(result.uv.length/2,result.positions.length/3);
    assert.deepEqual(result.uv.slice(0,8),uv);
    assert.ok(result.uv.every(Number.isFinite));
  }
});

test('edge table keeps first-seen order across multi-digit vertex IDs and index strings',()=>{
 const p=new Float32Array(16*3);
 const t=buildMeshTopology(p,['1','12','3','12','1','15','3','12','14']);
 assert.deepEqual(t.faceEdges,[[0,1,2],[0,3,4],[1,5,6]]);
 assert.deepEqual(t.edges.map(({a,b,faces})=>[a,b,faces]),[
  [1,12,[0,1]],[3,12,[0,2]],[1,3,[0]],[1,15,[1]],[12,15,[1]],[12,14,[2]],[3,14,[2]]
 ]);
 assert.throws(()=>buildMeshTopology(p,[1,12,12]),/three distinct vertices/);
});
