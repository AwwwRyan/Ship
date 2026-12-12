// M6 done-when: the demo repo, shipped from the landing page with no extra input, is LIVE in
// under 2 minutes. Needs GitHub and Docker; skipped offline (or with SHIP_E2E_OFFLINE=1).
import { expect, test } from '@playwright/test';
import { shotPath } from './shots';

const LIVE_WITHIN_MS = 2 * 60_000;

test('the demo repo ships from the landing page and is live in under 2 minutes', async ({ page, context }) => {
  const online =
    !process.env.SHIP_E2E_OFFLINE &&
    (await fetch('https://api.github.com/', { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then(
      () => true,
      () => false,
    ));
  test.skip(!online, 'GitHub is not reachable (offline)');

  await page.goto('/');
  await expect(page.getByLabel('Public repository')).toHaveValue('github.com/AwwwRyan/ship-demo');
  const started = Date.now();
  await page.getByRole('button', { name: 'Ship it' }).click();
  await page.waitForURL(/\/d\/[a-z0-9]{4}$/);
  const id = new URL(page.url()).pathname.slice(3);

  await expect(page.locator('.manifest .stamp')).toHaveText('LIVE', { timeout: LIVE_WITHIN_MS });
  const took = Date.now() - started;
  console.log(`demo repo LIVE in ${(took / 1000).toFixed(1)} s`);
  expect(took).toBeLessThan(LIVE_WITHIN_MS);
  await expect(page.locator('.log__line').first()).toContainText('Fetching AwwwRyan/ship-demo@default branch');

  const url = await page.locator('.manifest__visit').getAttribute('href');
  expect(url).toMatch(/^http:\/\/ship-demo-[a-z0-9]{4}\.ship\.localhost:3001$/);
  const site = await context.newPage();
  const errors: string[] = [];
  site.on('pageerror', (err) => errors.push(err.message));
  site.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon/.test(msg.location().url)) errors.push(msg.text());
  });
  const res = (await site.goto(url!))!;
  expect(res.headers()['content-security-policy']).toBe('sandbox allow-scripts allow-popups');
  await expect(site.getByRole('heading', { name: /Shipped by Ship\./ })).toBeVisible();
  // The page reads its id and departure from the badge tag Ship injected.
  await expect(site.getByText(`#${id}`)).toBeVisible();
  await expect(site.locator('.field__clock')).toHaveText(/^23:5\d:\d\d$/);
  await expect(site.getByRole('link', { name: 'Ship your own site' })).toHaveAttribute('href', 'https://ship.aryansrivastava.dev');
  await expect(site.getByRole('link', { name: 'Who built Ship' })).toHaveAttribute('href', 'https://aryansrivastava.dev');
  await site.evaluate(() => document.fonts.ready);
  for (const width of [1280, 390]) {
    await site.setViewportSize({ width, height: width > 700 ? 900 : 844 });
    // A viewport as tall as the page, so the fixed badge sits in the footer's reserved space,
    // not where a stitched full-page capture would paint it.
    const height = await site.evaluate(() => document.documentElement.scrollHeight);
    await site.setViewportSize({ width, height });
    const path = shotPath('m6', `demo-site-${width}`);
    if (path) await site.screenshot({ path });
  }
  expect(errors).toEqual([]);
  await site.close();

  // M8: Redeploy rebuilds in place: same subdomain, same departure.
  const before = await (await page.request.get(`/api/deployments/${id}`)).json();
  await page.getByRole('button', { name: 'Redeploy' }).click();
  await expect(page.getByText('The current version stays live until the new one is ready.')).toBeVisible();
  await expect(page.getByText('The current version stays live until the new one is ready.')).toBeHidden({
    timeout: LIVE_WITHIN_MS,
  });
  await expect(page.locator('.manifest .stamp')).toHaveText('LIVE');
  const after = await (await page.request.get(`/api/deployments/${id}`)).json();
  expect(after.status).toBe('live');
  expect(after.error).toBeNull();
  expect(after.label).toBe(before.label);
  expect(after.expiresAt).toBe(before.expiresAt);
  await expect(page.locator('.manifest__visit')).toHaveAttribute('href', url!);

  // Frees the slot for the M5 tests that follow (3 live sites per person).
  await page.getByRole('button', { name: 'Scuttle' }).click();
  await page.getByRole('button', { name: 'Scuttle it' }).click();
  await expect(page.locator('.manifest .stamp')).toHaveText('SCUTTLED');
});

test('Try again on a failed repo build ships the same source as a new deployment', async ({ page }) => {
  const online =
    !process.env.SHIP_E2E_OFFLINE &&
    (await fetch('https://api.github.com/', { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then(
      () => true,
      () => false,
    ));
  test.skip(!online, 'GitHub is not reachable (offline)');

  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByLabel('Root folder').fill('missing');
  await page.getByRole('button', { name: 'Ship it' }).click();
  await page.waitForURL(/\/d\/[a-z0-9]{4}$/);
  const first = new URL(page.url()).pathname.slice(3);
  await expect(page.locator('.manifest .stamp')).toHaveText('FAILED', { timeout: LIVE_WITHIN_MS });
  await expect(page.locator('.manifest__reason')).toHaveText("There's no /missing folder in this repo.");

  await page.getByRole('button', { name: 'Try again' }).click();
  await page.waitForURL((u) => /^\/d\/[a-z0-9]{4}$/.test(u.pathname) && u.pathname.slice(3) !== first);
  await expect(page.locator('.manifest .stamp')).toHaveText('FAILED', { timeout: LIVE_WITHIN_MS });
  const [a, b] = await Promise.all(
    [first, new URL(page.url()).pathname.slice(3)].map(async (id) =>
      (await page.request.get(`/api/deployments/${id}`)).json(),
    ),
  );
  expect(b.sourceType).toBe(a.sourceType);
  expect(b.origin).toBe(a.origin);
  expect(b.root).toBe(a.root);
  expect(b.branch).toBe(a.branch);
});
