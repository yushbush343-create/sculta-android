const FORMAT = 'sculta-project';
const VERSION = 2;
const MAX_NAME_LENGTH = 120;
const MAX_SCRIPT_LENGTH = 1_000_000;
const MAX_SCENE_BASE64_LENGTH = 16 * 1024 * 1024;

function normalizeName(value) {
  if (typeof value !== 'string') throw new TypeError('Project name must be text.');
  const name = value.trim();
  if (!name) throw new TypeError('Project name is required.');
  if (name.length > MAX_NAME_LENGTH) throw new RangeError(`Project name must be ${MAX_NAME_LENGTH} characters or fewer.`);
  return name;
}

function validateScript(value) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('Project script must not be empty.');
  if (value.length > MAX_SCRIPT_LENGTH) throw new RangeError('Project script is limited to 1 MB.');
  return value;
}

function timestamp(value) {
  const result = value ?? new Date().toISOString();
  if (typeof result !== 'string' || !Number.isFinite(Date.parse(result))) {
    throw new TypeError('Project timestamps must be valid ISO date strings.');
  }
  return result;
}

function validateId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new TypeError('Project ID is invalid.');
  }
  return value;
}

function validateSceneSnapshot(value) {
  if (value == null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.format !== 'glb') {
    throw new TypeError('Scene snapshot must use the GLB format.');
  }
  const data = value.data;
  if (typeof data !== 'string' || !data.length || data.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
    throw new TypeError('Scene snapshot data must be valid base64.');
  }
  if (data.length > MAX_SCENE_BASE64_LENGTH) {
    throw new RangeError('Embedded scene snapshot exceeds the 12 MB mobile safety limit.');
  }
  return { format: 'glb', data };
}

export function createProject(input, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Project data is required.');
  const now = timestamp(options.now);
  const id = validateId(options.id ?? `project-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  return {
    format: FORMAT,
    version: VERSION,
    id,
    name: normalizeName(input.name),
    script: validateScript(input.script),
    sceneSnapshot: validateSceneSnapshot(input.sceneSnapshot),
    createdAt: now,
    updatedAt: now
  };
}

export function updateProject(project, changes, options = {}) {
  const current = parseProject(project);
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new TypeError('Project changes are required.');
  }
  return {
    ...current,
    name: normalizeName(changes.name ?? current.name),
    script: validateScript(changes.script ?? current.script),
    sceneSnapshot: Object.prototype.hasOwnProperty.call(changes, 'sceneSnapshot')
      ? validateSceneSnapshot(changes.sceneSnapshot)
      : current.sceneSnapshot,
    updatedAt: timestamp(options.now)
  };
}

export function serializeProject(project) {
  return JSON.stringify(parseProject(project), null, 2);
}

export function parseProject(source) {
  let value = source;
  if (typeof source === 'string') {
    try {
      value = JSON.parse(source);
    } catch {
      throw new TypeError('Invalid Sculta project file.');
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.format !== FORMAT) {
    throw new TypeError('File is not a Sculta project.');
  }
  if (value.version !== 1 && value.version !== VERSION) {
    throw new RangeError(`Unsupported Sculta project version: ${String(value.version)}.`);
  }
  const project = {
    format: FORMAT,
    version: VERSION,
    id: validateId(value.id),
    name: normalizeName(value.name),
    script: validateScript(value.script),
    sceneSnapshot: value.version === 1 ? null : validateSceneSnapshot(value.sceneSnapshot),
    createdAt: timestamp(value.createdAt),
    updatedAt: timestamp(value.updatedAt)
  };
  return project;
}
