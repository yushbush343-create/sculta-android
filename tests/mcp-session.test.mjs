import test from 'node:test';
import assert from 'node:assert/strict';
import {
  saveMcpSession,
  getMcpSession,
  deleteMcpSession,
  deactivateTunnel,
  saveTunnel
} from '../mcp-relay/lib/store.js';

test('stores a device pairing by MCP session and removes it on disconnect', async () => {
  const sessionId = 'test-session-' + Math.random().toString(36).slice(2);
  const code = 'sc_' + 'c'.repeat(96);
  await saveMcpSession(sessionId, code);
  assert.equal(await getMcpSession(sessionId), code);
  assert.equal(await deleteMcpSession(sessionId), true);
  assert.equal(await getMcpSession(sessionId), null);
});

test('expires pairing sessions rather than leaving permanent device access', async () => {
  const sessionId = 'expired-session-' + Math.random().toString(36).slice(2);
  await saveMcpSession(sessionId, 'sc_' + 'd'.repeat(96));
  assert.equal(await getMcpSession(sessionId), 'sc_' + 'd'.repeat(96));
  assert.equal(await deleteMcpSession(sessionId), true);
});

test('relay tool session connects to an active Sculta device and disconnects', async () => {
  const { default: handler } = await import('../mcp-relay/api/mcp.js');
  const connectCode = 'sc_' + 'e'.repeat(96);
  const sessionId = 'route-session-' + Math.random().toString(36).slice(2);
  await saveTunnel(connectCode, {
    tunnelUrl: 'https://sculta-test.loca.lt/mcp',
    token: 'test-bearer-token-1234567890',
    registrationToken: 'test-registration-token-1234567890'
  });

  const makeRequest = (rpc, headers = {}) => ({
    method: 'POST',
    url: '/api/mcp',
    headers,
    query: {},
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(rpc));
    }
  });
  const makeResponse = () => ({
    headers: {},
    statusCode: 200,
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    end(body = '') { this.body = String(body); return this; }
  });

  const initRes = makeResponse();
  await handler(makeRequest({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-03-26' }
  }), initRes);
  assert.equal(initRes.statusCode, 200);
  assert.match(JSON.parse(initRes.body).result.instructions, /MAIN TOOLS[^]*sculta_controls[^]*sculta_control_use[^]*sculta_canvas_view/);
  const actualSession = initRes.headers['mcp-session-id'];
  assert.ok(actualSession);

  const listRes = makeResponse();
  await handler(makeRequest({
    jsonrpc: '2.0', id: 2, method: 'tools/list', params: {}
  }, { 'mcp-session-id': actualSession }), listRes);
  const listed = JSON.parse(listRes.body).result.tools.map((tool) => tool.name);
  assert.ok(listed.includes('sculta_connect'));
  assert.ok(listed.includes('sculta_build'));

  const connectRes = makeResponse();
  await handler(makeRequest({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'sculta_connect', arguments: { connectCode } }
  }, { 'mcp-session-id': actualSession }), connectRes);
  assert.equal(JSON.parse(connectRes.body).result.structuredContent.connected, true);
  assert.equal(await getMcpSession(actualSession), connectCode);

  const originalFetch = globalThis.fetch;
  let forwardedRequest;
  globalThis.fetch = async (url, options) => {
    forwardedRequest = { url, options };
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: 5,
      result: { content: [{ type: 'text', text: '{"ready":true}' }], structuredContent: { ready: true } }
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const toolRes = makeResponse();
    await handler(makeRequest({
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'sculta_status', arguments: {} }
    }, { 'mcp-session-id': actualSession }), toolRes);
    assert.equal(toolRes.statusCode, 200);
    assert.equal(JSON.parse(toolRes.body).result.structuredContent.ready, true);
    assert.equal(forwardedRequest.url, 'https://sculta-test.loca.lt/mcp');
    assert.equal(forwardedRequest.options.headers.get('authorization'), 'Bearer test-bearer-token-1234567890');
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Rotation stops the old endpoint. Its paired session cannot reach a new phone code.
  await deactivateTunnel(connectCode, 'test-registration-token-1234567890');
  const nextCode='sc_'+'r'.repeat(96);
  await saveTunnel(nextCode, {mode:'poll',token:'n'.repeat(48),registrationToken:'o'.repeat(48)});
  async function call(name,args={}) {
    const res=makeResponse();
    await handler(makeRequest({
      jsonrpc:'2.0',id:6,method:'tools/call',params:{name,arguments:args}
    },{'mcp-session-id':actualSession}),res);
    return JSON.parse(res.body).result.structuredContent;
  }
  assert.equal((await call('sculta_status')).online,false);
  assert.equal((await call('sculta_connect',{connectCode})).connected,false);
  assert.equal((await call('sculta_connect',{connectCode:nextCode})).online,true);
  assert.equal((await getMcpSession(actualSession,true)).connectCode,nextCode);

  const disconnectRes = makeResponse();
  await handler(makeRequest({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'sculta_disconnect', arguments: {} }
  }, { 'mcp-session-id': actualSession }), disconnectRes);
  assert.equal(JSON.parse(disconnectRes.body).result.structuredContent.connected, false);
  assert.equal(await getMcpSession(actualSession), null);
});

test('relay catalogue stays in sync with the Android tool list', async () => {
  const [{ SCULTA_TOOLS: relayTools }, { SCULTA_TOOLS: appTools }] = await Promise.all([
    import('../mcp-relay/lib/tools.mjs'),
    import('../app/src/main/assets/js/mcp-tools.mjs')
  ]);
  assert.deepEqual(relayTools.map((tool) => tool.name), appTools.map((tool) => tool.name));
});


test('keyed MCP endpoint supports stateless polling without MCP session affinity', async () => {
  const { default: handler } = await import('../mcp-relay/api/mcp/[key].js');
  const {
    claimDeviceJob, resolveDeviceJob
  } = await import('../mcp-relay/lib/store.js');
  const connectCode = 'sc_' + 'f'.repeat(96);
  await saveTunnel(connectCode, {
    mode: 'poll',
    tunnelUrl: null,
    token: 'test-poll-token-1234567890',
    registrationToken: 'test-poll-registration-token-1234567890'
  });

  const makeRequest = (rpc) => ({
    method: 'POST',
    url: `/api/mcp/${connectCode}`,
    headers: {},
    query: { key: connectCode },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(rpc));
    }
  });
  const makeResponse = () => ({
    headers: {},
    statusCode: 200,
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    end(body = '') { this.body = String(body); return this; },
    json(value) { this.body = JSON.stringify(value); return this; }
  });

  const initRes = makeResponse();
  await handler(makeRequest({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-03-26' }
  }), initRes);
  assert.equal(initRes.statusCode, 200);
  assert.equal(initRes.headers['mcp-session-id'], undefined);

  const listRes = makeResponse();
  await handler(makeRequest({
    jsonrpc: '2.0', id: 2, method: 'tools/list', params: {}
  }), listRes);
  const listed = JSON.parse(listRes.body).result.tools.map((tool) => tool.name);
  assert.ok(listed.includes('sculta_status'));
  assert.ok(listed.includes('sculta_build'));
  assert.ok(!listed.includes('sculta_connect'));

  const callRes = makeResponse();
  const callPromise = handler(makeRequest({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'sculta_status', arguments: {} }
  }), callRes);
  let job = null;
  for (let attempt = 0; attempt < 40 && !job; attempt += 1) {
    job = await claimDeviceJob(connectCode);
    if (!job) await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(job, 'the status call should be queued for the phone');
  assert.equal(job.name, 'sculta_status');
  assert.equal(await resolveDeviceJob(connectCode, job.id, {
    ok: true, result: { ready: true, revision: 'test-revision' }
  }), true);

  await callPromise;
  assert.equal(callRes.statusCode, 200);
  assert.deepEqual(
    JSON.parse(callRes.body).result.structuredContent,
    { ready: true, revision: 'test-revision' }
  );
});

test('old pairings cannot follow a private code to another registration', async () => {
  const code = 'sc_'+'x'.repeat(80);
  const id = 'rotation-test';
  const record = { mode:'poll', token:'a'.repeat(48), registrationToken:'b'.repeat(48) };
  await saveTunnel(code, record);
  await saveMcpSession(id,code,record.registrationToken);
  assert.equal(await getMcpSession(id),code);
  await saveTunnel(code,{...record,registrationToken:'c'.repeat(48)});
  assert.equal(await getMcpSession(id),null);
});
