import { randomUUID } from 'node:crypto';
import { SCULTA_TOOLS } from '../lib/tools.mjs';
import { validateKey } from '../lib/core.mjs';
import { runRobloxAssetTool } from '../lib/roblox-assets.mjs';
import {
  getMcpSession, getTunnel, saveMcpSession, deleteMcpSession, setCorsHeaders,
  enqueueDeviceJob, takeDeviceJobResult, cancelDeviceJob
} from '../lib/store.js';

export const config = { api: { bodyParser: false } };

const PROTOCOL_VERSION = '2025-03-26';
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const CONNECT_TOOL = {
  name: 'sculta_connect',
  description: 'Pair this ChatGPT MCP session with your Sculta Mobile device. Enter the Connect Code displayed in Sculta Mobile. You only need to do this once per MCP session.',
  inputSchema: {
    type: 'object',
    properties: {
      connectCode: { type: 'string', minLength: 32, maxLength: 128 }
    },
    required: ['connectCode'],
    additionalProperties: false
  }
};
const DISCONNECT_TOOL = {
  name: 'sculta_disconnect',
  description: 'Disconnect this ChatGPT MCP session from the paired Sculta Mobile device.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false }
};

async function readRequestBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.length;
    if (total > MAX_BODY_BYTES) throw new Error('MCP request exceeds the 8 MB limit.');
    chunks.push(bytes);
  }
  return chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0);
}

function sendJson(res, status, payload) {
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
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

function getHeader(req, name) {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join(', ') : value || '';
}

async function handleToolCall(req, res, rpc, sessionId) {
  const params = rpc.params && typeof rpc.params === 'object' ? rpc.params : {};
  const toolName = typeof params.name === 'string' ? params.name : '';
  const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
    ? params.arguments : {};

  if (toolName === 'sculta_connect') {
    const key = validateKey(args.connectCode);
    if (!key.ok) return sendJson(res, 200, toolResult(rpc.id, key.error, { connected: false }, true));
    const record = await getTunnel(key.key, { bypassCache: true });
    if (!record || (!record.tunnelUrl && record.mode !== 'poll') || !record.token) {
      return sendJson(res, 200, toolResult(
        rpc.id,
        'Sculta Mobile is offline. Open the app and start its relay connection, then try pairing again.',
        { connected: false, online: false },
        true
      ));
    }
    await saveMcpSession(sessionId, key.key);
    return sendJson(res, 200, toolResult(
      rpc.id,
      'Connected to Sculta Mobile. Sculta tools are now available in this ChatGPT session.',
      { connected: true, online: true, device: 'Sculta Mobile' }
    ));
  }

  if (toolName === 'sculta_disconnect') {
    await deleteMcpSession(sessionId);
    return sendJson(res, 200, toolResult(
      rpc.id,
      'This ChatGPT session has been disconnected from Sculta Mobile.',
      { connected: false }
    ));
  }

  const connectCode = await getMcpSession(sessionId);
  if (!connectCode) {
    return sendJson(res, 200, toolResult(
      rpc.id,
      'This ChatGPT session is not paired. Call sculta_connect with the Connect Code shown in Sculta Mobile first.',
      { connected: false },
      true
    ));
  }

  if (toolName === 'roblox_upload_glb' || toolName === 'roblox_check_model_upload') {
    try {
      const result = await runRobloxAssetTool(toolName, args);
      return sendJson(res, 200, toolResult(rpc.id, JSON.stringify(result), result));
    } catch (error) {
      return sendJson(res, 200, toolResult(
        rpc.id,
        error instanceof Error ? error.message : 'Roblox asset operation failed.',
        {},
        true
      ));
    }
  }

  const record = await getTunnel(connectCode);
  if (!record || (!record.tunnelUrl && record.mode !== 'poll') || !record.token) {
    return sendJson(res, 200, toolResult(
      rpc.id,
      'Sculta Mobile is currently offline. Open Sculta Mobile and start its relay connection.',
      { connected: true, online: false },
      true
    ));
  }

  if (record.mode === 'poll') {
    const jobId = randomUUID();
    try {
      await enqueueDeviceJob(connectCode, { id: jobId, name: toolName, arguments: args, createdAt: Date.now() });
      const deadline = Date.now() + 50_000;
      while (Date.now() < deadline) {
        const result = await takeDeviceJobResult(connectCode, jobId);
        if (result) {
          if (!result.ok) return sendJson(res, 200, toolResult(
            rpc.id, result.error || 'Sculta tool execution failed.', {}, true
          ));
          const structured = result.result && typeof result.result === 'object' && !Array.isArray(result.result)
            ? result.result : { value: result.result };
          return sendJson(res, 200, toolResult(rpc.id, JSON.stringify(structured), structured));
        }
        await new Promise(resolve => setTimeout(resolve, 350));
      }
      await cancelDeviceJob(connectCode, jobId);
      return sendJson(res, 200, toolResult(
        rpc.id,
        'Sculta Mobile did not answer within 50 seconds. Keep the app open and its relay connection active, then retry.',
        { connected: true, online: false, timeout: true },
        true
      ));
    } catch (error) {
      await cancelDeviceJob(connectCode, jobId).catch(() => undefined);
      return sendJson(res, 200, toolResult(
        rpc.id, error instanceof Error ? error.message : 'Could not deliver the tool call to Sculta Mobile.',
        { connected: true, online: false }, true
      ));
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);
  try {
    const headers = new Headers({
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      'Authorization': `Bearer ${record.token}`,
      'bypass-tunnel-reminder': 'true'
    });
    const protocolVersion = getHeader(req, 'mcp-protocol-version');
    if (protocolVersion) headers.set('MCP-Protocol-Version', protocolVersion);

    const upstream = await fetch(record.tunnelUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(rpc),
      redirect: 'manual',
      signal: controller.signal
    });
    const body = await upstream.text();
    const contentType = upstream.headers.get('content-type');
    res.status(upstream.status);
    res.setHeader('Content-Type', contentType || 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.end(body);
  } catch (error) {
    return sendJson(res, 200, toolResult(
      rpc.id,
      `Could not reach Sculta Mobile: ${error instanceof Error ? error.message : 'Tunnel request failed.'}`,
      { connected: true, online: false },
      true
    ));
  } finally {
    clearTimeout(timeout);
  }
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return sendJson(res, 405, rpcError(null, -32600, 'Sculta MCP accepts POST and OPTIONS.'));
  }

  let raw;
  let rpc;
  try {
    raw = await readRequestBody(req);
    rpc = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    const status = error instanceof Error && error.message.includes('8 MB') ? 413 : 400;
    return sendJson(res, status, rpcError(null, -32700, 'Invalid or oversized JSON-RPC request.'));
  }

  if (!rpc || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
    return sendJson(res, 400, rpcError(rpc?.id, -32600, 'Invalid JSON-RPC request.'));
  }

  const method = rpc.method;
  const params = rpc.params && typeof rpc.params === 'object' ? rpc.params : {};
  const requestId = rpc.id;
  const incomingSession = getHeader(req, 'mcp-session-id');
  let sessionId = incomingSession;

  if (method === 'initialize') {
    sessionId = randomUUID();
    res.setHeader('Mcp-Session-Id', sessionId);
    res.setHeader('MCP-Protocol-Version', PROTOCOL_VERSION);
    return sendJson(res, 200, rpcResult(requestId, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'sculta-mcp-relay', version: '0.2.0' }
    }));
  }

  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return res.status(202).end();
  }

  if (method === 'ping') return sendJson(res, 200, rpcResult(requestId, {}));

  if (method === 'tools/list') {
    return sendJson(res, 200, rpcResult(requestId, {
      tools: [CONNECT_TOOL, DISCONNECT_TOOL, ...SCULTA_TOOLS]
    }));
  }

  if (method === 'tools/call') {
    if (!sessionId) return sendJson(res, 200, rpcError(requestId, -32001, 'Missing MCP session. Reconnect the Sculta MCP plugin.'));
    try {
      return await handleToolCall(req, res, rpc, sessionId);
    } catch (error) {
      return sendJson(res, 200, toolResult(
        requestId,
        error instanceof Error ? error.message : 'Sculta MCP relay failed.',
        {},
        true
      ));
    }
  }

  if (!requestId) return res.status(202).end();
  return sendJson(res, 200, rpcError(requestId, -32601, `Unsupported MCP method: ${method}`));
}
