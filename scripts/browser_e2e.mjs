import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require(String.raw`C:\Users\Akash\AppData\Local\npm-cache\_npx\e41f203b7505f1fb\node_modules\playwright`));
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frenzo-e2e-'));
process.env.FRENZO_DB_PATH = path.join(tmpDir, 'e2e.sqlite');
process.env.FRENZO_MEDIA_DIR = path.join(tmpDir, 'uploads');
process.env.FRENZO_QUIET_LOGS = '1';
process.env.GATEWAY_PORT = '4300';
process.env.SERVER1_PORT = '4301';
process.env.SERVER2_PORT = '4302';
process.env.SERVER3_PORT = '4303';
process.env.SERVER1_UPSTREAMS = 'http://127.0.0.1:4301';
process.env.SERVER2_UPSTREAMS = 'http://127.0.0.1:4302';
process.env.SERVER3_UPSTREAMS = 'http://127.0.0.1:4303';

const { startServer1 } = await import('../backend/src/server1-app/index.js');
const { startServer2 } = await import('../backend/src/server2-game/index.js');
const { startServer3 } = await import('../backend/src/server3-comm/index.js');
const { startGateway } = await import('../backend/src/gateway/index.js');
const { closeDb } = await import('../backend/src/shared/db.js');

const s1 = startServer1(4301);
const s2 = startServer2(4302);
const s3 = startServer3(4303);
const gw = startGateway(4300);

await new Promise((r) => setTimeout(r, 500));

const shotsDir = path.resolve(process.cwd(), 'docs/screenshots');
fs.mkdirSync(shotsDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
});

const consoleErrors = [];
const pageErrors = [];

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('http://127.0.0.1:4300', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1400); // wait past splash screen

  const glassEngine = await page.getAttribute('canvas.fz-webgl-backdrop', 'data-glass-engine');
  const aiPalette = await page.getAttribute('html', 'data-ai-palette');
  await page.screenshot({ path: path.join(shotsDir, '01-auth-desktop.png') });

  // Register a real user through the UI
  await page.getByRole('button', { name: /Register/i }).click();
  await page.fill('#reg-user', 'e2e_player');
  await page.fill('#reg-display', 'E2E Champion');
  await page.fill('#reg-email', 'e2e@frenzo.test');
  await page.fill('#reg-pw', 'FrenzoPass123!');
  await page.fill('#reg-cpw', 'FrenzoPass123!');
  await page.getByRole('button', { name: /Create FRENZO Account/i }).click();

  await page.waitForSelector('text=Online Multiplayer Rooms', { timeout: 8000 });
  await page.screenshot({ path: path.join(shotsDir, '02-dashboard-online.png') });

  // Verify Online Room creation -> games hidden until 2nd player joins
  await page.getByRole('button', { name: /Create Room/i }).click();
  await page.waitForSelector('text=PRIVATE MULTIPLAYER ROOM');
  const hasChessCardBeforeTwoPlayers = await page.locator('text=Select a Game to Invite Opponent').count();
  await page.screenshot({ path: path.join(shotsDir, '03-room-waiting.png') });
  await page.getByRole('button', { name: /Exit Room/i }).click();

  // Check Offline Chess
  await page.getByRole('button', { name: 'Offline' }).click();
  await page.getByRole('button', { name: /Play Chess Offline/i }).click();
  await page.waitForSelector('[aria-label="Chessboard"]');
  await page.screenshot({ path: path.join(shotsDir, '04-offline-chess.png') });

  // Check Download Apps
  await page.getByRole('button', { name: 'Download Apps' }).click();
  await page.waitForSelector('text=Download Android APK');
  await page.waitForSelector('text=Download Windows EXE');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(shotsDir, '05-download-center.png') });

  // Check Servers Monitoring
  await page.getByRole('button', { name: 'Servers' }).click();
  await page.waitForSelector('text=Enterprise 3-Server Telemetry');
  await page.screenshot({ path: path.join(shotsDir, '06-server-monitoring.png') });

  // Check Mobile Viewport 390x844 overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.screenshot({ path: path.join(shotsDir, '07-mobile-responsive.png') });

  console.log(
    JSON.stringify(
      {
        glassEngine,
        aiPalette,
        hasChessCardBeforeTwoPlayers,
        mobileOverflow,
        consoleErrors,
        pageErrors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  gw.close();
  s1.server.close();
  s2.server.close();
  s3.server.close();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
