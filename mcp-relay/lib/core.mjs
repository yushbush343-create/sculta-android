const KEY_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const ALLOWED_TUNNEL_SUFFIXES = ['.loca.lt', '.localtunnel.me', '.trycloudflare.com'];

export function validateKey(value) {
  if (typeof value !== 'string' || !KEY_PATTERN.test(value)) {
    return { ok: false, error: 'Connect code must be 32–128 URL-safe characters.' };
  }
  return { ok: true, key: value };
}

export function validateTunnelUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) {
    return { ok: false, error: 'Tunnel URL must be a valid HTTPS address from a supported public tunnel provider.' };
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: 'Tunnel URL is not a valid URL.' };
  }

  const hostname = url.hostname.toLowerCase();
  const allowedHost = ALLOWED_TUNNEL_SUFFIXES.some((suffix) =>
    hostname.endsWith(suffix) && hostname.length > suffix.length
  );

  if (
    url.protocol !== 'https:' ||
    !allowedHost ||
    url.username ||
    url.password ||
    (url.pathname !== '/' && url.pathname !== '' && url.pathname !== '/mcp') ||
    url.search ||
    url.hash
  ) {
    return { ok: false, error: 'Only supported public HTTPS tunnel hostnames are accepted.' };
  }

  return { ok: true, tunnelUrl: url.origin + (url.pathname === '/mcp' ? '/mcp' : '') };
}

export function permanentMcpUrl(relayBaseUrl, key) {
  const base = String(relayBaseUrl).trim().replace(/\/+$/, '');
  return `${base}/api/mcp/${key}`;
}

export function isValidRelayBaseUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && !url.username && !url.password &&
      !url.search && !url.hash && (url.pathname === '/' || url.pathname === '');
  } catch {
    return false;
  }
}

export function validateRegistrationToken(value) {
  if (typeof value !== 'string' || value.length < 32 || value.length > 512 ||
      !/^[A-Za-z0-9_-]+$/.test(value)) {
    return { ok: false, error: 'Registration token must be 32–512 URL-safe characters.' };
  }
  return { ok: true, token: value };
}

export function registrationTokenMatches(existing, presented) {
  return typeof existing === 'string' &&
    typeof presented === 'string' &&
    existing === presented;
}
