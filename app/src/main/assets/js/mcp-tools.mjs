const MAX_SCRIPT_CHARS = 1_000_000;
const MAX_EXPORT_BYTES = 4 * 1024 * 1024;
const FORMATS = new Set(['glb', 'step', '3mf', 'stl', 'obj', 'svg', 'png', 'sculta', 'txt']);

export const SCULTA_TOOLS = [
  {
    name: 'sculta_status',
    description: 'Check whether the local Sculta engine is ready and get the current build revision.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_get_script',
    description: 'Read the script currently open in the Sculta editor.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_set_script',
    description: 'Replace the script in the Sculta editor without building it.',
    inputSchema: {
      type: 'object',
      properties: { script: { type: 'string', minLength: 1, maxLength: MAX_SCRIPT_CHARS } },
      required: ['script'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_build',
    description: 'Strictly evaluate a Sculta-Pipe script and refresh the live 3D viewport.',
    inputSchema: {
      type: 'object',
      properties: { script: { type: 'string', minLength: 1, maxLength: MAX_SCRIPT_CHARS } },
      required: ['script'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_inspect',
    description: 'Inspect the current scene and return its geometry observation and craftsmanship lint report.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_render',
    description: 'Render the current scene as a PNG image and return its base64 bytes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_export',
    description: 'Export the current scene or editor script. Returns the file as base64 bytes.',
    inputSchema: {
      type: 'object',
      properties: { format: { type: 'string', enum: [...FORMATS] } },
      required: ['format'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_material_get',
    description: 'Read physically based material settings from the currently selected mesh in Object mode.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_material_set',
    description: 'Set base color, metallic, roughness, opacity, transparency, or emission on the currently selected mesh.',
    inputSchema: {
      type: 'object',
      properties: {
        color: { type: 'string' },
        metalness: { type: 'number', minimum: 0, maximum: 1 },
        roughness: { type: 'number', minimum: 0, maximum: 1 },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        transparent: { type: 'boolean' },
        emissive: { type: 'string' },
        emissiveIntensity: { type: 'number', minimum: 0, maximum: 8 }
      },
      minProperties: 1,
      additionalProperties: false
    }
  },
  {
    name: 'sculta_material_preset',
    description: 'Apply a Plastic, Metal, Glass, Rubber, or Ceramic material preset to the currently selected mesh.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', enum: ['plastic', 'metal', 'glass', 'rubber', 'ceramic'] } },
      required: ['name'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_undo',
    description: 'Undo the most recent Sculta modeling transaction.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error('Sculta returned an unsupported binary value.');
}

function encodeBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    for (let index = 0; index < chunk.length; index += 1) binary += String.fromCharCode(chunk[index]);
  }
  return btoa(binary);
}

function assertScript(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('A non-empty Sculta script is required.');
  if (value.length > MAX_SCRIPT_CHARS) throw new Error('Sculta scripts are limited to 1 MB.');
  return value;
}

export async function executeScultaTool(name, args = {}, context) {
  if (!context || typeof context !== 'object') throw new Error('Sculta tool context is unavailable.');

  switch (name) {
    case 'sculta_status':
      return context.getStatus();
    case 'sculta_get_script':
      return { script: context.getScript() };
    case 'sculta_set_script': {
      const script = assertScript(args.script);
      return context.setScript(script);
    }
    case 'sculta_build': {
      const script = assertScript(args.script);
      return context.build(script);
    }
    case 'sculta_inspect':
      return context.inspect();
    case 'sculta_render': {
      const bytes = asBytes(await context.render());
      if (bytes.byteLength > MAX_EXPORT_BYTES) throw new Error('PNG preview exceeds the 4 MB MCP response limit.');
      return { mimeType: 'image/png', encoding: 'base64', data: encodeBase64(bytes) };
    }
    case 'sculta_export': {
      const format = String(args.format ?? '').toLowerCase().replace(/^\./, '');
      if (!FORMATS.has(format)) throw new Error(`Unsupported Sculta export format: ${format || '(empty)'}`);
      const bytes = asBytes(await context.export(format));
      if (bytes.byteLength > MAX_EXPORT_BYTES) throw new Error('Export exceeds the 4 MB MCP response limit. Export locally from the app instead.');
      return {
        filename: `sculta-model.${format === 'stp' ? 'step' : format}`,
        mimeType: format === 'png' ? 'image/png' : format === 'svg' ? 'image/svg+xml' : format === 'obj' || format === 'sculta' || format === 'txt' ? 'text/plain' : 'application/octet-stream',
        encoding: 'base64',
        data: encodeBase64(bytes)
      };
    }
    case 'sculta_material_get':
      return context.getMaterial();
    case 'sculta_material_set':
      if (!args || typeof args !== 'object' || !Object.keys(args).length) throw new Error('Provide at least one material property to update.');
      return context.setMaterial(args);
    case 'sculta_material_preset':
      return context.applyMaterialPreset(args.name);
    case 'sculta_undo':
      return context.undo();
    default:
      throw new Error(`Unknown Sculta tool: ${String(name)}`);
  }
}
 },
        metalness: { type: 'number', minimum: 0, maximum: 1 },
        roughness: { type: 'number', minimum: 0, maximum: 1 },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        transparent: { type: 'boolean' },
        emissive: { type: 'string', pattern: '^#[0-9a-fA-F]{6}
    description: 'Undo the most recent Sculta modeling transaction.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error('Sculta returned an unsupported binary value.');
}

function encodeBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    for (let index = 0; index < chunk.length; index += 1) binary += String.fromCharCode(chunk[index]);
  }
  return btoa(binary);
}

function assertScript(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('A non-empty Sculta script is required.');
  if (value.length > MAX_SCRIPT_CHARS) throw new Error('Sculta scripts are limited to 1 MB.');
  return value;
}

export async function executeScultaTool(name, args = {}, context) {
  if (!context || typeof context !== 'object') throw new Error('Sculta tool context is unavailable.');

  switch (name) {
    case 'sculta_status':
      return context.getStatus();
    case 'sculta_get_script':
      return { script: context.getScript() };
    case 'sculta_set_script': {
      const script = assertScript(args.script);
      return context.setScript(script);
    }
    case 'sculta_build': {
      const script = assertScript(args.script);
      return context.build(script);
    }
    case 'sculta_inspect':
      return context.inspect();
    case 'sculta_render': {
      const bytes = asBytes(await context.render());
      if (bytes.byteLength > MAX_EXPORT_BYTES) throw new Error('PNG preview exceeds the 4 MB MCP response limit.');
      return { mimeType: 'image/png', encoding: 'base64', data: encodeBase64(bytes) };
    }
    case 'sculta_export': {
      const format = String(args.format ?? '').toLowerCase().replace(/^\./, '');
      if (!FORMATS.has(format)) throw new Error(`Unsupported Sculta export format: ${format || '(empty)'}`);
      const bytes = asBytes(await context.export(format));
      if (bytes.byteLength > MAX_EXPORT_BYTES) throw new Error('Export exceeds the 4 MB MCP response limit. Export locally from the app instead.');
      return {
        filename: `sculta-model.${format === 'stp' ? 'step' : format}`,
        mimeType: format === 'png' ? 'image/png' : format === 'svg' ? 'image/svg+xml' : format === 'obj' || format === 'sculta' || format === 'txt' ? 'text/plain' : 'application/octet-stream',
        encoding: 'base64',
        data: encodeBase64(bytes)
      };
    }
    case 'sculta_undo':
      return context.undo();
    default:
      throw new Error(`Unknown Sculta tool: ${String(name)}`);
  }
}
 },
        emissiveIntensity: { type: 'number', minimum: 0, maximum: 8 }
      },
      minProperties: 1,
      additionalProperties: false
    }
  },
  {
    name: 'sculta_material_preset',
    description: 'Apply a Plastic, Metal, Glass, Rubber, or Ceramic material preset to the currently selected mesh.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', enum: ['plastic', 'metal', 'glass', 'rubber', 'ceramic'] } },
      required: ['name'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_undo',
    description: 'Undo the most recent Sculta modeling transaction.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error('Sculta returned an unsupported binary value.');
}

function encodeBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    for (let index = 0; index < chunk.length; index += 1) binary += String.fromCharCode(chunk[index]);
  }
  return btoa(binary);
}

function assertScript(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('A non-empty Sculta script is required.');
  if (value.length > MAX_SCRIPT_CHARS) throw new Error('Sculta scripts are limited to 1 MB.');
  return value;
}

export async function executeScultaTool(name, args = {}, context) {
  if (!context || typeof context !== 'object') throw new Error('Sculta tool context is unavailable.');

  switch (name) {
    case 'sculta_status':
      return context.getStatus();
    case 'sculta_get_script':
      return { script: context.getScript() };
    case 'sculta_set_script': {
      const script = assertScript(args.script);
      return context.setScript(script);
    }
    case 'sculta_build': {
      const script = assertScript(args.script);
      return context.build(script);
    }
    case 'sculta_inspect':
      return context.inspect();
    case 'sculta_render': {
      const bytes = asBytes(await context.render());
      if (bytes.byteLength > MAX_EXPORT_BYTES) throw new Error('PNG preview exceeds the 4 MB MCP response limit.');
      return { mimeType: 'image/png', encoding: 'base64', data: encodeBase64(bytes) };
    }
    case 'sculta_export': {
      const format = String(args.format ?? '').toLowerCase().replace(/^\./, '');
      if (!FORMATS.has(format)) throw new Error(`Unsupported Sculta export format: ${format || '(empty)'}`);
      const bytes = asBytes(await context.export(format));
      if (bytes.byteLength > MAX_EXPORT_BYTES) throw new Error('Export exceeds the 4 MB MCP response limit. Export locally from the app instead.');
      return {
        filename: `sculta-model.${format === 'stp' ? 'step' : format}`,
        mimeType: format === 'png' ? 'image/png' : format === 'svg' ? 'image/svg+xml' : format === 'obj' || format === 'sculta' || format === 'txt' ? 'text/plain' : 'application/octet-stream',
        encoding: 'base64',
        data: encodeBase64(bytes)
      };
    }
    case 'sculta_undo':
      return context.undo();
    default:
      throw new Error(`Unknown Sculta tool: ${String(name)}`);
  }
}
