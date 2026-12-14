import { expect, test, type Page } from '@playwright/test';

/**
 * End-to-end checks of the example game with the Mock Provider.
 * No real ad network is contacted: every request leaving the page is asserted to be same-origin.
 */
async function open(page: Page) {
  const external: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost:4173')) external.push(r.url()); });
  await page.goto('/');
  return external;
}

async function acceptConsent(page: Page) {
  await page.getByTestId('consent-accept').click();
  await expect(page.getByTestId('consent')).toBeHidden();
}

test('consent gate: no rewarded entry point until consent is given', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('diag-rewarded')).toHaveText('CONSENT_REQUIRED');
  await expect(page.getByTestId('rewarded')).toHaveCount(0);
  // First-party cross promotion needs no third-party consent and is clearly labelled.
  await expect(page.getByTestId('house-ad')).toContainText('Our own promotion');
  await acceptConsent(page);
  await expect(page.getByTestId('rewarded')).toBeVisible();
});

test('declining consent keeps third-party ads off', async ({ page }) => {
  await open(page);
  await page.getByTestId('consent-deny').click();
  await expect(page.getByTestId('diag-rewarded')).toHaveText('CONSENT_REQUIRED');
  await expect(page.getByTestId('rewarded')).toHaveCount(0);
});

test('no ad of any kind appears during gameplay', async ({ page }) => {
  const external = await open(page);
  await acceptConsent(page);
  await page.getByTestId('play').click();
  await expect(page.getByTestId('diag-context')).toHaveText('gameplay');
  await expect(page.getByTestId('diag-rewarded')).toHaveText('ACTIVE_GAMEPLAY');
  for (let i = 0; i < 10; i++) await page.getByTestId('tap').click();
  await expect(page.getByTestId('rewarded')).toHaveCount(0);
  await expect(page.getByTestId('ad-overlay')).toHaveCount(0);
  await expect(page.getByTestId('house-ad')).toHaveCount(0);
  await expect(page.getByTestId('final-score')).toHaveText('10', { timeout: 10_000 });
  // Interstitials are off in the first release, and new users are protected regardless.
  await expect(page.getByTestId('diag-interstitial')).toHaveText('ADS_DISABLED');
  await expect(page.getByTestId('ad-overlay')).toHaveCount(0);
  expect(external).toEqual([]);
});

test('rewarded ad: reward granted once on completion, not on early close', async ({ page }) => {
  const external = await open(page);
  await acceptConsent(page);
  await page.getByTestId('rewarded').click();
  await expect(page.getByTestId('ad-overlay')).toContainText('TEST AD');
  await expect(page.locator('body')).toHaveClass(/ad-playing/); // onAdStart fired (game can pause audio)
  await page.getByTestId('ad-complete').click();
  await expect(page.getByTestId('ad-overlay')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveClass(/ad-playing/); // onAdEnd restored state
  await expect(page.getByTestId('coins')).toHaveText('🪙 10');
  await expect(page.getByTestId('diag-rewarded-count')).toHaveText('1');

  await page.getByTestId('rewarded').click();
  await page.getByTestId('ad-close').click();
  await expect(page.getByTestId('coins')).toHaveText('🪙 10');
  await expect(page.getByTestId('diag-rewarded-count')).toHaveText('2'); // impression counted, reward not granted
  expect(external).toEqual([]);
});

test('daily rewarded limit hides the entry point and survives a reload', async ({ page }) => {
  await open(page);
  await acceptConsent(page);
  for (let i = 0; i < 5; i++) {
    await page.getByTestId('rewarded').click();
    await page.getByTestId('ad-complete').click();
    await expect(page.getByTestId('ad-overlay')).toHaveCount(0);
  }
  await expect(page.getByTestId('coins')).toHaveText('🪙 50');
  await expect(page.getByTestId('diag-rewarded')).toHaveText('DAILY_LIMIT_REACHED');
  await expect(page.getByTestId('rewarded')).toHaveCount(0);
  await page.reload();
  await acceptConsent(page);
  await expect(page.getByTestId('diag-rewarded')).toHaveText('DAILY_LIMIT_REACHED');
  await expect(page.getByTestId('rewarded')).toHaveCount(0);
});
