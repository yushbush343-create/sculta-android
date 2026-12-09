import { registrationTokenMatches, validateKey, validateRegistrationToken, validateTunnelUrl } from '../lib/core.mjs';
import { deactivateTunnel, getTunnel, getBaseUrl, getStorageBackend, saveTunnel, setCorsHeaders } from '../lib/store.js';

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'POST') {
    const body = parseBody(req);
    const key = validateKey(body.key);
    if (!key.ok) return res.status(400).json({ ok: false, error: key.error });

    const registration = validateRegistrationToken(body.registrationToken);\n    if (!registration.ok) return res.status(400).json({ ok: false, error: registration.error });\n\n    const tunnel = validateTunnelUrl(body.tunnelUrl);
    if (!tunnel.ok) return res.status(400).json({ ok: false, error: tunnel.error });

    if (typeof body.token !== 'string' || body.token.length < 16 || body.token.length > 512) {
      return res.status(400).json({ ok: false, error: 'A 16–512 character tunnel token is required.' });
    }

    try {
      await saveTunnel(key.key, {
        tunnelUrl: tunnel.tunnelUrl,
        token: body.token
      });
    } catch (error) {
      return res.status(503).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Could not save the tunnel registration.'
      });
    }

    const base = getBaseUrl(req);
    return res.status(200).json({
      ok: true,
      permanentMcpUrl: `${base}/api/mcp/${key.key}`,
      storage: getStorageBackend(),
      ttlSeconds: 86_400
    });
  }

  if (req.method === 'DELETE') {
    const body = parseBody(req);
    const queryKey = Array.isArray(req.query?.key) ? req.query.key[0] : req.query?.key;
    const key = validateKey(body.key ?? queryKey);
    if (!key.ok) return res.status(400).json({ ok: false, error: key.error });
    try {
      const deleted = await deleteTunnel(key.key);
      return res.status(200).json({ ok: true, deleted });
    } catch (error) {
      return res.status(503).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Could not unregister the tunnel.'
      });
    }
  }

  res.setHeader('Allow', 'POST, DELETE, OPTIONS');
  return res.status(405).json({ ok: false, error: 'Use POST to register or DELETE to unregister.' });
}
