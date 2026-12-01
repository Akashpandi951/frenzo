import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frenzo-load-'));
process.env.FRENZO_DB_PATH = path.join(tmpDir, 'load.sqlite');
process.env.FRENZO_MEDIA_DIR = path.join(tmpDir, 'uploads');
process.env.FRENZO_QUIET_LOGS = '1';
process.env.GATEWAY_PORT = '4200';
process.env.SERVER1_PORT = '4201';
process.env.SERVER2_PORT = '4202';
process.env.SERVER3_PORT = '4203';
process.env.SERVER1_UPSTREAMS = 'http://127.0.0.1:4201';
process.env.SERVER2_UPSTREAMS = 'http://127.0.0.1:4202';
process.env.SERVER3_UPSTREAMS = 'http://127.0.0.1:4203';

const { startServer1 } = await import('../src/server1-app/index.js');
const { startServer2 } = await import('../src/server2-game/index.js');
const { startServer3 } = await import('../src/server3-comm/index.js');
const { startGateway } = await import('../src/gateway/index.js');
const { closeDb } = await import('../src/shared/db.js');

const s1 = startServer1(4201);
const s2 = startServer2(4202);
const s3 = startServer3(4203);
const gw = startGateway(4200);

await new Promise((r) => setTimeout(r, 400));

async function runBatch(concurrency: number, totalRequests: number, url: string, simulateMultiIp: boolean) {
  const latencies: number[] = [];
  let serverErrors = 0;
  let rateLimited429 = 0;
  let nextIdx = 0;
  const startAll = performance.now();

  async function worker(workerId: number) {
    while (true) {
      const idx = nextIdx++;
      if (idx >= totalRequests) break;
      const t0 = performance.now();
      try {
        const headers: Record<string, string> = {};
        if (simulateMultiIp) {
          headers['X-Forwarded-For'] = `10.0.${Math.floor(workerId / 250)}.${(idx % 250) + 1}`;
        }
        const res = await fetch(url, { headers });
        if (res.status === 429) rateLimited429++;
        else if (!res.ok) serverErrors++;
      } catch {
        serverErrors++;
      }
      latencies.push(performance.now() - t0);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  const elapsedMs = performance.now() - startAll;
  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] || 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  const p99 = latencies[Math.floor(latencies.length * 0.99)] || 0;
  const rps = Math.round((totalRequests / (elapsedMs / 1000)) * 10) / 10;

  return {
    concurrency,
    totalRequests,
    serverErrors,
    rateLimited429,
    elapsedMs: Math.round(elapsedMs),
    rps,
    p50Ms: Math.round(p50 * 100) / 100,
    p95Ms: Math.round(p95 * 100) / 100,
    p99Ms: Math.round(p99 * 100) / 100,
  };
}

const results = {
  ddosSingleIpProtectionCheck: await runBatch(100, 1000, 'http://127.0.0.1:4200/api/gateway/status', false),
  multiClientStages: [
    await runBatch(50, 1000, 'http://127.0.0.1:4200/health', true),
    await runBatch(150, 3000, 'http://127.0.0.1:4200/api/gateway/status', true),
    await runBatch(250, 5000, 'http://127.0.0.1:4200/api/v1/downloads/manifest', true),
  ],
};

console.log(JSON.stringify(results, null, 2));

gw.close();
s1.server.close();
s2.server.close();
s3.server.close();
closeDb();
fs.rmSync(tmpDir, { recursive: true, force: true });
