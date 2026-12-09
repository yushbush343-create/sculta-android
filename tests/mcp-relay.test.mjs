import test from 'node:test';
import assert from 'node:assert/strict';
import { validateKey, validateTunnelUrl, permanentMcpUrl } from '../mcp-relay/lib/core.mjs';

test('accepts a URL-safe persistent connect key', () => {
  const key = `sc_${'a'.repeat(96)}`;
  assert.deepEqual(validateKey(key), { ok: true, key });
});

test('rejects malformed or short connect keys', () => {
  for (const key of ['', 'short', 'a'.repeat(32) + '/', 'a'.repeat(129)]) {
    assert.equal(validateKey(key).ok, false, String(key));
  }
});

test('accepts a public HTTPS Localtunnel address and normalizes its trailing slash', () => {
  assert.deepEqual(validateTunnelUrl('https://sculta-demo.loca.lt/'), {
    ok: true,
    tunnelUrl: 'https://sculta-demo.loca.lt'
  });
});

test('preserves the MCP route on the registered tunnel URL', () => {\n  assert.deepEqual(validateTunnelUrl('https://sculta-demo.loca.lt/mcp'), {\n    ok: true,\n    tunnelUrl: 'https://sculta-demo.loca.lt/mcp'\n  });\n});\n\ntest('rejects insecure, private, credentialed, or non-Localtunnel targets', () => {
  for (const url of [
    'http://sculta-demo.loca.lt',
    'https://localhost',
    'https://127.0.0.1',
    'https://example.com',
    'https://user:pass@sculta-demo.loca.lt',
    'https://sculta-demo.loca.lt/path',
    'https://sculta-demo.loca.lt/?x=1'
  ]) {
    assert.equal(validateTunnelUrl(url).ok, false, url);
  }
});

test('builds a stable MCP URL from a relay base and persistent key', () => {
  assert.equal(
    permanentMcpUrl('https://sculta-mcp.vercel.app/', 'sc_' + 'b'.repeat(96)),
    'https://sculta-mcp.vercel.app/api/mcp/sc_' + 'b'.repeat(96)
  );
});
