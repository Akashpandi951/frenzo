import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(String.raw`C:\Users\Akash\AppData\Local\npm-cache\_npx\e41f203b7505f1fb\node_modules\playwright`);

const URL = 'http://[::1]:4000';
const shotsDir = path.resolve('d:/Desktop/game 3/docs/screenshots/audit');
fs.mkdirSync(shotsDir, { recursive: true });

const VIEWPORTS = [
  { name: 'small-mobile-360', width: 360, height: 800 },
  { name: 'medium-mobile-390', width: 390, height: 844 },
  { name: 'large-mobile-430', width: 430, height: 932 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'small-laptop-1280', width: 1280, height: 720 },
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'desktop-1920', width: 1920, height: 1080 },
];

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
});

const consoleErrors = [];
const pageErrors = [];
const results = { auth: {}, viewports: [], pages: {} };

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button:has-text("Sign In")', { timeout: 8000 });

  // 1. Check Mobile Login Fold & Overflow (360, 390, 430)
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(180);
    const metrics = await page.evaluate(() => {
      const card = document.querySelector('.fz-auth-card')?.getBoundingClientRect();
      const loginBtn = document.querySelector('button[type="submit"]')?.getBoundingClientRect();
      return {
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        cardInFirstFold: Boolean(card && card.top < window.innerHeight),
        loginBtnTop: loginBtn ? Math.round(loginBtn.top) : null,
      };
    });
    results.viewports.push({ page: 'auth-login', viewport: vp.name, ...metrics });
    if (metrics.overflowX) throw new Error(`Auth overflowX at ${vp.name}`);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(shotsDir, 'login-mobile-390.png') });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.screenshot({ path: path.join(shotsDir, 'login-laptop-1280.png') });

  // 2. Test Password Eye Toggle, Invalid Login Alert, Forgot Password, Guest Downloads
  await page.fill('#login-pw', 'Secret123!');
  await page.getByRole('button', { name: 'Toggle password visibility' }).click();
  const pwType = await page.getAttribute('#login-pw', 'type');
  results.auth.passwordToggleWorked = pwType === 'text';

  await page.fill('#login-id', 'nonexistent_user_xyz');
  await page.getByRole('button', { name: /Enter FRENZO Arena/i }).click();
  await page.waitForSelector('[role="alert"]', { timeout: 5000 });
  results.auth.invalidLoginErrorShown = true;

  await page.getByRole('button', { name: /Forgot Password/i }).click();
  await page.waitForSelector('button:has-text("Request Recovery Code")');
  results.auth.forgotPasswordPageLoaded = true;
  await page.getByRole('button', { name: /Back to Sign In/i }).click();

  await page.getByRole('button', { name: /Download Android APK/i }).click();
  await page.waitForSelector('h1:has-text("DOWNLOAD APPS")', { timeout: 5000 });
  results.auth.guestDownloadsLoaded = true;
  await page.getByRole('button', { name: /Back to Login/i }).click();

  // 3. Register + Sign In verification
  await page.getByRole('button', { name: /Register/i }).click();
  const tag = `audit_${Date.now().toString().slice(-6)}`;
  await page.fill('#reg-user', tag);
  await page.fill('#reg-display', 'Audit User');
  await page.fill('#reg-email', `${tag}@frenzo.test`);
  await page.fill('#reg-pw', 'FrenzoPass123!');
  await page.fill('#reg-cpw', 'FrenzoPass123!');
  await page.getByRole('button', { name: /Toggle registration password visibility/i }).click();
  const regPwType = await page.getAttribute('#reg-pw', 'type');
  results.auth.registerPasswordToggleWorked = regPwType === 'text';

  await page.getByRole('button', { name: /Create FRENZO Account/i }).click();
  await page.waitForSelector('text=Online Multiplayer Rooms', { timeout: 8000 });
  results.auth.registerAndEnterApp = true;

  // 4. Verify Every Authenticated Page Across Mobile (390), Tablet (768), Laptop (1280), Desktop (1440)
  const testPages = [
    { key: 'online', nav: 'Online', selector: 'text=Online Multiplayer Rooms' },
    { key: 'offline', nav: 'Offline', selector: 'text=Offline AI Arena' },
    { key: 'messages', nav: 'Messages', selector: 'text=Messages' },
    { key: 'friends', nav: 'Friends', selector: 'text=Friends & Online Players' },
    { key: 'profile', nav: 'Profile', selector: 'text=Coin Ledger History' },
    { key: 'settings', nav: 'Settings', selector: 'text=Settings & Account Center' },
    { key: 'downloads', nav: 'Download Apps', selector: 'h1:has-text("DOWNLOAD APPS")' },
    { key: 'monitoring', nav: 'Servers', selector: 'text=Enterprise 3-Server Telemetry' },
  ];

  await page.setViewportSize({ width: 1280, height: 720 });
  for (const p of testPages) {
    await page.locator('.fz-sidebar').getByRole('button', { name: p.nav }).click();
    await page.waitForSelector(p.selector, { timeout: 6000 });
    const overflowLaptop = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    results.pages[p.key] = { laptopLoaded: true, overflowLaptop };
    if (overflowLaptop) throw new Error(`Laptop overflow on page ${p.key}`);
  }

  // 5. Mobile 390x844 drawer test for Download Apps & Servers + Chat Mobile Single-Pane check
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'More Navigation Options' }).click();
  await page.waitForSelector('text=FRENZO Menu');
  await page.getByRole('dialog', { name: 'FRENZO Menu' }).getByRole('button', { name: 'Download Apps' }).click();
  await page.waitForSelector('h1:has-text("DOWNLOAD APPS")', { timeout: 6000 });
  const mobileDownloadsOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  results.pages.downloads.mobileDrawerAccessible = true;
  results.pages.downloads.mobileOverflow = mobileDownloadsOverflow;
  await page.screenshot({ path: path.join(shotsDir, 'downloads-mobile-390.png') });

  // Verify Messaging Mobile list panel visible & chat thread hidden before selection
  await page.locator('.fz-mobile-nav').getByRole('button', { name: 'Messages' }).click();
  await page.waitForSelector('.fz-chat-list-panel');
  const listVisibleMobile = await page.locator('.fz-chat-list-panel').isVisible();
  const threadHiddenMobile = !(await page.locator('.fz-chat-thread-panel').isVisible());
  results.pages.messages.mobileSinglePaneList = listVisibleMobile && threadHiddenMobile;
  await page.screenshot({ path: path.join(shotsDir, 'messages-mobile-390.png') });

  // Logout & Re-login with newly registered account
  await page.getByRole('button', { name: 'More Navigation Options' }).click();
  await page.getByRole('dialog', { name: 'FRENZO Menu' }).getByRole('button', { name: 'Settings' }).click();
  await page.waitForSelector('text=Settings & Account Center');
  await page.getByRole('button', { name: /^Logout$/i }).click();
  await page.getByRole('button', { name: /Logout Current Device/i }).click();
  await page.waitForSelector('#login-id', { timeout: 6000 });
  await page.fill('#login-id', tag);
  await page.fill('#login-pw', 'FrenzoPass123!');
  await page.getByRole('button', { name: /Enter FRENZO Arena/i }).click();
  await page.waitForSelector('text=Online Multiplayer Rooms', { timeout: 8000 });
  results.auth.reLoginWorked = true;

  console.log(JSON.stringify({ ok: true, results, consoleErrors, pageErrors }, null, 2));
} finally {
  await browser.close();
}
