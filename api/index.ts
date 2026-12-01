import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { get, put } from '@vercel/blob';
import { config } from '../backend/src/shared/config.js';
import { closeDb, getDb } from '../backend/src/shared/db.js';
import { createServer1App } from '../backend/src/server1-app/index.js';
import { createServer2App } from '../backend/src/server2-game/index.js';
import { createServer3App } from '../backend/src/server3-comm/index.js';

const BLOB_PATH = 'frenzo/frenzo.sqlite';
let cachedETag: string | undefined;
let syncInFlight: Promise<void> | null = null;
let flushQueue: Promise<void> = Promise.resolve();

async function streamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function syncDbFromBlob() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return;
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    try {
      const hasLocal = fs.existsSync(config.paths.db);
      const result = await get(BLOB_PATH, {
        access: 'private',
        ifNoneMatch: hasLocal ? cachedETag : undefined,
        useCache: false,
      });
      if (!result) return;
      if (result.statusCode === 304) return;

      const buf = await streamToBuffer(result.stream);
      closeDb();
      fs.mkdirSync(path.dirname(config.paths.db), { recursive: true });
      fs.rmSync(`${config.paths.db}-wal`, { force: true });
      fs.rmSync(`${config.paths.db}-shm`, { force: true });
      fs.writeFileSync(config.paths.db, buf);
      cachedETag = result.blob.etag;
    } catch (err) {
      console.error('Blob sync error:', err);
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

function flushDbToBlob(): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return Promise.resolve();

  flushQueue = flushQueue.then(async () => {
    const db = getDb();
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    closeDb();
    if (!fs.existsSync(config.paths.db)) return;
    const buf = fs.readFileSync(config.paths.db);
    const uploaded = await put(BLOB_PATH, buf, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/x-sqlite3',
    });
    cachedETag = uploaded.etag;
  });

  return flushQueue;
}

const app = express();
const s1 = createServer1App();
const { app: s2 } = createServer2App();
const { app: s3 } = createServer3App();

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    runtime: 'vercel-serverless',
    persistentBlob: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    timestamp: Date.now(),
  });
});

app.get('/api/gateway/status', (_req, res) => {
  res.json({
    gateway: { serviceName: 'vercel-serverless-gateway', status: 'ok' },
    pools: [
      {
        name: 'server1-application',
        nodes: [{ url: 'serverless://server1', healthy: true, activeConnections: 1, lastCheckedAt: Date.now(), circuitBreaker: { state: 'CLOSED' } }],
      },
      {
        name: 'server2-gaming',
        nodes: [{ url: 'serverless://server2', healthy: true, activeConnections: 1, lastCheckedAt: Date.now(), circuitBreaker: { state: 'CLOSED' } }],
      },
      {
        name: 'server3-communication',
        nodes: [{ url: 'serverless://server3', healthy: true, activeConnections: 1, lastCheckedAt: Date.now(), circuitBreaker: { state: 'CLOSED' } }],
      },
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

app.use(async (req, res, next) => {
  const needsDb = req.url.startsWith('/api/v1') || req.url.startsWith('/api/game') || req.url.startsWith('/api/comm');
  if (!needsDb) {
    next();
    return;
  }

  await syncDbFromBlob();

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode < 500) {
        void flushDbToBlob()
          .catch((err) => console.error('Blob flush error:', err))
          .finally(() => origJson(body));
        return res;
      }
      return origJson(body);
    }) as typeof res.json;
  }

  if (req.url.startsWith('/api/v1')) return s1(req, res, next);
  if (req.url.startsWith('/api/game')) return s2(req, res, next);
  if (req.url.startsWith('/api/comm')) return s3(req, res, next);
  next();
});

export default app;
