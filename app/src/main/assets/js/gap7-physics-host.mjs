// Coordinator-owned bridge mounting Gap 7 Physics & Simulation panel and routing MCP tools.
// Keeps shared-file edits to app.mjs, index.html, and mcp-editor.mjs minimal.

import { createPhysicsScene, snapshotScene, restoreScene } from './physics-contract.mjs';
import { registerPhysicsPanel, PHYSICS_MCP_TOOLS } from './physics-panel.mjs';

const ALL_GAP7_TOOLS = new Map(PHYSICS_MCP_TOOLS.map((t) => [t.name, t]));
export const GAP7_MCP_TOOL_NAMES = Object.freeze([...ALL_GAP7_TOOLS.keys()]);

function createStarterScene() {
  return createPhysicsScene({
    seed: 1337,
    qualityProfile: 'balanced',
    bodies: [
      { id: 'ground', mode: 'static', shape: 'box', size: [10, 0.5, 10], position: [0, -0.25, 0], mass: 1 },
      { id: 'crate_1', mode: 'dynamic', shape: 'box', size: [0.5, 0.5, 0.5], position: [0, 1.5, 0], mass: 2 }
    ]
  });
}

let activeCtx = null;

function buildHost(getViewport, onChanged, rootEl) {
  let scene = createStarterScene();
  const undoStack = [];
  const redoStack = [];
  let running = false;
  let stepCount = 0;

  const host = {
    root: rootEl,
    get viewport() { return typeof getViewport === 'function' ? getViewport() : null; },
    getScene: () => scene,
    setScene: (nextScene) => {
      undoStack.push(snapshotScene(scene));
      if (undoStack.length > 64) undoStack.shift();
      redoStack.length = 0;
      scene = restoreScene(nextScene);
      if (typeof onChanged === 'function') onChanged();
    },
    undo: () => {
      if (!undoStack.length) return { ok: false, message: 'Nothing to undo' };
      redoStack.push(snapshotScene(scene));
      scene = undoStack.pop();
      if (typeof onChanged === 'function') onChanged();
      return { ok: true, scene };
    },
    redo: () => {
      if (!redoStack.length) return { ok: false, message: 'Nothing to redo' };
      undoStack.push(snapshotScene(scene));
      scene = redoStack.pop();
      if (typeof onChanged === 'function') onChanged();
      return { ok: true, scene };
    },
    play: () => { running = true; return { running, stepCount }; },
    pause: () => { running = false; return { running, stepCount }; },
    step: () => { stepCount += 1; return { running, stepCount, dt: scene.fixedDt }; },
    reset: () => { running = false; stepCount = 0; return { running, stepCount }; }
  };
  return host;
}

export function bindGap7PhysicsPanel(getViewport, onChanged) {
  const panel = document.getElementById('gap7-physics-panel');
  const root = document.getElementById('gap7-physics-root');
  if (!panel || !root) return null;
  const host = buildHost(getViewport, onChanged, root);
  activeCtx = host;
  const handle = registerPhysicsPanel(host);
  return { host, dispose: () => handle?.dispose?.() };
}

export function runGap7McpTool(name, args = {}) {
  const tool = ALL_GAP7_TOOLS.get(name);
  if (!tool) throw new Error(`Unknown Gap 7 tool: ${name}`);
  const ctx = activeCtx ?? buildHost(() => null, null, null);
  return tool.handler(ctx, args);
}
