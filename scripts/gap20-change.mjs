// Numeric deltas are explicit per operation. A revision counter alone cannot
// establish a successful insert, deletion or restoration.
export function assessChange(ok, before, after, deltas) {
  if (!ok)
    return Object.keys(before).every((k) => before[k] === after[k])
      ? 'rejected unchanged'
      : 'failed with side effects';
  const expected = Object.entries(deltas);
  if (!expected.length) return 'untested';
  return expected.every(([k, delta]) => Number.isFinite(delta) && after[k] - before[k] === delta)
    ? 'verified'
    : 'success without intended change';
}
export async function checkHistory(page) {
  const results = [];
  // This page is an isolated local test profile with a mock Android callback.
  await page.evaluate(() => {
    window.NativeBridge = { completeMcpRequest: (_, json) => (window.auditReply = JSON.parse(json)) };
  });
  const state = () =>
    page.evaluate(() => {
      const v = window.__gap14.view();
      let meshes = 0,
        triangles = 0;
      v.modelRoot.traverse((m) => {
        if (m.isMesh) {
          meshes++;
          triangles += (m.geometry.index || m.geometry.attributes.position).count / 3;
        }
      });
      return { meshes, triangles, history: v.editHistory.length };
    });
  for (const [name, mode, args, delta] of [
    ['sculta_add_shape', 'read', { kind: 'terrain', seed: 5 }, 1],
    ['sculta_add_shape', 'always', { kind: 'terrain', seed: 5 }, 1],
    ['sculta_undo', 'always', {}, -1],
    ['sculta_redo', 'always', {}, 1],
  ]) {
    const before = await state();
    await page.evaluate(
      ({ name, mode, args }) => {
        const s = document.getElementById('mcp-access');
        s.value = mode;
        s.dispatchEvent(new Event('change', { bubbles: true }));
        window.auditReply = null;
        window.__scultaMcpDispatch(name, args, 'audit');
      },
      { name, mode, args },
    );
    await page.waitForFunction(() => window.auditReply !== null);
    const reply = await page.evaluate(() => ({ ok: window.auditReply.ok, error: window.auditReply.error }));
    const after = await state(),
      status = assessChange(reply.ok, before, after, {
        meshes: delta,
        history: delta,
        triangles: 8960 * delta,
      });
    results.push({ name, mode, args, before, after, status });
    if (mode === 'read' && (status !== 'rejected unchanged' || !String(reply.error).includes('read-only')))
      throw Error('Read-only probe failed');
    if (mode === 'always' && status !== 'verified') break;
  }
  return results;
}
