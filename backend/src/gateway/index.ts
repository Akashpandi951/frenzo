import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import compression from 'compression';
import httpProxy from 'http-proxy';
import { config } from '../shared/config.js';
import { CircuitBreaker, createRateLimiter } from '../shared/rateLimit.js';
import { createMetrics, logEvent, summarizeMetrics, telemetryMiddleware } from '../shared/telemetry.js';

interface UpstreamNode {
  url: string;
  healthy: boolean;
  activeConnections: number;
  lastCheckedAt: number;
  breaker: CircuitBreaker;
}

class LeastConnectionsPool {
  nodes: UpstreamNode[];

  constructor(public readonly name: string, urls: string[]) {
    this.nodes = urls.map((url) => ({
      url,
      healthy: true,
      activeConnections: 0,
      lastCheckedAt: Date.now(),
      breaker: new CircuitBreaker(5, 10_000),
    }));
  }

  pick(): UpstreamNode | null {
    const candidates = this.nodes.filter((n) => n.healthy && n.breaker.canRequest());
    const pool = candidates.length > 0 ? candidates : this.nodes;
    if (pool.length === 0) return null;
    pool.sort((a, b) => a.activeConnections - b.activeConnections);
    return pool[0];
  }

  async checkHealth() {
    await Promise.all(
      this.nodes.map(async (node) => {
        try {
          const r = await fetch(`${node.url}/health`, { signal: AbortSignal.timeout(1500) });
          node.healthy = r.ok;
          if (r.ok) node.breaker.recordSuccess();
          else node.breaker.recordFailure();
        } catch {
          node.healthy = false;
          node.breaker.recordFailure();
        }
        node.lastCheckedAt = Date.now();
      }),
    );
  }
}

const fileMetaCache = new Map<string, { mtimeMs: number; sizeBytes: number; sha256: string }>();

function getFileMetadata(filePath: string) {
  if (!fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  const cached = fileMetaCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.size) {
    return {
      available: true,
      sizeBytes: cached.sizeBytes,
      sha256: cached.sha256,
      updatedAt: cached.mtimeMs,
    };
  }
  const hash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  fileMetaCache.set(filePath, { mtimeMs: stat.mtimeMs, sizeBytes: stat.size, sha256: hash });
  return {
    available: true,
    sizeBytes: stat.size,
    sha256: hash,
    updatedAt: stat.mtimeMs,
  };
}

export function createGatewayServer() {
  const metrics = createMetrics('api-gateway-lb', config.ports.gateway);
  const s1Pool = new LeastConnectionsPool('server1-application', config.upstreams.server1);
  const s2Pool = new LeastConnectionsPool('server2-gaming', config.upstreams.server2);
  const s3Pool = new LeastConnectionsPool('server3-communication', config.upstreams.server3);

  const proxy = httpProxy.createProxyServer({ ws: true, xfwd: true });
  proxy.on('error', (err, _req, res) => {
    logEvent('error', 'gateway', 'proxy_error', { message: err.message });
    if (res && 'headersSent' in res && !res.headersSent && 'writeHead' in res) {
      (res as http.ServerResponse).writeHead(502, { 'Content-Type': 'application/json' });
      (res as http.ServerResponse).end(JSON.stringify({ error: { code: 'BAD_GATEWAY', message: 'Upstream service unavailable.' } }));
    }
  });

  const healthTimer = setInterval(() => {
    void s1Pool.checkHealth();
    void s2Pool.checkHealth();
    void s3Pool.checkHealth();
  }, 5000);
  healthTimer.unref();

  const app = express();
  app.set('trust proxy', 1);
  app.use(compression());
  app.use(telemetryMiddleware('api-gateway-lb', metrics));
  app.use('/api', createRateLimiter({ windowMs: 60_000, max: 600, keyPrefix: 'gw-ddos' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, ...summarizeMetrics(metrics) });
  });

  app.get('/api/gateway/status', (_req, res) => {
    res.json({
      gateway: summarizeMetrics(metrics),
      pools: [s1Pool, s2Pool, s3Pool].map((p) => ({
        name: p.name,
        nodes: p.nodes.map((n) => ({
          url: n.url,
          healthy: n.healthy,
          activeConnections: n.activeConnections,
          lastCheckedAt: n.lastCheckedAt,
          circuitBreaker: n.breaker.getState(),
        })),
      })),
    });
  });

  // Verified Download Manifest (only lists real built binaries)
  app.get('/api/v1/downloads/manifest', (_req, res) => {
    const apkPath = path.join(config.paths.downloadsDir, 'frenzo-android.apk');
    const exePath = path.join(config.paths.downloadsDir, 'frenzo-windows.exe');
    const apk = getFileMetadata(apkPath);
    const exe = getFileMetadata(exePath);

    res.json({
      version: '1.0.0',
      android: {
        appName: 'FRENZO Android',
        packageName: 'com.frenzo.gaming',
        minSdk: 24,
        targetSdk: 35,
        fileName: 'frenzo-android.apk',
        downloadUrl: apk ? '/downloads/frenzo-android.apk' : null,
        releaseNotes: [
          'Unified FRENZO account across Android, Web, and Windows Desktop',
          'Real-time cross-platform Chess, Tic-Tac-Toe, and Truth or Dare',
          'WhatsApp-inspired private messaging, voice notes, media sharing, and WebRTC audio/video calls',
          'Hardware camera, microphone, and Liquid Glass adaptive rendering support',
        ],
        instructions: [
          'Download frenzo-android.apk to your Android device.',
          'Tap the downloaded APK and allow installation from your browser if prompted.',
          'Open FRENZO and sign in with your existing FRENZO username or register a new Player ID.',
        ],
        ...(apk || { available: false, sizeBytes: 0, sha256: null }),
      },
      windows: {
        appName: 'FRENZO Windows Desktop',
        architecture: 'win-x64',
        fileName: 'frenzo-windows.exe',
        downloadUrl: exe ? '/downloads/frenzo-windows.exe' : null,
        releaseNotes: [
          'Native Windows Desktop shell powered by .NET 10 + WebView2 Chromium GPU pipeline',
          'Full WebGL2 optical Liquid Glass refraction & 60fps desktop board rendering',
          'Keyboard & mouse shortcuts, native window framing, and unified real-time sync',
        ],
        instructions: [
          'Download frenzo-windows.exe to your Windows 10/11 PC.',
          'Double-click frenzo-windows.exe to launch FRENZO directly (self-contained single executable).',
          'Log in with your FRENZO account to sync rooms, messages, coins, and stats.',
        ],
        ...(exe || { available: false, sizeBytes: 0, sha256: null }),
      },
    });
  });

  app.get('/downloads/:fileName', (req, res) => {
    const safeName = path.basename(req.params.fileName);
    if (!['frenzo-android.apk', 'frenzo-windows.exe'].includes(safeName)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown download artifact.' } });
      return;
    }
    const target = path.join(config.paths.downloadsDir, safeName);
    if (!fs.existsSync(target)) {
      res.status(404).json({ error: { code: 'BUILD_PENDING', message: `${safeName} has not been compiled yet.` } });
      return;
    }
    res.download(target, safeName);
  });

  function proxyHttpToPool(pool: LeastConnectionsPool) {
    return (req: express.Request, res: express.Response) => {
      const node = pool.pick();
      if (!node) {
        res.status(503).json({ error: { code: 'NO_UPSTREAM', message: `No healthy ${pool.name} instances.` } });
        return;
      }
      node.activeConnections++;
      res.once('close', () => {
        node.activeConnections = Math.max(0, node.activeConnections - 1);
      });
      res.once('finish', () => {
        if (res.statusCode < 500) node.breaker.recordSuccess();
      });
      req.url = req.originalUrl;
      proxy.web(req, res, { target: node.url }, (err) => {
        node.breaker.recordFailure();
        if (!res.headersSent) {
          res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: err.message } });
        }
      });
    };
  }

  app.use('/api/v1', proxyHttpToPool(s1Pool));
  app.use('/api/game', proxyHttpToPool(s2Pool));
  app.use('/api/comm', proxyHttpToPool(s3Pool));

  if (fs.existsSync(config.paths.webDistDir)) {
    app.use(
      express.static(config.paths.webDistDir, {
        maxAge: '1d',
        index: 'index.html',
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`) && !filePath.includes(`${path.sep}frenzo${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(config.paths.webDistDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  server.on('upgrade', (req, socket, head) => {
    const url = req.url || '';
    const pool = url.startsWith('/ws/game') ? s2Pool : url.startsWith('/ws/comm') ? s3Pool : null;
    if (!pool) {
      socket.destroy();
      return;
    }
    const node = pool.pick();
    if (!node) {
      socket.destroy();
      return;
    }
    node.activeConnections++;
    socket.once('close', () => {
      node.activeConnections = Math.max(0, node.activeConnections - 1);
    });
    proxy.ws(req, socket, head, { target: node.url });
  });

  return { app, server, pools: { s1Pool, s2Pool, s3Pool } };
}

export function startGateway(port = config.ports.gateway) {
  const { server } = createGatewayServer();
  server.listen(port, () => {
    logEvent('info', 'api-gateway-lb', 'listening', { port });
  });
  return server;
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  startGateway();
}
