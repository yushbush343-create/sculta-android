// Structural validation also permits an incomplete graph while connecting sockets.
export function graphDraft(data) {
  if (data == null) return {};
  const bad = () => {throw Error('Invalid animation graph draft.');};
  if (data.version !== 1 || !Array.isArray(data.nodes) || !data.nodes.length ||
      data.nodes.length > 32 || typeof data.name !== 'string' || data.name.length > 64 ||
      !Number.isFinite(data.duration) || data.duration <= 0 || data.duration > 3600 ||
      data.fps !== 30 || JSON.stringify(data).length > 32768) bad();
  const ids = new Set();
  for (const node of data.nodes) {
    if (!node || typeof node.id !== 'string' || !/^[a-z]\d*$/.test(node.id) || ids.has(node.id) ||
        !['clip','blend','additive','transition','machine'].includes(node.type) ||
        ![node.x,node.y].every(n=>Number.isFinite(n)&&n>=0&&n<=4096) ||
        (node.type==='clip' && (!Number.isInteger(node.clip)||node.clip<0)) ||
        (node.group!=null && typeof node.group!=='string')) bad();
    if (node.type!=='clip') {
      if (typeof node.a!=='string'||typeof node.b!=='string') bad();
      if (node.type==='machine' && (!Number.isFinite(node.exit)||!Number.isFinite(node.stop))) bad();
      if (node.type==='transition'||node.type==='machine') {
        if (!Number.isFinite(node.start)||!Number.isFinite(node.duration)) bad();
      } else if (!Number.isFinite(node.weight)) bad();
    }
    ids.add(node.id);
  }
  if (!ids.has(data.output)) bad();
  for (const node of data.nodes) for (const socket of ['a','b'])
    if(node[socket]!=null&&!ids.has(node[socket])) bad();
  return {graphDraft:structuredClone(data)};
}
