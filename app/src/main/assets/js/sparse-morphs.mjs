import { BufferAttribute } from '../vendor/three/build/three.module.js';

const FLOAT = 5126, UNSIGNED_SHORT = 5123, UNSIGNED_INT = 5125;

// GLTFExporter plugin: write mostly-zero morph target positions as glTF
// sparse accessors (core glTF 2.0, read by GLTFLoader and Blender). Joint
// bend shapes move only the skin around one joint, so dense targets would
// store mostly zeros.
export function sparseMorphs(writer) {
  const dense = writer.processAccessor.bind(writer);
  writer.processAccessor = (attribute, geometry, start, count) => {
    const position = geometry?.attributes.position;
    // The exporter passes each morph target as a relative copy that is not one of the base attributes.
    if (!geometry?.morphAttributes.position?.length || attribute.itemSize !== 3 ||
        !(attribute.array instanceof Float32Array) || attribute.count !== position?.count ||
        (start ?? 0) !== 0 || (count ?? attribute.count) !== attribute.count ||
        Object.values(geometry.attributes).includes(attribute)) return dense(attribute, geometry, start, count);
    const rows = [];
    for (let i = 0; i < attribute.count; i++)
      if (attribute.getX(i) || attribute.getY(i) || attribute.getZ(i)) rows.push(i);
    if (rows.length * 16 >= attribute.count * 12) return dense(attribute, geometry, start, count);
    if (!rows.length) rows.push(0); // glTF needs at least one sparse entry.
    const values = new Float32Array(rows.length * 3), min = [0, 0, 0], max = [0, 0, 0];
    rows.forEach((row, k) => {
      for (let a = 0; a < 3; a++) {
        const value = values[k * 3 + a] = attribute.array[row * 3 + a];
        min[a] = Math.min(min[a], value); max[a] = Math.max(max[a], value);
      }
    });
    const indexType = attribute.count > 65535 ? UNSIGNED_INT : UNSIGNED_SHORT;
    const indices = new BufferAttribute(indexType === UNSIGNED_INT ? new Uint32Array(rows) : new Uint16Array(rows), 1);
    const sparse = {
      count: rows.length,
      indices: { bufferView: writer.processBufferView(indices, indexType, 0, rows.length).id, componentType: indexType },
      values: { bufferView: writer.processBufferView(new BufferAttribute(values, 3), FLOAT, 0, rows.length).id }
    };
    const json = writer.json;
    if (!json.accessors) json.accessors = [];
    return json.accessors.push({ componentType: FLOAT, count: attribute.count, max, min, type: 'VEC3', sparse }) - 1;
  };
  return {};
}

// GLTFExporter plugin: it names the first bone as each skin's root, which is
// wrong when Root is listed last. The field is optional, so leave it out.
export function rootlessSkins(writer) {
  return { afterParse() { for (const skin of writer.json.skins ?? []) delete skin.skeleton; } };
}

// Encoded bytes of each picture, kept until it is painted again. Autosave exports the whole scene, and encoding a
// dozen maps every time would stall a phone. Pictures from a file keep the file's own bytes, so JPEG never degrades.
const encoded = new WeakMap();
const keep = (source, key, blob) => encoded.set(source, { ...(encoded.get(source)?.version === source.version && encoded.get(source)), version: source.version, [key]: blob });
const drawable = image => ['HTMLCanvasElement', 'HTMLImageElement', 'ImageBitmap'].some(k => globalThis[k] && image instanceof globalThis[k]);

// GLTFExporter plugin.
export function keepPictures(writer) {
  const plain = writer.processTextureAsync.bind(writer);
  writer.processTextureAsync = async map => {
    const { image, source, flipY, userData } = map, type = userData.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png', key = type + ':flipY/' + flipY;
    const { cache, json, pending } = writer;
    if (drawable(image) && writer.options.binary && cache.images.get(image)?.[key] === undefined) {
      const definition = { mimeType: type }, kept = encoded.get(source), version = source.version;
      if (!cache.images.has(image)) cache.images.set(image, {});
      cache.images.get(image)[key] = (json.images ??= []).push(definition) - 1;
      pending.push((async () => {
        const blob = kept?.version === version && kept[key] || await encode(image, flipY, type);
        if (source.version === version) keep(source, key, blob);
        definition.bufferView = await writer.processBufferViewImage(blob);
      })());
    }
    return plain(map);
  };
  return {};
}
function encode(image, flipY, type) {
  let canvas = image;
  if (flipY || !image.toBlob) {
    canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (flipY) { context.translate(0, canvas.height); context.scale(1, -1); }
    context.drawImage(image, 0, 0);
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('A texture could not be encoded.')), type));
}

// GLTFLoader plugin.
export function keepFilePictures(parser) {
  return {
    name: 'SCULTA_kept_pictures',
    async afterRoot() {
      for (const [texture, from] of parser.associations) {
        const type = texture.isTexture && texture.userData.mimeType, view = parser.json.images?.[parser.json.textures?.[from?.textures]?.source]?.bufferView;
        if (view !== undefined && ['image/jpeg', 'image/png'].includes(type))
          keep(texture.source, type + ':flipY/' + texture.flipY, new Blob([await parser.getDependency('bufferView', view)], { type }));
      }
    }
  };
}
