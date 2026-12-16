// Keep large buffers in their bounded owners. Only the ordering is shared.
const order = new WeakMap();
let sequence = 0;

export function stamp(entry, previous) {
  order.set(entry, order.get(previous) ?? ++sequence);
  return entry;
}

export function newerThan(entry, boundary) {
  return order.get(entry) > order.get(boundary);
}

export function toolOwners(view) {
  for (const key of ['closedCage','closedPaint']) {
    if (view[key] && !view[key].valid()) view[key] = null;
  }
  return [view.retopo ?? view.closedCage, view.paint ?? view.closedPaint];
}

export function nextAction(view, direction) {
  const undo = direction === 'undo';
  const candidates = [];
  function add(scope, stack, apply) {
    const entry = stack?.at(-1);
    if (entry) candidates.push({scope, apply, time:order.get(entry) ?? 0});
  }
  add('viewport', undo ? view.editHistory : view.editRedoHistory, () => view.undoEdit(direction));
  add('sculpt', undo ? view.sculptUndoHistory : view.sculptRedoHistory,
    () => undo ? view.undoSculptStroke() : view.redoSculptStroke());
  for (const owner of [...toolOwners(view), ...Array.from(view.riggedMeshes?.values() ?? [])]) {
    const history = owner?.history;
    if (history) add(history.scope, history[direction], () => history.apply(direction));
  }
  return candidates.sort((a,b) => undo ? b.time-a.time : a.time-b.time)[0];
}
