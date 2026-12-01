import { getWsUrl, loadTokens, refreshAccessToken } from './api';

export type RealtimeTransportStatus = 'connecting' | 'ws' | 'http-sync';

export interface ReconnectingWsOptions {
  path: string;
  onOpen?: (ws: WebSocket) => void;
  onMessage: (ev: MessageEvent) => void;
  onClose?: (ev: CloseEvent) => void;
  onStatusChange?: (status: RealtimeTransportStatus) => void;
  heartbeatMs?: number;
}

/**
 * Shared resilient WebSocket connector with automatic JWT refresh,
 * exponential backoff with jitter, client heartbeat, visibility recovery,
 * and automatic HTTP-sync fallback when the host does not support WebSockets (e.g. Vercel Serverless).
 */
export function createReconnectingWs(opts: ReconnectingWsOptions) {
  let disposed = false;
  let attempt = 0;
  let hasConnectedOnce = false;
  let initialFailures = 0;
  let httpFallbackActive = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  const heartbeatMs = opts.heartbeatMs ?? 25_000;

  const setStatus = (next: RealtimeTransportStatus) => {
    opts.onStatusChange?.(next);
  };

  const clearTimers = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
  };

  const scheduleReconnect = (delayOverride?: number) => {
    if (disposed || reconnectTimer || httpFallbackActive) return;
    const base = delayOverride ?? Math.min(10_000, 800 * Math.pow(1.6, attempt));
    const jitter = Math.floor(Math.random() * 250);
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void connect();
    }, base + jitter);
  };

  const connect = async () => {
    if (disposed || httpFallbackActive) return;
    const tokens = loadTokens();
    const isDefaultVercelHost =
      window.location.hostname.endsWith('.vercel.app') && !localStorage.getItem('frenzo_server_url');
    if (!tokens?.accessToken || isDefaultVercelHost) {
      httpFallbackActive = true;
      setStatus('http-sync');
      return;
    }

    setStatus('connecting');
    try {
      const ws = new WebSocket(getWsUrl(opts.path, tokens.accessToken));
      socket = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        hasConnectedOnce = true;
        initialFailures = 0;
        attempt = 0;
        setStatus('ws');
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ action: 'ping', data: { ts: Date.now() } }));
          }
        }, heartbeatMs);
        opts.onOpen?.(ws);
      };

      ws.onmessage = opts.onMessage;

      ws.onclose = async (ev) => {
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = undefined;
        }
        opts.onClose?.(ev);
        if (disposed) return;

        // If JWT expired (4001), refresh token once before scheduling reconnect
        if (ev.code === 4001) {
          const refreshed = await refreshAccessToken();
          if (!refreshed?.accessToken) return;
          scheduleReconnect(300);
          return;
        }

        if (!hasConnectedOnce) {
          initialFailures += 1;
          // After 2 consecutive handshake failures (e.g. serverless static/function host without WS upgrade),
          // switch cleanly to HTTP-sync mode instead of endlessly retrying failed WS upgrades.
          if (initialFailures >= 2) {
            httpFallbackActive = true;
            socket = null;
            setStatus('http-sync');
            return;
          }
        }
        scheduleReconnect();
      };
    } catch {
      if (!hasConnectedOnce) {
        initialFailures += 1;
        if (initialFailures >= 2) {
          httpFallbackActive = true;
          setStatus('http-sync');
          return;
        }
      }
      scheduleReconnect();
    }
  };

  const handleWake = () => {
    if (disposed || httpFallbackActive) return;
    if (document.visibilityState === 'hidden') return;
    if (!socket || socket.readyState === WebSocket.CLOSED) {
      clearTimers();
      attempt = 0;
      void connect();
    }
  };

  window.addEventListener('online', handleWake);
  document.addEventListener('visibilitychange', handleWake);
  void connect();

  return {
    getSocket: () => socket,
    isHttpFallback: () => httpFallbackActive,
    dispose: () => {
      disposed = true;
      window.removeEventListener('online', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
      clearTimers();
      socket?.close();
      socket = null;
    },
  };
}
