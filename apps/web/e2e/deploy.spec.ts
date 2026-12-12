// M5 end to end: landing → upload → live log → LIVE → the site, on the real dev stack.
// vite-react and cra need Docker (BUILDS_DIR in WSL2 on Windows, ARCHITECTURE 9).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { makeZip } from '../../api/src/test/makeZip';
import { shotPath } from './shots';

const FIXTURES = join(import.meta.dirname, '../../../fixtures');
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

async function shoot(page: Page, name: string, milestone = 'm5', widths = WIDTHS) {
  for (const width of widths) {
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
    const path = shotPath(milestone, `${name}-${width}`);
    if (path) await page.screenshot({ path, fullPage: true });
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

/** One statement on this run's e2e database (the API has it open too; SQLite allows that). */
function sql(statement: string, ...params: unknown[]) {
  const db = new Database(join(process.cwd(), '.data/e2e', process.env.SHIP_E2E_RUN!, 'data/ship.db'));
  try {
    db.prepare(statement).run(...params);
  } finally {
    db.close();
  }
}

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

test('a site departs for real: the expiry job deletes it, the subdomain says departed (404), /d/:id keeps the log', async ({ page }) => {
  const id = await ship(page, 'static', 'departing-fixture');
  await expect(stamp(page)).toHaveText('LIVE', { timeout: 60_000 });
  const url = (await page.locator('.manifest__visit').getAttribute('href'))!;

  // Bring its departure a few seconds closer; the e2e API runs the expiry job every 5 s.
  sql('UPDATE deployments SET expires_at = ? WHERE id = ?', Date.now() + 3000, id);

  const site = await page.context().newPage();
  await expect
    .poll(async () => (await site.goto(url))!.status(), { timeout: 30_000, intervals: [1000] })
    .toBe(404);
  await expect(site.getByRole('heading', { name: 'This shipment has departed.' })).toBeVisible();
  // Its fonts load (200), so the page renders in the Manifest type, not a fallback.
  expect(await site.evaluate(() => document.fonts.check('96px "Saira Stencil One"'))).toBe(true);
  for (const width of WIDTHS) {
    await site.setViewportSize({ width, height: width > 700 ? 900 : 844 });
    const path = shotPath('m8', `departed-site-${width}`);
    if (path) await site.screenshot({ path });
  }
  await site.close();

  await page.goto(`/d/${id}`);
  await expect(stamp(page)).toHaveText('DEPARTED');
  await expect(page.getByText('This shipment has departed.')).toBeVisible();
  await expect(page.locator('.log__line').first()).toContainText('Unpacking static.zip');
  await expect(page.locator('.manifest__countdown')).toHaveText(/^Ended /);
  await shoot(page, 'departed');
});

test('My deployments: the header link, a ticket for each recent shipment, Scuttle only with the token', async ({ page }) => {
  // A fresh browser holds no tokens from the earlier tests; this one ships its own site.
  const own = await ship(page, 'static', 'mine-fixture');
  await expect(stamp(page)).toHaveText('LIVE', { timeout: BUILD_MS });
  await page.getByRole('link', { name: 'My deployments' }).click();
  await expect(page).toHaveURL('/mine');
  await expect(page.getByRole('heading', { name: 'My deployments', level: 1 })).toBeVisible();
  await expect(page.locator('.mine__limits')).toHaveText(/^\d of 3 live · \d+ builds? left today$/);

  const ticket = (label: RegExp) => page.locator('.ticket').filter({ has: page.getByRole('link', { name: label }) });
  // Earlier tests in this file: cra and vite live, nextjs failed, the static zips scuttled and departed.
  await expect(ticket(/^cra-fixture-/).locator('.stamp')).toHaveText(/^(LIVE|FINAL HOUR)$/);
  await expect(ticket(/^cra-fixture-/).locator('.ticket__value')).toHaveText(/^2[0-3]:\d\d:\d\d$/);
  await expect(ticket(/^nextjs-fixture-/).locator('.stamp')).toHaveText('FAILED');
  await expect(ticket(/^departing-fixture-/).locator('.stamp')).toHaveText('DEPARTED');
  await expect(ticket(/^static-fixture-/).first().locator('.stamp')).toHaveText('SCUTTLED');
  // Scuttle shows only on live tickets this browser holds the token for.
  await expect(ticket(/^mine-fixture-/).getByRole('button', { name: /^Scuttle mine-fixture-/ })).toBeVisible();
  await expect(ticket(/^cra-fixture-/).getByRole('button')).toHaveCount(0);
  await expect(ticket(/^departing-fixture-/).getByRole('button')).toHaveCount(0);
  await shoot(page, 'my-deployments', 'm8', [1280, 390]);

  // Scuttle from the ticket: confirm, and it moves to the ended list (frees the slot again).
  await ticket(/^mine-fixture-/).getByRole('button', { name: /^Scuttle/ }).click();
  await page.getByRole('button', { name: 'Scuttle it' }).click();
  await expect(ticket(/^mine-fixture-/).locator('.stamp')).toHaveText('SCUTTLED');
  expect((await (await page.request.get(`/api/deployments/${own}`)).json()).status).toBe('scuttled');

  // A ticket opens its shipment.
  await ticket(/^nextjs-fixture-/).getByRole('link').click();
  await expect(page).toHaveURL(/\/d\/[a-z0-9]{4}$/);
  await expect(stamp(page)).toHaveText('FAILED');
});

test('an unknown id shows not found', async ({ page }) => {
  await page.goto('/d/zzzz');
  await expect(page.getByRole('heading', { name: 'Nothing shipped here.' })).toBeVisible();
});

test('landing: skip link, steady tabs, repo URL check', async ({ page }) => {
  // The tests before this one used the day's 10 builds; this one checks the form, not the limit.
  sql('DELETE FROM build_attempts');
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
