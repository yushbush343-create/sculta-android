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

test('accepts a public HTTPS Cloudflare Quick Tunnel address', () => {
  assert.deepEqual(validateTunnelUrl('https://quiet-blue-otter.trycloudflare.com/'), {
    ok: true,
    tunnelUrl: 'https://quiet-blue-otter.trycloudflare.com'
  });
});

test('preserves the MCP route on a Cloudflare Quick Tunnel URL', () => {
  assert.deepEqual(validateTunnelUrl('https://quiet-blue-otter.trycloudflare.com/mcp'), {
    ok: true,
    tunnelUrl: 'https://quiet-blue-otter.trycloudflare.com/mcp'
  });
});

test('preserves the MCP route on the registered tunnel URL', () => {
  assert.deepEqual(validateTunnelUrl('https://sculta-demo.loca.lt/mcp'), {
    ok: true,
    tunnelUrl: 'https://sculta-demo.loca.lt/mcp'
  });
});

test('rejects insecure, private, credentialed, or non-Localtunnel targets', () => {
  for (const url of [
    'http://sculta-demo.loca.lt',
    'https://localhost',
    'https://127.0.0.1',
    'https://example.com',
    'https://user:pass@sculta-demo.loca.lt',
    'https://sculta-demo.loca.lt/path',
    'https://sculta-demo.loca.lt/?x=1',
    'https://quiet-blue-otter.trycloudflare.com.attacker.test'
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

test('accepts a separate URL-safe registration token', async () => {
  const { validateRegistrationToken } = await import('../mcp-relay/lib/core.mjs');
  const token = 'r_'.concat('x'.repeat(64));
  assert.deepEqual(validateRegistrationToken(token), { ok: true, token });
});

test('rejects malformed registration tokens', async () => {
  const { validateRegistrationToken } = await import('../mcp-relay/lib/core.mjs');
  for (const token of ['', 'short', 'x'.repeat(513), 'x'.repeat(40) + '/']) {
    assert.equal(validateRegistrationToken(token).ok, false);
  }
});

test('allows first registration by absence, then requires the exact device owner token', async () => {
  const { registrationTokenMatches } = await import('../mcp-relay/lib/core.mjs');
  assert.equal(registrationTokenMatches('first-secret', 'first-secret'), true);
  assert.equal(registrationTokenMatches('first-secret', 'attacker-secret'), false);
  assert.equal(registrationTokenMatches('first-secret', undefined), false);
  assert.equal(registrationTokenMatches(undefined, 'new-secret'), false);
});
