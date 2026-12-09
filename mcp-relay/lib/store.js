const CACHE_TTL_MS = 45_000;
const LOCAL_TTL_MS = 24 * 60 * 60 * 1000;
const localRecords = new Map();
const localSessions = new Map();
const cache = new Map();

function redisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('Upstash REST URL must use HTTPS.');
  return { url, token };
}

export function getStorageBackend() {
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) return 'upstash-redis';
  return process.env.VERCEL ? 'unconfigured' : 'memory-local-only';
}

async function redisCommand(parts) {
  const config = redisConfig();
  if (!config) throw new Error('Persistent storage is not configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in Vercel.');
  const response = await fetch(config.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(parts)
  });
  if (!response.ok) throw new Error(`Upstash returned HTTP ${response.status}.`);
  const payload = await response.json();
  if (payload.error) throw new Error(String(payload.error));
  return payload.result;
}

function redisKey(key) {
  return `sculta:mcp:${key}`;
}

export async function saveTunnel(key, record, ttlSeconds = 86_400) {
  const value = {
    tunnelUrl: record.tunnelUrl,
    token: record.token || '',
    registrationToken: record.registrationToken || '',
    updatedAt: Date.now()
  };
  if (redisConfig()) {
    await redisCommand(['SET', redisKey(key), JSON.stringify(value), 'EX', String(ttlSeconds)]);
  } else {
    if (process.env.VERCEL) throw new Error('Persistent storage is not configured. Add the Upstash environment variables before connecting Sculta.');
    localRecords.set(key, { ...value, expiresAt: Date.now() + (ttlSeconds * 1000) });
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

export async function getTunnel(key, options = {}) {
  const now = Date.now();
  const cached = cache.get(key);
  if (!options.bypassCache && cached && cached.expiresAt > now) return cached.value;

  let value = null;
  if (redisConfig()) {
    const result = await redisCommand(['GET', redisKey(key)]);
    if (typeof result === 'string' && result) {
      try { value = JSON.parse(result); } catch { value = null; }
    }
  } else {
    if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
    const local = localRecords.get(key);
    if (local && local.expiresAt > now) value = local;
    else localRecords.delete(key);
  }

  if (value) cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
  else cache.delete(key);
  return value;
}

export async function deactivateTunnel(key, registrationToken) {
  const existing = await getTunnel(key, { bypassCache: true });
  if (!existing) return false;
  if (!existing.registrationToken || existing.registrationToken !== registrationToken) {
    throw new Error('Registration token does not own this Sculta connect code.');
  }
  await saveTunnel(key, {
    tunnelUrl: null,
    token: '',
    registrationToken
  }, 30 * 24 * 60 * 60);
  return true;
}

export function invalidateCachedTunnel(key) {
  cache.delete(key);
}

export function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Max-Age', '86400');
}

export function getBaseUrl(req) {
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const protocol = req.headers['x-forwarded-proto'] || 'https';
  return `${protocol}://${host}`;
}

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function sessionRedisKey(sessionId) {
  return `sculta:mcp-session:${sessionId}`;
}

export async function saveMcpSession(sessionId, connectCode) {
  if (redisConfig()) {
    await redisCommand(['SET', sessionRedisKey(sessionId), connectCode, 'EX', String(SESSION_TTL_SECONDS)]);
  } else {
    if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
    localSessions.set(sessionId, { connectCode, expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000 });
  }
}

export async function getMcpSession(sessionId) {
  if (!sessionId) return null;
  if (redisConfig()) {
    const value = await redisCommand(['GET', sessionRedisKey(sessionId)]);
    return typeof value === 'string' && value ? value : null;
  }
  if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
  const record = localSessions.get(sessionId);
  if (!record || record.expiresAt <= Date.now()) {
    localSessions.delete(sessionId);
    return null;
  }
  return record.connectCode;
}

export async function deleteMcpSession(sessionId) {
  if (!sessionId) return false;
  if (redisConfig()) return Number(await redisCommand(['DEL', sessionRedisKey(sessionId)])) > 0;
  if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
  return localSessions.delete(sessionId);
}
