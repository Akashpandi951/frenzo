import { startServer1 } from '../server1-app/index.js';
import { startServer2 } from '../server2-game/index.js';
import { startServer3 } from '../server3-comm/index.js';
import { startGateway } from '../gateway/index.js';
import { logEvent } from '../shared/telemetry.js';

const s1 = startServer1();
const s2 = startServer2();
const s3 = startServer3();
const gw = startGateway();

logEvent('info', 'orchestrator', 'frenzo_three_server_cluster_ready', {
  gateway: 4000,
  server1: 4001,
  server2: 4002,
  server3: 4003,
});

function shutdown() {
  logEvent('info', 'orchestrator', 'shutting_down', {});
  gw.close();
  s1.server.close();
  s2.server.close();
  s3.server.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
