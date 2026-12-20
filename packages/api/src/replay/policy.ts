const WS_TO_HTTP: Record<string, string> = { 'ws:': 'http:', 'wss:': 'https:' };

/** Reads `url` the way a browser would against `appUrl`; null when it cannot be parsed. */
export function resolveUrl(url: string, appUrl: string): URL | null {
  const app = new URL(appUrl);
  const cleaned = url.trim().replace(/\\/g, '/');
  try {
    if (cleaned.startsWith('/') && !cleaned.startsWith('//')) {
      return new URL(cleaned, app);
    }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(cleaned) || /^[^/:]+:\d/.test(cleaned)) {
      return new URL(`${app.protocol}//${cleaned.replace(/^\/\//, '')}`);
    }
    return new URL(cleaned);
  } catch {
    return null;
  }
}

/** The replay browser may only reach GiesChat itself (same origin), plus about:blank. */
export function isAllowedUrl(url: string, appUrl: string): boolean {
  if (url.trim() === 'about:blank') {
    return true;
  }
  const target = resolveUrl(url, appUrl);
  if (!target) {
    return false;
  }
  const protocol = WS_TO_HTTP[target.protocol] ?? target.protocol;
  if (protocol !== 'http:' && protocol !== 'https:') {
    return false;
  }
  const app = new URL(appUrl);
  return protocol === app.protocol && target.host === app.host && !target.username;
}
