import { validateKey } from '../../lib/core.mjs';
import { getTunnel, invalidateCachedTunnel, setCorsHeaders } from '../../lib/store.js';

export const config = { api: { bodyParser: false } };

async function readRawBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return undefined;
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.length;
    if (total > 8 * 1024 * 1024) throw new Error('MCP request exceeds the 8 MB relay limit.');
    chunks.push(bytes);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function headerValue(value) {
  if (Array.isArray(value)) return value.join(', ');
  return typeof value === 'string' ? value : '';
}

function upstreamHeaders(req, record) {
  const headers = new Headers();
  headers.set('bypass-tunnel-reminder', 'true');
  for (const name of ['content-type', 'accept', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']) {
    const value = headerValue(req.headers[name]);
    if (value) headers.set(name, value);
  }
  headers.set('authorization', `Bearer ${record.token}`);
  return headers;
}

function upstreamUrl(tunnelUrl, req) {
  const target = new URL(tunnelUrl);
  const incoming = new URL(req.url || '/', 'https://relay.invalid');
  for (const [key, value] of incoming.searchParams.entries()) {
    if (key !== 'key') target.searchParams.append(key, value);
  }
  return target.toString();
}

async function forward(req, record, body, signal) {
  return fetch(upstreamUrl(record.tunnelUrl, req), {
    method: req.method,
    headers: upstreamHeaders(req, record),
    body,
    redirect: 'manual',
    signal
  });
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
    return res.status(405).json({ error: 'MCP accepts GET, POST, DELETE, or OPTIONS.' });
  }

  const rawKey = Array.isArray(req.query?.key) ? req.query.key[0] : req.query?.key;
  const key = validateKey(rawKey);
  if (!key.ok) return res.status(400).json({ error: key.error });

  let body;
  try {
    body = await readRawBody(req);
  } catch (error) {
    return res.status(413).json({ error: error.message || 'Request body is too large.' });
  }

  let record;
  try {
    record = await getTunnel(key.key);
  } catch (error) {
    return res.status(503).json({ error: error.message || 'Relay storage is unavailable.' });
  }
  if (!record || !record.tunnelUrl || !record.token) {
    return res.status(503).json({
      error: 'Sculta is offline. Open Sculta Mobile and start its MCP tunnel.'
    });
  }

  const controller = new AbortController();
  const closeHandler = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', closeHandler);

  try {
    let response;
    try {
      response = await forward(req, record, body, controller.signal);
    } catch (firstError) {
      invalidateCachedTunnel(key.key);
      const latest = await getTunnel(key.key, { bypassCache: true }).catch(() => null);
      if (!latest || (latest.tunnelUrl === record.tunnelUrl && latest.token === record.token)) throw firstError;
      record = latest;
      response = await forward(req, record, body, controller.signal);
    }

    if ([502, 503, 504].includes(response.status) && !controller.signal.aborted) {
      invalidateCachedTunnel(key.key);
      const latest = await getTunnel(key.key, { bypassCache: true }).catch(() => null);
      if (latest && (latest.tunnelUrl !== record.tunnelUrl || latest.token !== record.token)) {
        if (response.body) await response.body.cancel().catch(() => undefined);
        record = latest;
        response = await forward(req, record, body, controller.signal);
      }
    }

    for (const name of ['content-type', 'cache-control', 'mcp-session-id', 'mcp-protocol-version', 'www-authenticate', 'allow']) {
      const value = response.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
    }

    res.status(response.status);
    res.flushHeaders?.();
    if (!response.body) return res.end();

    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value?.byteLength) res.write(Buffer.from(value));
    }
    return res.end();
  } catch (error) {
    if (controller.signal.aborted && res.writableEnded) return;
    const message = error instanceof Error ? error.message : 'The Sculta phone tunnel is unreachable.';
    if (!res.headersSent) return res.status(503).json({ error: `Could not reach Sculta Mobile: ${message}` });
    return res.end();
  } finally {
    res.off('close', closeHandler);
  }
}
