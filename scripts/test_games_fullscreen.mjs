import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(String.raw`C:\Users\Akash\AppData\Local\npm-cache\_npx\e41f203b7505f1fb\node_modules\playwright`);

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
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto('http://[::1]:4000', { waitUntil: 'domcontentloaded' });
  try {
    await page.waitForSelector('button:has-text("Register")', { timeout: 6000 });
  } catch (err) {
    console.log('DEBUG BODY:', await page.locator('body').innerText().catch(() => ''));
    console.log('DEBUG CONSOLE:', consoleErrors, pageErrors);
    throw err;
  }

  // Register a test player
  await page.getByRole('button', { name: /Register/i }).click();
  const suffix = Date.now().toString().slice(-6);
  await page.fill('#reg-user', `align_${suffix}`);
  await page.fill('#reg-display', 'Alignment Tester');
  await page.fill('#reg-email', `align_${suffix}@frenzo.test`);
  await page.fill('#reg-pw', 'FrenzoPass123!');
  await page.fill('#reg-cpw', 'FrenzoPass123!');
  await page.getByRole('button', { name: /Create FRENZO Account/i }).click();
  await page.waitForSelector('text=Online Multiplayer Rooms', { timeout: 8000 });

  // --- TEST 1: CHESS NORMAL + MOVE + FULLSCREEN + EXIT ---
  await page.getByRole('button', { name: 'Offline' }).click();
  await page.getByRole('button', { name: /Play Chess Offline/i }).click();
  await page.waitForSelector('[aria-label="Chessboard"]');

  const measureChess = async () =>
    page.evaluate(() => {
      const board = document.querySelector('.fz-chess-board').getBoundingClientRect();
      const squares = Array.from(document.querySelectorAll('.fz-chess-sq')).map((el) => el.getBoundingClientRect());
      const widths = squares.map((r) => Math.round(r.width));
      const heights = squares.map((r) => Math.round(r.height));
      return {
        count: squares.length,
        boardW: Math.round(board.width),
        boardH: Math.round(board.height),
        minW: Math.min(...widths),
        maxW: Math.max(...widths),
        minH: Math.min(...heights),
        maxH: Math.max(...heights),
      };
    });

  const chessBefore = await measureChess();
  // Make chess move e2 -> e4
  await page.locator('[aria-label^="Square e2"]').click();
  await page.locator('[aria-label^="Square e4"]').click();
  await page.waitForTimeout(500);
  const chessAfterMove = await measureChess();
  await page.screenshot({ path: path.join(shotsDir, 'chess-normal.png') });

  // Enter Chess Fullscreen via hidden button in Control Panel
  await page.getByTestId('chess-fullscreen-toggle').click();
  await page.waitForTimeout(300);
  const chessFullscreen = await measureChess();
  const chessCtrlHidden = await page.locator('text=Chess Match Control').count();
  await page.screenshot({ path: path.join(shotsDir, 'chess-fullscreen.png') });

  // Exit Chess Fullscreen via Escape
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const chessRestored = await page.locator('text=Chess Match Control').count();

  // --- TEST 2: TIC-TAC-TOE NORMAL + MOVE + FULLSCREEN + EXIT ---
  await page.getByRole('button', { name: /Back to Offline Games/i }).click();
  await page.getByRole('button', { name: /Play Tic-Tac-Toe Offline/i }).click();
  await page.waitForSelector('[aria-label="Tic Tac Toe Board"]');

  const measureTtt = async () =>
    page.evaluate(() => {
      const grid = document.querySelector('.fz-ttt-grid').getBoundingClientRect();
      const cells = Array.from(document.querySelectorAll('.fz-ttt-cell')).map((el) => el.getBoundingClientRect());
      const widths = cells.map((r) => Math.round(r.width));
      const heights = cells.map((r) => Math.round(r.height));
      return {
        count: cells.length,
        gridW: Math.round(grid.width),
        gridH: Math.round(grid.height),
        minW: Math.min(...widths),
        maxW: Math.max(...widths),
        minH: Math.min(...heights),
        maxH: Math.max(...heights),
      };
    });

  const tttBefore = await measureTtt();
  await page.locator('[aria-label^="Cell 5:"]').click();
  await page.waitForTimeout(450);
  const tttAfterMove = await measureTtt();
  await page.screenshot({ path: path.join(shotsDir, 'ttt-normal.png') });

  // Enter TTT Fullscreen via hidden button in Control Panel
  await page.getByTestId('ttt-fullscreen-toggle').click();
  await page.waitForTimeout(600);
  const tttFullscreen = await measureTtt();
  const tttCtrlHidden = await page.locator('text=Scoreboard & Controls').count();
  await page.screenshot({ path: path.join(shotsDir, 'ttt-fullscreen.png') });

  // Exit TTT Fullscreen via minimal exit button
  await page.getByTestId('ttt-exit-fullscreen').click();
  await page.waitForTimeout(300);
  const tttRestored = await page.locator('text=Scoreboard & Controls').count();

  // Mobile responsive check (390x844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const tttMobile = await measureTtt();
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

  console.log(
    JSON.stringify(
      {
        chessBefore,
        chessAfterMove,
        chessFullscreen,
        chessCtrlHidden,
        chessRestored,
        tttBefore,
        tttAfterMove,
        tttFullscreen,
        tttCtrlHidden,
        tttRestored,
        tttMobile,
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
}
