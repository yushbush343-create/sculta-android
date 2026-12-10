import { randomUUID } from 'node:crypto';
import { SCULTA_TOOLS } from '../../lib/tools.mjs';
import {
  getTunnel, invalidateCachedTunnel, setCorsHeaders,
  enqueueDeviceJob, takeDeviceJobResult, cancelDeviceJob
} from '../../lib/store.js';
import { validateKey } from '../../lib/core.mjs';
import { runRobloxAssetTool } from '../../lib/roblox-assets.mjs';

export const config = { api: { bodyParser: false } };
const PROTOCOL_VERSION = '2025-03-26';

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

function sendJson(res, status, payload) {
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.end(JSON.stringify(payload));
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolResult(id, message, structuredContent = {}, isError = false) {
  return rpcResult(id, {
    content: [{ type: 'text', text: message }],
    structuredContent,
    isError
  });
}

async function handlePollingRpc(req, res, rpc, connectCode) {
  const method = rpc.method;
  const id = rpc.id;
  const params = rpc.params && typeof rpc.params === 'object' ? rpc.params : {};

  // This keyed endpoint is stateless: the secret device-specific URL identifies
  // the paired phone, so calls do not depend on MCP-Session-Id persistence.
  if (method === 'initialize') {
    return sendJson(res, 200, rpcResult(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'sculta-mcp-relay', version: '0.3.0' }
    }));
  }
  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return res.status(202).end();
  }
  if (method === 'ping') return sendJson(res, 200, rpcResult(id, {}));
  if (method === 'tools/list') return sendJson(res, 200, rpcResult(id, { tools: SCULTA_TOOLS }));

  if (method !== 'tools/call') {
    return sendJson(res, 200, rpcError(id, -32601, `Unsupported MCP method: ${method}`));
  }

  const name = typeof params.name === 'string' ? params.name : '';
  const tool = SCULTA_TOOLS.find((candidate) => candidate.name === name);
  if (!tool) return sendJson(res, 200, rpcError(id, -32601, `Unknown Sculta tool: ${name || '(empty)'}`));

  const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
    ? params.arguments : {};

  if (name === 'roblox_upload_glb' || name === 'roblox_check_model_upload') {
    try {
      const result = await runRobloxAssetTool(name, args);
      return sendJson(res, 200, toolResult(id, JSON.stringify(result), result));
    } catch (error) {
      return sendJson(res, 200, toolResult(
        id,
        error instanceof Error ? error.message : 'Roblox asset operation failed.',
        {},
        true
      ));
    }
  }

  const jobId = randomUUID();
  try {
    await enqueueDeviceJob(connectCode, {
      id: jobId, name, arguments: args, createdAt: Date.now()
    });
    const deadline = Date.now() + 50_000;
    while (Date.now() < deadline) {
      const result = await takeDeviceJobResult(connectCode, jobId);
      if (result) {
        if (!result.ok) {
          return sendJson(res, 200, toolResult(
            id, result.error || 'Sculta tool execution failed.', {}, true
          ));
        }
        const structured = result.result && typeof result.result === 'object' && !Array.isArray(result.result)
          ? result.result : { value: result.result };
        return sendJson(res, 200, toolResult(id, JSON.stringify(structured), structured));
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    await cancelDeviceJob(connectCode, jobId);
    return sendJson(res, 200, toolResult(
      id,
      'Sculta Mobile did not answer within 50 seconds. Keep the app open and its relay connection active, then retry.',
      { connected: true, online: false, timeout: true },
      true
    ));
  } catch (error) {
    await cancelDeviceJob(connectCode, jobId).catch(() => undefined);
    return sendJson(res, 200, toolResult(
      id,
      error instanceof Error ? error.message : 'Could not deliver the tool call to Sculta Mobile.',
      { connected: true, online: false },
      true
    ));
  }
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
  if (!record || !record.token || (record.mode !== 'poll' && !record.tunnelUrl)) {
    return res.status(503).json({
      error: 'Sculta is offline. Open Sculta Mobile and start its relay connection.'
    });
  }

  if (record.mode === 'poll') {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      return res.status(405).json({ error: 'Stateless Sculta MCP accepts POST and OPTIONS.' });
    }
    let rpc;
    try {
      rpc = JSON.parse((body || Buffer.alloc(0)).toString('utf8'));
    } catch {
      return sendJson(res, 400, rpcError(null, -32700, 'Invalid JSON-RPC request.'));
    }
    if (!rpc || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return sendJson(res, 400, rpcError(rpc?.id, -32600, 'Invalid JSON-RPC request.'));
    }
    return handlePollingRpc(req, res, rpc, key.key);
  }

  if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
    return res.status(405).json({ error: 'MCP accepts GET, POST, DELETE, or OPTIONS.' });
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
