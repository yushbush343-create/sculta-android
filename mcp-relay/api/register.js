import {
  registrationTokenMatches,
  validateKey,
  validateRegistrationToken,
  validateTunnelUrl
} from '../lib/core.mjs';
import {
  deactivateTunnel,
  getTunnel,
  getBaseUrl,
  getStorageBackend,
  saveTunnel,
  setCorsHeaders
} from '../lib/store.js';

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

    const registration = validateRegistrationToken(body.registrationToken);
    if (!registration.ok) return res.status(400).json({ ok: false, error: registration.error });

    const mode = body.mode === 'poll' ? 'poll' : 'tunnel';
    const tunnel = mode === 'poll' ? { ok: true, tunnelUrl: null } : validateTunnelUrl(body.tunnelUrl);
    if (!tunnel.ok) return res.status(400).json({ ok: false, error: tunnel.error });

    if (typeof body.token !== 'string' || body.token.length < 16 || body.token.length > 512) {
      return res.status(400).json({ ok: false, error: 'A 16–512 character tunnel token is required.' });
    }

    try {
      const existing = await getTunnel(key.key, { bypassCache: true });
      if (existing && !registrationTokenMatches(existing.registrationToken, registration.token)) {
        return res.status(403).json({
          ok: false,
          error: 'This connect code is already registered to another device owner.'
        });
      }

      await saveTunnel(key.key, {
        mode,
        tunnelUrl: tunnel.tunnelUrl,
        token: body.token,
        registrationToken: registration.token
      });

      const base = getBaseUrl(req);
      return res.status(200).json({
        ok: true,
        permanentMcpUrl: `${base}/api/mcp`,
        storage: getStorageBackend(),
        mode,
        ttlSeconds: 86_400
      });
    } catch (error) {
      return res.status(503).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Could not save the tunnel registration.'
      });
    }
  }

  if (req.method === 'DELETE') {
    const body = parseBody(req);
    const queryKey = Array.isArray(req.query?.key) ? req.query.key[0] : req.query?.key;
    const key = validateKey(body.key ?? queryKey);
    if (!key.ok) return res.status(400).json({ ok: false, error: key.error });

    const registration = validateRegistrationToken(body.registrationToken);
    if (!registration.ok) return res.status(400).json({ ok: false, error: registration.error });

    try {
      const deleted = await deactivateTunnel(key.key, registration.token);
      return res.status(200).json({ ok: true, deleted });
    } catch (error) {
      const status = error instanceof Error && error.message.includes('does not own') ? 403 : 503;
      return res.status(status).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Could not unregister the tunnel.'
      });
    }
  }

  res.setHeader('Allow', 'POST, DELETE, OPTIONS');
  return res.status(405).json({ ok: false, error: 'Use POST to register or DELETE to unregister.' });
}
