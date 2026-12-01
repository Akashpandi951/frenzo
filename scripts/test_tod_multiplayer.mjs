import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(String.raw`C:\Users\Akash\AppData\Local\npm-cache\_npx\e41f203b7505f1fb\node_modules\playwright`);

const URL = 'http://[::1]:4000';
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
  await page.fill('#reg-user', `${tag}_${Date.now().toString().slice(-5)}`);
  await page.fill('#reg-display', tag.toUpperCase());
  await page.fill('#reg-email', `${tag}_${Date.now().toString().slice(-5)}@frenzo.test`);
  await page.fill('#reg-pw', 'FrenzoPass123!');
  await page.fill('#reg-cpw', 'FrenzoPass123!');
  await page.getByRole('button', { name: /Create FRENZO Account/i }).click();
  await page.waitForSelector('text=Online Multiplayer Rooms', { timeout: 8000 });
}

try {
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  for (const p of [pageA, pageB]) {
    p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    p.on('pageerror', (e) => pageErrors.push(e.message));
  }

  await Promise.all([registerPlayer(pageA, 'toda'), registerPlayer(pageB, 'todb')]);

  // Player A creates room, Player B joins
  await pageA.getByRole('button', { name: /Create Room/i }).click();
  await pageA.waitForSelector('text=PRIVATE MULTIPLAYER ROOM');
  const roomCode = (await pageA.locator('.fz-display.fz-mono').first().innerText()).trim();

  await pageB.fill('[aria-label="Enter 6-digit Room ID"]', roomCode);
  await pageB.getByRole('button', { name: /Join Room/i }).click();
  await pageB.waitForSelector('text=Waiting for Room Owner to Select a Game');

  // Player A invites Player B to Truth or Dare
  const todCard = pageA.locator('.fz-card-pad', { hasText: 'TRUTH OR DARE' });
  await todCard.getByRole('button', { name: /Invite & Play/i }).click();

  await pageB.waitForSelector('text=Incoming Game Invitation!');
  await pageB.getByRole('button', { name: /^Accept$/i }).click();

  await Promise.all([
    pageA.waitForSelector('[data-testid="tod-roll-spin"]'),
    pageB.waitForSelector('[data-testid="tod-roll-spin"]'),
  ]);

  // Roll Dice & Spin Bottle
  await pageA.getByTestId('tod-roll-spin').click();
  await Promise.all([
    pageA.waitForSelector('text=Victim:'),
    pageB.waitForSelector('text=Victim:'),
  ]);

  const aIsSelector = (await pageA.locator('text=Choose Truth or Dare for your opponent!').count()) > 0;
  const bIsSelector = (await pageB.locator('text=Choose Truth or Dare for your opponent!').count()) > 0;
  if (aIsSelector === bIsSelector) {
    throw new Error(`Expected exactly one selector! aIsSelector=${aIsSelector}, bIsSelector=${bIsSelector}`);
  }

  const selectorPage = aIsSelector ? pageA : pageB;
  const victimPage = aIsSelector ? pageB : pageA;

  // Victim must NOT see active TRUTH/DARE buttons
  const victimTruthBtns = await victimPage.getByTestId('tod-choose-truth').count();
  const victimDareBtns = await victimPage.getByTestId('tod-choose-dare').count();
  if (victimTruthBtns !== 0 || victimDareBtns !== 0) {
    throw new Error('Victim saw active Truth/Dare selection buttons!');
  }

  // Opponent selects TRUTH
  await selectorPage.getByTestId('tod-choose-truth').click();
  await victimPage.waitForSelector('text=YOUR OPPONENT SELECTED TRUTH FOR YOU!');
  await victimPage.waitForSelector('text=You must answer a Truth question.');

  // Refresh Victim page -> verify reconnect restores the exact round & selection result!
  await victimPage.reload({ waitUntil: 'domcontentloaded' });
  await victimPage.waitForSelector('text=YOUR OPPONENT SELECTED TRUTH FOR YOU!', { timeout: 8000 });

  // Complete round & verify next round resets cleanly
  await victimPage.getByRole('button', { name: /Mark Completed/i }).click();
  await Promise.all([
    pageA.waitForSelector('text=Round 2'),
    pageB.waitForSelector('text=Round 2'),
  ]);

  console.log(
    JSON.stringify(
      {
        roomCode,
        aIsSelector,
        bIsSelector,
        victimSawSelectionButtons: victimTruthBtns + victimDareBtns,
        victimPromptSynced: true,
        refreshRestoredState: true,
        nextRoundStarted: true,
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
