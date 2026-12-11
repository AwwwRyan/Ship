// M5 end to end: landing → upload → live log → LIVE → the site, on the real dev stack.
// vite-react and cra need Docker (BUILDS_DIR in WSL2 on Windows, ARCHITECTURE 9).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { LineEvent, PublicDeployment } from '@ship/shared';
import { makeZip } from '../../api/src/test/makeZip';

const FIXTURES = join(import.meta.dirname, '../../../fixtures');
const SHOTS = join(import.meta.dirname, '../../../docs/screenshots/m5');
const WIDTHS = [1280, 390, 360];
const BUILD_MS = 5 * 60_000;

/** A fixture folder as an OS would zip it: everything under one top-level folder. */
function zipOf(name: string) {
  const dir = join(FIXTURES, name);
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => {
      const path = join(e.parentPath, e.name);
      return { name: `${name}/${relative(dir, path).replace(/\\/g, '/')}`, data: readFileSync(path) };
    });
  return makeZip(entries);
}

async function shoot(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width > 700 ? 900 : 844 });
    // Let the landing → build view transition (and any stamp thunk) finish first.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const log = page.locator('.log__body');
    if (await log.count()) {
      // Untouched, the log stays on its last line at every width.
      await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeHidden();
      await expect
        .poll(() => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
        .toBeLessThan(2);
    }
    await page.screenshot({ path: join(SHOTS, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function ship(page: Page, fixture: string, name: string): Promise<string> {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Upload zip' }).click();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: `${fixture}.zip`, mimeType: 'application/zip', buffer: zipOf(fixture) });
  await page.getByLabel('Project name').fill(name);
  await page.getByRole('button', { name: 'Ship it' }).click();
  await page.waitForURL(/\/d\/[a-z0-9]{4}$/);
  return new URL(page.url()).pathname.slice(3);
}

const stamp = (page: Page) => page.locator('.manifest .stamp');

/** Opens the deployed site, checks the sandbox headers, the content and the badge. */
async function checkSite(page: Page, id: string, heading: string) {
  const url = await page.locator('.manifest__visit').getAttribute('href');
  expect(url).toMatch(/^http:\/\/[a-z0-9-]+\.ship\.localhost:3001$/);

  const site = await page.context().newPage();
  // The badge's shadow root is closed; open it in tests only, so locators can reach inside.
  await site.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      return attach.call(this, { ...init, mode: 'open' });
    };
  });
  const errors: string[] = [];
  site.on('pageerror', (err) => errors.push(err.message));
  site.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon/.test(msg.location().url)) errors.push(msg.text());
  });
  // The browser's own response: Node's resolver doesn't map *.localhost to loopback, Chromium does.
  const res = (await site.goto(url!))!;
  expect(res.status()).toBe(200);
  expect(res.headers()['content-security-policy']).toBe('sandbox allow-scripts allow-popups');
  expect(res.headers()['access-control-allow-origin']).toBe('*');
  expect(res.headers()['x-robots-tag']).toBe('noindex, nofollow');
  await expect(site.getByRole('heading', { name: heading })).toBeVisible();

  const link = site.locator('ship-badge').getByRole('link');
  await expect(link).toHaveText(/^Shipped with Ship · departs in 2[34]:\d\d$/);
  await expect(link).toHaveAttribute('href', `http://localhost:5173/d/${id}`);
  await site.locator('ship-badge').getByRole('button', { name: 'Hide the Ship badge' }).click();
  await expect(link).toBeHidden();
  await site.locator('ship-badge').getByRole('button', { name: 'Show the Ship badge' }).click();
  await expect(link).toBeVisible();
  expect(errors).toEqual([]);
  await site.close();
}

test.describe.configure({ mode: 'serial' });

test('static zip: landing → build view → LIVE → the site opens with its badge', async ({ page, context }) => {
  const id = await ship(page, 'static', 'static-fixture');
  await expect(page.getByRole('heading', { name: 'build log' })).toBeVisible();
  await expect(stamp(page)).toHaveText('LIVE', { timeout: 60_000 });
  await expect(page.locator('.log__line').last()).toContainText('Live at http://static-fixture-');
  await expect(page.locator('.manifest__countdown')).toHaveText(/^23:5\d:\d\d$/);
  await expect(page.getByText('Sites run in a sandbox.')).toBeVisible();

  // Visit site opens the deployment in a new tab.
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('link', { name: 'Visit site' }).click(),
  ]);
  await popup.waitForLoadState();
  expect(popup.url()).toMatch(/^http:\/\/static-fixture-[a-z0-9]{4}\.ship\.localhost:3001\/$/);
  await popup.close();

  // /d/:id loads directly too, with the stored log.
  await page.goto(`/d/${id}`);
  await expect(stamp(page)).toHaveText('LIVE');
  await expect(page.locator('.log__line').first()).toContainText('Unpacking static.zip');

  // Scuttle: this browser holds the token.
  await page.getByRole('button', { name: 'Scuttle' }).click();
  await expect(page.getByRole('dialog')).toContainText("Delete this site now? This can't be undone.");
  await page.getByRole('button', { name: 'Scuttle it' }).click();
  await expect(stamp(page)).toHaveText('SCUTTLED');
});

test('cra zip builds in the sandbox and renders under the CSP sandbox', async ({ page }) => {
  const id = await ship(page, 'cra', 'cra-fixture');
  // Mid-build: the install step streams for a while.
  // The header times the current step; shoot once it has run a while (heartbeats come after 15 s of quiet).
  await expect(page.locator('.log__status')).toHaveText(/^(Installing dependencies|Building) · (0:[2-5]\d|[1-9]\d*:\d\d)$/, {
    timeout: 90_000,
  });
  await expect(page.locator('.manifest')).toHaveAttribute('data-active', 'true');
  await expect(page.locator('.log__line[data-current]')).toHaveCount(1);
  await shoot(page, 'building');

  await expect(stamp(page)).toHaveText('LIVE', { timeout: BUILD_MS });
  await expect(page.locator('.manifest')).not.toHaveAttribute('data-active');
  await shoot(page, 'live');
  // npm's warnings stay in the log, in the muted color.
  await expect(page.locator('.log__line[data-muted]').filter({ hasText: /^.*npm warn/ }).first()).toBeAttached();
  await checkSite(page, id, 'cra fixture');
});

test('vite-react zip builds and renders under the CSP sandbox', async ({ page }) => {
  const id = await ship(page, 'vite-react', 'vite-react-fixture');
  await expect(stamp(page)).toHaveText('LIVE', { timeout: BUILD_MS });
  await checkSite(page, id, 'vite-react fixture');
});

test('a failed build marks its step, and Try again returns to the zip form', async ({ page }) => {
  await ship(page, 'nextjs', 'nextjs-fixture');
  await expect(stamp(page)).toHaveText('FAILED', { timeout: 60_000 });
  await expect(page.locator('.manifest__reason')).toHaveText(/^Next\.js apps aren't supported yet/);
  await expect(page.locator('.log__status')).toHaveText('Failed at detect');
  await expect(page.locator('.manifest__field').filter({ hasText: 'Cargo' })).toContainText('Next.js');
  await expect(page.locator('.log__line[data-failed]').last()).toHaveAttribute('data-error', 'true');
  await shoot(page, 'failed');

  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('tab', { name: 'Upload zip' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Project name')).toHaveValue('nextjs-fixture');
});

test('a departed shipment shows its stamp and saved log', async ({ page }) => {
  // Departure is the M8 expiry job; the API responses are stubbed here to show the page.
  const hour = 3_600_000;
  const liveAt = Date.now() - 25 * hour;
  const departed: PublicDeployment = {
    id: 'dprt',
    label: 'portfolio-dprt',
    url: 'http://portfolio-dprt.ship.localhost:3001',
    sourceType: 'zip',
    origin: 'portfolio.zip',
    branch: null,
    root: '/',
    framework: 'vite',
    status: 'departed',
    step: null,
    queuePosition: null,
    error: null,
    createdAt: liveAt - 60_000,
    liveAt,
    expiresAt: liveAt + 24 * hour,
    endedAt: liveAt + 24 * hour,
  };
  const texts: [LineEvent['step'], string][] = [
    ['fetch', 'Unpacking portfolio.zip'],
    ['fetch', 'Unpacked 14 files (212 KB)'],
    ['detect', 'Vite project, building with npm ci and npm run build'],
    ['install', 'added 31 packages in 9s'],
    ['build', 'vite v8.4.2 building for production...'],
    ['build', '✓ 32 modules transformed.'],
    ['build', '✓ built in 1.41s'],
    ['validate', '5 files, 188 KB'],
    ['publish', 'Live at http://portfolio-dprt.ship.localhost:3001'],
  ];
  const lines: LineEvent[] = texts.map(([step, text], i) => ({
    seq: i + 1,
    at: liveAt - 50_000 + i * 5000,
    step,
    text,
  }));
  const stream = [
    ...lines.map((l) => `id: ${l.seq}\nevent: line\ndata: ${JSON.stringify(l)}\n\n`),
    `event: status\ndata: ${JSON.stringify({ ...departed, serverNow: Date.now() })}\n\n`,
    `event: done\ndata: {"status":"departed"}\n\n`,
  ].join('');
  await page.route('**/api/deployments/dprt/events', (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: stream }),
  );
  await page.route('**/api/deployments/dprt', (route) => route.fulfill({ json: departed }));

  await page.goto('/d/dprt');
  await expect(stamp(page)).toHaveText('DEPARTED');
  await expect(page.locator('.log__line')).toHaveCount(lines.length);
  await expect(page.getByText('This shipment has departed.')).toBeVisible();
  await shoot(page, 'departed');
});

test('an unknown id shows not found', async ({ page }) => {
  await page.goto('/d/zzzz');
  await expect(page.getByRole('heading', { name: 'Nothing shipped here.' })).toBeVisible();
});

test('landing: skip link, steady tabs, repo URL check', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Repo URL' })).toBeVisible(); // rendered
  const skip = page.getByRole('link', { name: 'Skip to content' });
  expect((await skip.boundingBox())!.y).toBeLessThan(0); // off-screen until focused
  await shoot(page, 'landing');
  await page.mouse.move(0, 0);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();

  // Switching source tabs never moves what follows the form.
  const below = page.locator('#how-it-works');
  const top = () => below.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const start = await top();
  for (const tab of ['GitHub', 'Upload zip', 'Repo URL']) {
    await page.getByRole('tab', { name: tab }).click();
    expect(await top()).toBe(start);
  }

  const url = page.getByLabel('Public repository');
  await url.fill('gitlab.com/someone/site');
  await page.getByRole('button', { name: 'Ship it' }).click();
  await expect(page.getByRole('alert')).toHaveText("That doesn't look like a GitHub repo URL.");
  // A refusal from the API, in SPEC copy, without leaving the page (no GitHub call: the branch is invalid).
  await url.fill('https://github.com/AwwwRyan/ship-demo');
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByLabel('Branch').fill('a..b');
  await page.getByRole('button', { name: 'Ship it' }).click();
  await expect(page.getByRole('alert')).toHaveText("There's no branch called a..b in this repo.");
  expect(new URL(page.url()).pathname).toBe('/');
});
