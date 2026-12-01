import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(String.raw`C:\Users\Akash\AppData\Local\npm-cache\_npx\e41f203b7505f1fb\node_modules\playwright`);

const URL = 'http://[::1]:4000';
const shotsDir = path.resolve(process.cwd(), 'docs/screenshots');
fs.mkdirSync(shotsDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
});

const consoleErrors = [];
const pageErrors = [];

async function registerPlayer(page, tag) {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button:has-text("Register")', { timeout: 8000 });
  await page.getByRole('button', { name: /Register/i }).click();
  const suffix = Date.now().toString().slice(-6);
  await page.fill('#reg-user', `${tag}_${suffix}`);
  await page.fill('#reg-display', tag.toUpperCase());
  await page.fill('#reg-email', `${tag}_${suffix}@frenzo.test`);
  await page.fill('#reg-pw', 'FrenzoPass123!');
  await page.fill('#reg-cpw', 'FrenzoPass123!');
  await page.getByRole('button', { name: /Create FRENZO Account/i }).click();
  await page.waitForSelector('text=Online Multiplayer Rooms', { timeout: 8000 });
}

try {
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  for (const p of [pageA, pageB]) {
    p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    p.on('pageerror', (e) => pageErrors.push(e.message));
  }

  await Promise.all([registerPlayer(pageA, 'btla'), registerPlayer(pageB, 'btlb')]);

  await pageA.getByRole('button', { name: /Create Room/i }).click();
  await pageA.waitForSelector('text=PRIVATE MULTIPLAYER ROOM');
  const roomCode = (await pageA.locator('.fz-display.fz-mono').first().innerText()).trim();

  await pageB.fill('[aria-label="Enter 6-digit Room ID"]', roomCode);
  await pageB.getByRole('button', { name: /Join Room/i }).click();
  await pageB.waitForSelector('text=Waiting for Room Owner to Select a Game');

  const todCard = pageA.locator('.fz-card-pad', { hasText: 'TRUTH OR DARE' });
  await todCard.getByRole('button', { name: /Invite & Play/i }).click();
  await pageB.waitForSelector('text=Incoming Game Invitation!');
  await pageB.getByRole('button', { name: /^Accept$/i }).click();

  await pageA.waitForSelector('[data-testid="tod-bottle-spinner"] svg');

  // Verify bottle at idle and rotated angle
  await pageA.screenshot({ path: path.join(shotsDir, 'tod-realistic-bottle-idle.png') });
  await pageA.getByTestId('tod-roll-spin').click();
  await pageA.waitForSelector('text=Victim:');
  await pageA.waitForTimeout(2350); // wait for 2.2s spin animation to settle
  await pageA.screenshot({ path: path.join(shotsDir, 'tod-realistic-bottle-spun.png') });

  // Test Chrome window states via CDP (maximize, minimize -> restore, fullscreen -> normal) + multiple viewports
  const cdp = await ctxA.newCDPSession(pageA);
  const { windowId } = await cdp.send('Browser.getWindowForTarget');

  const checkLayout = async (label) => {
    await pageA.waitForTimeout(250);
    return pageA.evaluate((lbl) => {
      const seatA = document.querySelector('[data-testid="tod-seat-a"]').getBoundingClientRect();
      const seatB = document.querySelector('[data-testid="tod-seat-b"]').getBoundingClientRect();
      const bottle = document.querySelector('[data-testid="tod-bottle-spinner"]').getBoundingClientRect();
      const canvas = document.querySelector('canvas.fz-webgl-backdrop').getBoundingClientRect();
      return {
        label: lbl,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        canvasMatchesViewport: Math.abs(canvas.width - window.innerWidth) <= 2 && Math.abs(canvas.height - window.innerHeight) <= 2,
        nonOverlappingSeats: seatA.right <= bottle.left + 2 && bottle.right <= seatB.left + 2,
      };
    }, label);
  };

  const checks = [];
  checks.push(await checkLayout('desktop-1440x900'));

  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
  checks.push(await checkLayout('maximized'));

  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
  await pageA.waitForTimeout(300);
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
  checks.push(await checkLayout('restored-from-minimized'));

  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
  checks.push(await checkLayout('fullscreen'));

  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
  for (const [w, h, name] of [
    [1920, 1080, 'desktop-1920x1080'],
    [1280, 720, 'laptop-1280x720'],
    [768, 1024, 'tablet-768x1024'],
    [390, 844, 'mobile-390x844'],
  ]) {
    await pageA.setViewportSize({ width: w, height: h });
    checks.push(await checkLayout(name));
  }
  await pageA.screenshot({ path: path.join(shotsDir, 'tod-mobile-aligned.png') });

  console.log(JSON.stringify({ checks, consoleErrors, pageErrors }, null, 2));
} finally {
  await browser.close();
}
