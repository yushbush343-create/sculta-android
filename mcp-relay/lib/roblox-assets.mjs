const ROBLOX_ASSETS_URL = 'https://apis.roblox.com/assets/v1';

export function decodeGlbBase64(value) {
  const maxBytes = 20 * 1024 * 1024;
  const maxBase64Chars = Math.ceil(maxBytes / 3) * 4;
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('GLB data must be valid standard base64.');
  }
  if (value.length > maxBase64Chars) {
    throw new Error('Roblox Open Cloud accepts model uploads up to 20 MB.');
  }
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  if (value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value) ||
      value.slice(0, value.length - padding).includes('=')) {
    throw new Error('GLB data must be valid standard base64.');
  }

  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > maxBytes) {
    throw new Error('Roblox Open Cloud accepts model uploads up to 20 MB.');
  }
  if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error('The uploaded file is not a binary glTF (GLB) model.');
  }
  if (bytes.readUInt32LE(4) !== 2) {
    throw new Error('Only binary glTF version 2 models are supported.');
  }
  if (bytes.readUInt32LE(8) !== bytes.length) {
    throw new Error('GLB header length does not match the uploaded file length.');
  }
  return bytes;
}

function requireApiKey(apiKey) {
  if (typeof apiKey !== 'string' || apiKey.length < 16 || apiKey.length > 512) {
    throw new Error('Roblox upload is not configured. Add ROBLOX_OPEN_CLOUD_API_KEY to the Vercel project.');
  }
  return apiKey;
}

export async function createRobloxModelUpload({
  base64, displayName, description = '', creatorUserId, apiKey, fetchImpl = fetch
}) {
  const bytes = decodeGlbBase64(base64);
  const key = requireApiKey(apiKey);
  if (typeof displayName !== 'string' || !displayName.trim() || displayName.length > 50) {
    throw new Error('Model displayName must be between 1 and 50 characters.');
  }
  if (typeof description !== 'string' || description.length > 1000) {
    throw new Error('Model description must be 1000 characters or fewer.');
  }
  if (typeof creatorUserId !== 'string' || !/^\d{1,24}$/.test(creatorUserId)) {
    throw new Error('creatorUserId must be a numeric Roblox user ID.');
  }

  const metadata = {
    assetType: 'Model',
    displayName: displayName.trim(),
    description,
    creationContext: { creator: { userId: creatorUserId } }
  };
  const form = new FormData();
  form.set('request', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.set('fileContent', new Blob([bytes], { type: 'model/gltf-binary' }), 'model.glb');

  const response = await fetchImpl(`${ROBLOX_ASSETS_URL}/assets`, {
    method: 'POST',
    headers: { 'x-api-key': key },
    body: form
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof payload.message === 'string' ? payload.message : `HTTP ${response.status}`;
    throw new Error(`Roblox rejected the model upload: ${detail.slice(0, 500)}`);
  }
  if (typeof payload.path !== 'string' || !/^operations\/[A-Za-z0-9_-]+$/.test(payload.path)) {
    throw new Error('Roblox accepted the request but returned an invalid operation path.');
  }
  return { operationPath: payload.path, fileSizeBytes: bytes.length, displayName: metadata.displayName };
}

export async function getRobloxModelUpload({ operationPath, apiKey, fetchImpl = fetch }) {
  const key = requireApiKey(apiKey);
  if (typeof operationPath !== 'string' || !/^operations\/[A-Za-z0-9_-]+$/.test(operationPath)) {
    throw new Error('Invalid Roblox operation path.');
  }
  const response = await fetchImpl(`${ROBLOX_ASSETS_URL}/${operationPath}`, {
    method: 'GET',
    headers: { 'x-api-key': key }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof payload.message === 'string' ? payload.message : `HTTP ${response.status}`;
    throw new Error(`Could not check Roblox upload: ${detail.slice(0, 500)}`);
  }
  const assetId = payload.response?.assetId;
  return {
    done: payload.done === true,
    assetId: assetId == null ? null : String(assetId),
    displayName: payload.response?.displayName ?? null,
    moderationState: payload.response?.moderationResult?.moderationState ?? null,
    error: payload.error?.message ?? null
  };
}

export async function runRobloxAssetTool(name, args, env = process.env) {
  if (name === 'roblox_upload_glb') {
    return createRobloxModelUpload({
      ...args,
      apiKey: env.ROBLOX_OPEN_CLOUD_API_KEY
    });
  }
  if (name === 'roblox_check_model_upload') {
    return getRobloxModelUpload({
      operationPath: args.operationPath,
      apiKey: env.ROBLOX_OPEN_CLOUD_API_KEY
    });
  }
  throw new Error(`Unknown Roblox asset tool: ${name}`);
}
