import { timingSafeEqual } from 'node:crypto';
import { validateKey } from '../lib/core.mjs';
import { getTunnel, claimDeviceJob, resolveDeviceJob, setCorsHeaders } from '../lib/store.js';

export const config = { api: { bodyParser: false } };
const MAX_BODY_BYTES = 8 * 1024 * 1024;

function headerValue(value) {
  return Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : '';
}
function authorized(req, token) {
  const left = Buffer.from(headerValue(req.headers.authorization));
  const right = Buffer.from(`Bearer ${token}`);
  return left.length === right.length && timingSafeEqual(left, right);
}
async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.length;
    if (total > MAX_BODY_BYTES) throw new Error('too-large');
    chunks.push(bytes);
  }
  return chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0);
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Use GET to poll or POST to send a tool result.' });
  }
  const rawKey = Array.isArray(req.query?.key) ? req.query.key[0] : req.query?.key;
  const key = validateKey(rawKey);
  if (!key.ok) return res.status(400).json({ ok: false, error: key.error });

  let record;
  try { record = await getTunnel(key.key, { bypassCache: true }); }
  catch (error) { return res.status(503).json({ ok: false, error: error.message || 'Relay storage is unavailable.' }); }
  if (!record || record.mode !== 'poll' || !record.token) {
    return res.status(409).json({ ok: false, error: 'This Sculta device is not registered for relay polling.' });
  }
  if (!authorized(req, record.token)) return res.status(401).json({ ok: false, error: 'Unauthorized device request.' });

  if (req.method === 'GET') {
    try {
      const job = await claimDeviceJob(key.key);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ ok: true, job });
    } catch (error) {
      return res.status(503).json({ ok: false, error: error.message || 'Could not read the device queue.' });
    }
  }

  let body;
  try { body = JSON.parse((await readBody(req)).toString('utf8')); }
  catch (error) {
    return res.status(error.message === 'too-large' ? 413 : 400).json({ ok: false, error: 'Invalid or oversized device result.' });
  }
  if (!body || typeof body.id !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(body.id) || typeof body.ok !== 'boolean') {
    return res.status(400).json({ ok: false, error: 'A valid job id and boolean result status are required.' });
  }
  if (body.ok && (!body.result || typeof body.result !== 'object' || Array.isArray(body.result))) {
    return res.status(400).json({ ok: false, error: 'Successful tool results must be JSON objects.' });
  }
  try {
    const accepted = await resolveDeviceJob(key.key, body.id, {
      ok: body.ok, result: body.result || {},
      error: typeof body.error === 'string' ? body.error.slice(0, 2000) : '',
      code: typeof body.code === 'string' && /^[A-Z0-9_]{1,48}$/.test(body.code) ? body.code : 'EDITOR_ERROR'
    });
    if (!accepted) return res.status(404).json({ ok: false, error: 'The MCP job expired or was already completed.' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true });
  } catch (error) {
    return res.status(503).json({ ok: false, error: error.message || 'Could not store the device result.' });
  }
}
