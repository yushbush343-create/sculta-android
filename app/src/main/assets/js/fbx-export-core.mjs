const HEADER = '; FBX 7.4.0 project file\n; Sculta Mobile ASCII FBX exporter\nFBXHeaderExtension:  {\n  FBXHeaderVersion: 1003\n  FBXVersion: 7400\n  Creator: "Sculta Mobile"\n}\n';
const safeName = (value, fallback) => String(value || fallback).replace(/[\r\n]/g, ' ').slice(0, 120);
const quote = (value) => String(value).replace(/"/g, '\\"');
const number = (value) => Number.isFinite(Number(value)) ? String(Number(Number(value).toFixed(6))) : '0';
const vector = (value, fallback) => Array.isArray(value) && value.length >= 3 ? value.slice(0, 3).map(Number) : fallback;

function validateMesh(mesh, meshIndex) {
  const positions = mesh?.positions;
  const indices = mesh?.indices;
  if (!Array.isArray(positions) && !ArrayBuffer.isView(positions)) throw new TypeError(`Mesh ${meshIndex + 1} has no position geometry.`);
  if (positions.length < 9 || positions.length % 3 !== 0 || Array.from(positions).some((v) => !Number.isFinite(Number(v)))) {
    throw new TypeError(`Mesh ${meshIndex + 1} has invalid position geometry.`);
  }
  const vertexCount = positions.length / 3;
  if(mesh.uv && (mesh.uv.length!==vertexCount*2||!Array.from(mesh.uv).every(Number.isFinite))) throw Error('Invalid FBX UV coordinates.');
  const source = indices == null ? Array.from({ length: vertexCount }, (_, i) => i) : Array.from(indices, Number);
  if (source.length < 3 || source.length % 3 !== 0) throw new TypeError(`Mesh ${meshIndex + 1} indices must describe triangles.`);
  for (const index of source) {
    if (!Number.isInteger(index) || index < 0 || index >= vertexCount) throw new RangeError(`Mesh ${meshIndex + 1} has an out-of-range index.`);
  }
  return { ...mesh, name: safeName(mesh.name, `Mesh_${meshIndex + 1}`), positions: Array.from(positions, Number), indices: source };
}

function materialFor(mesh, index) {
  const input = mesh.material || {};
  return {
    name: safeName(input.name, `Material_${index + 1}`),
    color: vector(input.color, [0.8, 0.8, 0.8]).map((v) => Math.max(0, Math.min(1, v))),
    opacity: Math.max(0, Math.min(1, Number.isFinite(Number(input.opacity)) ? Number(input.opacity) : 1)),
    metallic: Math.max(0, Math.min(1, Number(input.metallic) || 0)),
    roughness: Math.max(0, Math.min(1, Number.isFinite(Number(input.roughness)) ? Number(input.roughness) : 0.7))
  };
}

function geometryBlock(mesh, id) {
  const polygonIndices = mesh.indices.map((value, index) => index % 3 === 2 ? -value - 1 : value);
  const normals = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3, b = mesh.indices[i + 1] * 3, c = mesh.indices[i + 2] * 3;
    const ab = [mesh.positions[b] - mesh.positions[a], mesh.positions[b + 1] - mesh.positions[a + 1], mesh.positions[b + 2] - mesh.positions[a + 2]];
    const ac = [mesh.positions[c] - mesh.positions[a], mesh.positions[c + 1] - mesh.positions[a + 1], mesh.positions[c + 2] - mesh.positions[a + 2]];
    const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const length = Math.hypot(...n) || 1;
    normals.push(...n.map((value) => value / length), ...n.map((value) => value / length), ...n.map((value) => value / length));
  }
  return `  Geometry: ${id}, "Geometry::${quote(mesh.name)}", "Mesh" {
    GeometryVersion: 124
    Vertices: *${mesh.positions.length} {
      a: ${mesh.positions.map(number).join(',')}
    }
    PolygonVertexIndex: *${polygonIndices.length} {
      a: ${polygonIndices.join(',')}
    }
    LayerElementNormal: 0 {
      Version: 101
      Name: ""
      MappingInformationType: "ByPolygonVertex"
      ReferenceInformationType: "Direct"
      Normals: *${normals.length} {
        a: ${normals.map(number).join(',')}
      }
    }
    ${mesh.uv?`LayerElementUV: 0 {
      Version: 101
      Name: "UVMap"
      MappingInformationType: "ByPolygonVertex"
      ReferenceInformationType: "IndexToDirect"
      UV: *${mesh.uv.length} {
        a: ${Array.from(mesh.uv,(v,i)=>number(i%2?1-v:v)).join(',')}
      }
      UVIndex: *${mesh.indices.length} {
        a: ${mesh.indices.join(',')}
      }
    }`:''}
    Layer: 0 {
      Version: 100
      ${mesh.uv?`LayerElement:  {
        Type: "LayerElementUV"
        TypedIndex: 0
      }`:''}
      LayerElement:  {
        Type: "LayerElementNormal"
        TypedIndex: 0
      }
    }
  }`;
}

function modelBlock(mesh, id, geometryId, materialId) {
  const translation = vector(mesh.translation, [0, 0, 0]);
  const rotation = vector(mesh.rotation, [0, 0, 0]);
  const scaling = vector(mesh.scale, [1, 1, 1]);
  return `  Model: ${id}, "Model::${quote(mesh.name)}", "Mesh" {
    Version: 232
    Properties70:  {
      P: "Lcl Translation", "Lcl Translation", "", "A",${translation.map(number).join(',')}
      P: "Lcl Rotation", "Lcl Rotation", "", "A",${rotation.map(number).join(',')}
      P: "Lcl Scaling", "Lcl Scaling", "", "A",${scaling.map(number).join(',')}
    }
    Shading: T
    Culling: "CullingOff"
  }`;
}

function materialBlock(material, id) {
  return `  Material: ${id}, "Material::${quote(material.name)}", "" {
    Version: 102
    ShadingModel: "phong"
    MultiLayer: 0
    Properties70:  {
      P: "DiffuseColor", "Color", "", "A",${material.color.map(number).join(',')}
      P: "Opacity", "double", "Number", "",${number(material.opacity)}
      P: "Shininess", "double", "Number", "",${number((1 - material.roughness) * 100)}
      P: "Reflectivity", "double", "Number", "",${number(material.metallic)}
    }
  }`;
}

export function exportAsciiFbx(inputMeshes, options = {}) {
  if (!Array.isArray(inputMeshes) || inputMeshes.length === 0) throw new TypeError('The scene has no exportable meshes.');
  if (inputMeshes.length > 10000) throw new RangeError('FBX export is limited to 10,000 meshes.');
  const meshes = inputMeshes.map(validateMesh);
  const materials = meshes.map(materialFor);
  const sceneName = safeName(options.name, 'ScultaScene');
  const geometryStart = 100000;
  const modelStart = 200000;
  const materialStart = 300000;
  const objects = [
    ...meshes.map((mesh, i) => geometryBlock(mesh, geometryStart + i)),
    ...meshes.map((mesh, i) => modelBlock(mesh, modelStart + i, geometryStart + i, materialStart + i)),
    ...materials.map((material, i) => materialBlock(material, materialStart + i))
  ];
  const connections = [
    ...meshes.flatMap((mesh, i) => [
      `  C: "OO",${geometryStart + i},${modelStart + i}`,
      `  C: "OO",${modelStart + i},0`,
      `  C: "OO",${materialStart + i},${modelStart + i}`
    ])
  ];
  const definitions = `Definitions:  {
  Version: 100
  Count: ${objects.length + 1}
  ObjectType: "GlobalSettings" {
    Count: 1
  }
  ObjectType: "Geometry" {
    Count: ${meshes.length}
  }
  ObjectType: "Model" {
    Count: ${meshes.length}
  }
  ObjectType: "Material" {
    Count: ${materials.length}
  }
}`;
  const document = HEADER + `
GlobalSettings:  {
  Version: 1000
  Properties70:  {
    P: "UpAxis", "int", "Integer", "",1
    P: "UpAxisSign", "int", "Integer", "",1
    P: "FrontAxis", "int", "Integer", "",2
    P: "FrontAxisSign", "int", "Integer", "",-1
    P: "CoordAxis", "int", "Integer", "",0
    P: "CoordAxisSign", "int", "Integer", "",1
    P: "UnitScaleFactor", "double", "Number", "",1
  }
}
DocumentInfo:  {
  Name: "${quote(sceneName)}"
  Title: "${quote(sceneName)}"
  Subject: "Exported from Sculta Mobile"
  Author: "Sculta Mobile"
}
${definitions}
Objects:  {
${objects.join('\n')}
}
Connections:  {
${connections.join('\n')}
}
Takes:  {
  Current: ""
}
`;
  // Many ASCII FBX readers determine nesting by counting leading tabs.
  return document.replace(/^ +/gm, spaces=>'\t'.repeat(spaces.length/2));
}
