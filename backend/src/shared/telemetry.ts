import os from 'node:os';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';

export interface ServerMetrics {
  serviceName: string;
  port: number;
  startedAt: number;
  requestsTotal: number;
  errorsTotal: number;
  activeHttpConnections: number;
  activeWsConnections: number;
  latencySamplesMs: number[];
  lastUpdatedAt: number;
}

export function createMetrics(serviceName: string, port: number): ServerMetrics {
  return {
    serviceName,
    port,
    startedAt: Date.now(),
    requestsTotal: 0,
    errorsTotal: 0,
    activeHttpConnections: 0,
    activeWsConnections: 0,
    latencySamplesMs: [],
    lastUpdatedAt: Date.now(),
  };
}

export function recordLatency(metrics: ServerMetrics, ms: number) {
  metrics.latencySamplesMs.push(ms);
  if (metrics.latencySamplesMs.length > 250) {
    metrics.latencySamplesMs.shift();
  }
  metrics.lastUpdatedAt = Date.now();
}

export function summarizeMetrics(metrics: ServerMetrics) {
  const samples = [...metrics.latencySamplesMs].sort((a, b) => a - b);
  const avgMs = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
  const p95Ms = samples.length ? samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))] : 0;
  const mem = process.memoryUsage();
  const cpus = os.cpus();
  const load1m = os.loadavg()[0] || 0;
  const cpuPercent = cpus.length > 0 ? Math.min(100, Math.round((load1m / cpus.length) * 100 * 10) / 10) : 0;

  return {
    serviceName: metrics.serviceName,
    port: metrics.port,
    status: 'healthy',
    uptimeSec: Math.round((Date.now() - metrics.startedAt) / 1000),
    requestsTotal: metrics.requestsTotal,
    errorsTotal: metrics.errorsTotal,
    errorRatePercent:
      metrics.requestsTotal > 0 ? Math.round((metrics.errorsTotal / metrics.requestsTotal) * 10000) / 100 : 0,
    activeHttpConnections: metrics.activeHttpConnections,
    activeWsConnections: metrics.activeWsConnections,
    avgLatencyMs: Math.round(avgMs * 100) / 100,
    p95LatencyMs: Math.round(p95Ms * 100) / 100,
    memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
    memoryHeapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    systemTotalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
    systemFreeMemMb: Math.round(os.freemem() / (1024 * 1024)),
    cpuCount: cpus.length,
    cpuLoadPercent: cpuPercent,
    timestamp: Date.now(),
  };
}

export function logEvent(
  level: 'info' | 'warn' | 'error',
  service: string,
  event: string,
  meta: Record<string, unknown> = {},
) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    service,
    event,
    ...meta,
  };
  if (process.env.FRENZO_QUIET_LOGS !== '1') {
    const line = JSON.stringify(entry);
    if (level === 'error') console.error(line);
    else console.log(line);
  }
}

export function telemetryMiddleware(serviceName: string, metrics: ServerMetrics) {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = performance.now();
    const requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
    res.setHeader('x-request-id', requestId);
    metrics.requestsTotal++;
    metrics.activeHttpConnections++;

    res.on('finish', () => {
      metrics.activeHttpConnections = Math.max(0, metrics.activeHttpConnections - 1);
      const elapsed = performance.now() - start;
      recordLatency(metrics, elapsed);
      if (res.statusCode >= 500) {
        metrics.errorsTotal++;
        logEvent('error', serviceName, 'http_5xx', {
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          ms: Math.round(elapsed * 100) / 100,
        });
      }
    });

    next();
  };
}
