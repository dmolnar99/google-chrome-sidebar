import { expect, PAGE, queryTabs, test } from './fixtures';

const loaded = (img: HTMLImageElement) => img.complete && img.naturalWidth > 0;

test('a tab still waiting for its page shows the site and a working icon', async ({ worker, panel }) => {
  await worker.evaluate(() => chrome.tabs.create({ url: 'http://localhost:4317/stalled/page', active: false }));
  const row = panel.locator('.tabs .row.tab', { hasText: /^localhost$/ });
  await expect(row).toBeVisible();
  await expect.poll(() => row.locator('img').evaluate(loaded)).toBe(true);
});

test('a site icon the panel may not load falls back to a working one', async ({ context, worker, panel }) => {
  await (await context.newPage()).goto(PAGE('private'));
  await expect.poll(async () => (await queryTabs(worker, { url: PAGE('private') }))[0]?.favIconUrl).toContain('private.svg');
  await panel.bringToFront();
  const row = panel.locator('.tabs .row.tab', { hasText: 'Private page' });
  await expect(row.locator('img')).toHaveAttribute('src', /_favicon/);
  await expect.poll(() => row.locator('img').evaluate(loaded)).toBe(true);
});
