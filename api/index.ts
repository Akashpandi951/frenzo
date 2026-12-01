import express from 'express';
import { createServer1App } from '../backend/src/server1-app/index.js';
import { createServer2App } from '../backend/src/server2-game/index.js';
import { createServer3App } from '../backend/src/server3-comm/index.js';

const app = express();
const s1 = createServer1App();
const { app: s2 } = createServer2App();
const { app: s3 } = createServer3App();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, runtime: 'vercel-serverless', timestamp: Date.now() });
});

app.get('/api/gateway/status', (_req, res) => {
  res.json({
    gateway: { serviceName: 'vercel-serverless-gateway', status: 'ok' },
    pools: [
      { name: 'server1-application', nodes: [{ url: 'serverless://server1', healthy: true, activeConnections: 1, lastCheckedAt: Date.now(), circuitBreaker: { state: 'CLOSED' } }] },
      { name: 'server2-gaming', nodes: [{ url: 'serverless://server2', healthy: true, activeConnections: 1, lastCheckedAt: Date.now(), circuitBreaker: { state: 'CLOSED' } }] },
      { name: 'server3-communication', nodes: [{ url: 'serverless://server3', healthy: true, activeConnections: 1, lastCheckedAt: Date.now(), circuitBreaker: { state: 'CLOSED' } }] },
    ],
  });
});

app.get('/api/v1/downloads/manifest', (_req, res) => {
  res.json({
    version: '1.0.0',
    android: {
      appName: 'FRENZO Android',
      packageName: 'com.frenzo.gaming',
      minSdk: 24,
      targetSdk: 35,
      fileName: 'frenzo-android.apk',
      downloadUrl: null,
      available: false,
      sizeBytes: 0,
      sha256: null,
      releaseNotes: [
        'Unified FRENZO account across Android, Web, and Windows Desktop',
        'Real-time cross-platform Chess, Tic-Tac-Toe, and Truth or Dare',
      ],
      instructions: [
        'Build frenzo-android.apk via scripts/sync_platforms.mjs or download from GitHub Releases.',
      ],
    },
    windows: {
      appName: 'FRENZO Windows Desktop',
      architecture: 'win-x64',
      fileName: 'frenzo-windows.exe',
      downloadUrl: null,
      available: false,
      sizeBytes: 0,
      sha256: null,
      releaseNotes: [
        'Native Windows Desktop shell powered by .NET 10 + WebView2 Chromium GPU pipeline',
      ],
      instructions: [
        'Build frenzo-windows.exe via scripts/sync_platforms.mjs on Windows x64.',
      ],
    },
  });
});

app.use((req, res, next) => {
  if (req.url.startsWith('/api/v1')) return s1(req, res, next);
  if (req.url.startsWith('/api/game')) return s2(req, res, next);
  if (req.url.startsWith('/api/comm')) return s3(req, res, next);
  next();
});

export default app;
