function hasRenderableMesh(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.isMesh || node.isSkinnedMesh) return true;
  return Array.isArray(node.children) && node.children.some(hasRenderableMesh);
}

/**
 * Return a flat, depth-aware list of visible model nodes for the mobile outliner.
 * Empty helpers, cameras, and lights are excluded; parent groups are retained
 * when they contain at least one renderable mesh.
 */
export function collectSceneItems(root) {
  if (!root || typeof root !== 'object') return [];

  const items = [];
  let unnamedMeshIndex = 0;

  function visit(node, depth, path) {
    if (!node || typeof node !== 'object' || node.userData?.componentOverlay) return;
    const isRenderable = Boolean(node.isMesh || node.isSkinnedMesh);
    const containsMesh = isRenderable || (
      Array.isArray(node.children) && node.children.some(hasRenderableMesh)
    );

    if (containsMesh) {
      if (isRenderable && !String(node.name || '').trim()) unnamedMeshIndex += 1;
      const fallback = isRenderable ? `Mesh ${unnamedMeshIndex}` : 'Group';
      const name = String(node.name || '').trim() || fallback;
      const id = String(node.uuid ?? node.id ?? `${path}:${name}`);
      items.push({
        id,
        name,
        depth,
        type: isRenderable ? 'Mesh' : 'Group'
      });
    }

    if (Array.isArray(node.children)) {
      node.children.forEach((child, index) => visit(child, depth + 1, `${path}.${index}`));
    }
  }

  if (Array.isArray(root.children)) {
    root.children.forEach((child, index) => visit(child, 0, String(index)));
  }
  return items;
}

/** Copy binary input into an exact-sized ArrayBuffer accepted by GLTFLoader. */
export function toArrayBuffer(value) {
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }
  throw new TypeError('Model data must be a Uint8Array or ArrayBuffer.');
}
