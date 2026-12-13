import { createHash } from 'node:crypto';
const CACHE_TTL_MS = 45_000;
const LOCAL_TTL_MS = 24 * 60 * 60 * 1000;
const localRecords = new Map();
const localSessions = new Map();
const localDeviceQueues = new Map();
const localDevicePending = new Map();
const localDeviceResults = new Map();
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
    mode: record.mode || 'tunnel',
    tunnelUrl: record.tunnelUrl || null,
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

function deviceQueueKey(key) { return `sculta:mcp-device-queue:${key}`; }
function devicePendingKey(key, id) { return `sculta:mcp-device-pending:${key}:${id}`; }
function deviceResultKey(key, id) { return `sculta:mcp-device-result:${key}:${id}`; }

export async function enqueueDeviceJob(key, job) {
  if (redisConfig()) {
    await redisCommand(['SET', devicePendingKey(key, job.id), '1', 'EX', '75']);
    try {
      await redisCommand(['LPUSH', deviceQueueKey(key), JSON.stringify(job)]);
      await redisCommand(['LTRIM', deviceQueueKey(key), '0', '49']);
      await redisCommand(['EXPIRE', deviceQueueKey(key), '86400']);
    } catch (error) {
      await redisCommand(['DEL', devicePendingKey(key, job.id)]).catch(() => undefined);
      throw error;
    }
    return;
  }
  if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
  const queue = localDeviceQueues.get(key) || [];
  if (queue.length >= 50) throw new Error('Sculta device queue is full.');
  queue.push(job);
  localDeviceQueues.set(key, queue);
  localDevicePending.set(devicePendingKey(key, job.id), true);
}

export async function claimDeviceJob(key) {
  if (redisConfig()) {
    const raw = await redisCommand(['RPOP', deviceQueueKey(key)]);
    if (typeof raw !== 'string' || !raw) return null;
    try {
      const job = JSON.parse(raw);
      if (!job || typeof job.id !== 'string') return null;
      const pending = await redisCommand(['GET', devicePendingKey(key, job.id)]);
      return pending ? job : null;
    } catch { return null; }
  }
  if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
  const queue = localDeviceQueues.get(key) || [];
  const job = queue.shift() || null;
  if (queue.length) localDeviceQueues.set(key, queue);
  else localDeviceQueues.delete(key);
  if (!job || !localDevicePending.has(devicePendingKey(key, job.id))) return null;
  return job;
}

export async function resolveDeviceJob(key, id, result) {
  const pendingKey = devicePendingKey(key, id);
  if (redisConfig()) {
    if (!await redisCommand(['GET', pendingKey])) return false;
    await redisCommand(['SET', deviceResultKey(key, id), JSON.stringify(result), 'EX', '90']);
    await redisCommand(['DEL', pendingKey]);
    return true;
  }
  if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
  if (!localDevicePending.has(pendingKey)) return false;
  localDevicePending.delete(pendingKey);
  localDeviceResults.set(deviceResultKey(key, id), result);
  return true;
}

export async function takeDeviceJobResult(key, id) {
  const resultKey = deviceResultKey(key, id);
  if (redisConfig()) {
    const raw = await redisCommand(['GET', resultKey]);
    if (typeof raw !== 'string' || !raw) return null;
    await redisCommand(['DEL', resultKey]);
    try { return JSON.parse(raw); } catch { return null; }
  }
  if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
  const result = localDeviceResults.get(resultKey) || null;
  localDeviceResults.delete(resultKey);
  return result;
}

export async function cancelDeviceJob(key, id) {
  if (redisConfig()) {
    await redisCommand(['DEL', devicePendingKey(key, id), deviceResultKey(key, id)]);
    return;
  }
  localDevicePending.delete(devicePendingKey(key, id));
  localDeviceResults.delete(deviceResultKey(key, id));
}


export function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('MCP-Protocol-Version', '2025-03-26');
  res.setHeader('Access-Control-Max-Age', '86400');
}

export function getBaseUrl(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const protocol = req.headers['x-forwarded-proto'] || 'https';
  return `${protocol}://${host}`;
}

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function sessionRedisKey(sessionId) {
  return `sculta:mcp-session:${sessionId}`;
}

function ownerTag(token) {
  return createHash('sha256').update(token).digest('hex');
}

export async function saveMcpSession(sessionId, connectCode, registrationToken) {
  const value = JSON.stringify({connectCode, owner: registrationToken ? ownerTag(registrationToken) : null});
  if (redisConfig()) {
    await redisCommand(['SET', sessionRedisKey(sessionId), value, 'EX', String(SESSION_TTL_SECONDS)]);
  } else {
    if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
    localSessions.set(sessionId, { value, expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000 });
  }
}

export async function getMcpSession(sessionId, requireOwner = false) {
  if (!sessionId) return null;
  let value;
  if (redisConfig()) {
    value = await redisCommand(['GET', sessionRedisKey(sessionId)]);
  } else {
    if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
    const record = localSessions.get(sessionId);
    if (!record || record.expiresAt <= Date.now()) {
      localSessions.delete(sessionId);
      return null;
    }
    value = record.value;
  }
  // Legacy sessions stored only the code. Require a new pairing on upgrade.
  if (typeof value !== 'string' || !value.startsWith('{')) return null;
  const {connectCode,owner} = JSON.parse(value);
  if (!owner) return requireOwner ? null : connectCode;
  const device = await getTunnel(connectCode, {bypassCache:true});
  if (!device?.registrationToken || owner !== ownerTag(device.registrationToken)) {
    await deleteMcpSession(sessionId);
    return null;
  }
  return requireOwner ? {connectCode, device} : connectCode;
}

export async function deleteMcpSession(sessionId) {
  if (!sessionId) return false;
  if (redisConfig()) return Number(await redisCommand(['DEL', sessionRedisKey(sessionId)])) > 0;
  if (process.env.VERCEL) throw new Error('Persistent storage is not configured.');
  return localSessions.delete(sessionId);
}
