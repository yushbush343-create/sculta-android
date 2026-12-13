const scriptSchema = {
  type: 'string',
  minLength: 1,
  maxLength: 1_000_000
};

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
      properties: { script: scriptSchema },
      required: ['script'],
      additionalProperties: false
    }
  },
  {
    name: 'sculta_build',
    description: 'Strictly evaluate a Sculta-Pipe script and refresh the four-view model preview.',
    inputSchema: {
      type: 'object',
      properties: { script: scriptSchema },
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
      properties: {
        format: { type: 'string', enum: ['glb', 'step', '3mf', 'stl', 'obj', 'svg', 'png', 'sculta', 'txt'] }
      },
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
    description: 'Undo the latest supported editor action, or the previous script transaction on an unedited scene.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'sculta_redo',
    description: 'Redo the next available viewport edit in the current session.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];
