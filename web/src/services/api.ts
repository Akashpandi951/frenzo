import type { PlatformType } from '../types/frenzo';

export function detectPlatform(): PlatformType {
  const ua = navigator.userAgent || '';
  if (
    (window as unknown as { FrenzoNativeAndroid?: unknown }).FrenzoNativeAndroid ||
    /FrenzoAndroid/i.test(ua) ||
    window.location.hostname === 'appassets.androidplatform.net'
  ) {
    return 'android';
  }
  if (
    (window as unknown as { FrenzoNativeWindows?: unknown }).FrenzoNativeWindows ||
    /FrenzoWindows/i.test(ua) ||
    window.location.hostname === 'frenzo.app'
  ) {
    return 'windows';
  }
  return 'web';
}

export function getApiBase(): string {
  const stored = localStorage.getItem('frenzo_server_url');
  if (stored && stored.startsWith('http')) return stored.replace(/\/$/, '');
  const win = window as unknown as { FRENZO_API_BASE?: string };
  if (win.FRENZO_API_BASE) return win.FRENZO_API_BASE.replace(/\/$/, '');
  if (window.location.hostname === 'appassets.androidplatform.net') {
    return 'http://10.0.2.2:4000';
  }
  if (window.location.hostname === 'frenzo.app') {
    return 'http://localhost:4000';
  }
  return '';
}

export function getWsUrl(path: string, token: string): string {
  const base = getApiBase();
  if (base) {
    const wsBase = base.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
    return `${wsBase}${path}?token=${encodeURIComponent(token)}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}?token=${encodeURIComponent(token)}`;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

const TOKEN_KEY = 'frenzo_auth_tokens';

export function loadTokens(): AuthTokens | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    return raw ? (JSON.parse(raw) as AuthTokens) : null;
  } catch {
    return null;
  }
}

export function saveTokens(tokens: AuthTokens | null) {
  if (!tokens) localStorage.removeItem(TOKEN_KEY);
  else localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
}

let refreshPromise: Promise<AuthTokens | null> | null = null;

export async function refreshAccessToken(): Promise<AuthTokens | null> {
  if (refreshPromise) return refreshPromise;
  const current = loadTokens();
  if (!current?.refreshToken) return null;

  refreshPromise = (async () => {
    try {
      const r = await fetch(`${getApiBase()}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (!r.ok) {
        saveTokens(null);
        return null;
      }
      const next = (await r.json()) as AuthTokens;
      saveTokens(next);
      return next;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const tokens = loadTokens();
  const headers = new Headers(init.headers);
  if (tokens?.accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${tokens.accessToken}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(`${getApiBase()}${path}`, { ...init, headers });
  if (res.status === 401 && tokens?.refreshToken && !path.includes('/auth/')) {
    const refreshed = await refreshAccessToken();
    if (refreshed?.accessToken) {
      headers.set('Authorization', `Bearer ${refreshed.accessToken}`);
      res = await fetch(`${getApiBase()}${path}`, { ...init, headers });
    }
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    const fallbackMsg =
      res.status === 405
        ? 'API route rejected POST (405). Verify Server URL settings or wait for API deployment.'
        : `Request failed (${res.status})`;
    const msg = data?.error?.message || fallbackMsg;
    throw new Error(msg);
  }
  if (!isJson) {
    throw new Error('FRENZO backend server is unreachable or not configured on this host.');
  }
  return data as T;
}
