import { getWsUrl, loadTokens, refreshAccessToken } from './api';

export interface ReconnectingWsOptions {
  path: string;
  onOpen?: (ws: WebSocket) => void;
  onMessage: (ev: MessageEvent) => void;
  onClose?: (ev: CloseEvent) => void;
  heartbeatMs?: number;
}

/**
 * Shared resilient WebSocket connector with automatic JWT refresh,
 * exponential backoff with jitter, client heartbeat, and visibility/online recovery.
 */
export function createReconnectingWs(opts: ReconnectingWsOptions) {
  let disposed = false;
  let attempt = 0;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  const heartbeatMs = opts.heartbeatMs ?? 25_000;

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
    if (disposed || reconnectTimer) return;
    const base = delayOverride ?? Math.min(10_000, 800 * Math.pow(1.6, attempt));
    const jitter = Math.floor(Math.random() * 250);
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void connect();
    }, base + jitter);
  };

  const connect = async () => {
    if (disposed) return;
    const tokens = loadTokens();
    if (!tokens?.accessToken) return;

    try {
      const ws = new WebSocket(getWsUrl(opts.path, tokens.accessToken));
      socket = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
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
        scheduleReconnect();
      };
    } catch {
      scheduleReconnect();
    }
  };

  const handleWake = () => {
    if (disposed) return;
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
