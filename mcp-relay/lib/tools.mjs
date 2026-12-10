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
    name: 'sculta_undo',
    description: 'Undo the most recent Sculta modeling transaction.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'roblox_upload_glb',
    description: 'Upload a Sculta-exported binary GLB model to Roblox Open Cloud. Requires ROBLOX_OPEN_CLOUD_API_KEY in the relay environment. Returns an operation path to check.',
    inputSchema: {
      type: 'object',
      properties: {
        base64: { type: 'string', minLength: 16, maxLength: 7_000_000 },
        displayName: { type: 'string', minLength: 1, maxLength: 50 },
        description: { type: 'string', maxLength: 1000 },
        creatorUserId: { type: 'string', pattern: '^[0-9]{1,24}$' }
      },
      required: ['base64', 'displayName', 'creatorUserId'],
      additionalProperties: false
    }
  },
  {
    name: 'roblox_check_model_upload',
    description: 'Check a Roblox Open Cloud model upload operation and return its asset ID when processing is complete.',
    inputSchema: {
      type: 'object',
      properties: {
        operationPath: { type: 'string', minLength: 12, maxLength: 128 }
      },
      required: ['operationPath'],
      additionalProperties: false
    }
  }
];
