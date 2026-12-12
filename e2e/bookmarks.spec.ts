import { expect, importArcSample, PAGE, readSidebar, test } from './fixtures';

test.use({ grantOptionalPermissions: true });

test('imports bookmarks below what is already in the sidebar', async ({ context, extensionId, worker, panel }) => {
  await importArcSample(context, extensionId);
  await expect(panel.locator('.pinned .row', { hasText: 'News page' })).toBeVisible();
  const before = await readSidebar(worker);

  const barTitle = await worker.evaluate(async (url) => {
    const [root] = await chrome.bookmarks.getTree();
    const bar = root!.children![0]!;
    await chrome.bookmarks.create({ parentId: bar.id, title: 'Recipes', url });
    const folder = await chrome.bookmarks.create({ parentId: bar.id, title: 'Trips' });
    await chrome.bookmarks.create({ parentId: folder.id, title: 'Trains', url });
    await chrome.bookmarks.create({ parentId: folder.id, title: 'Script', url: 'javascript:alert(1)' });
    return bar.title;
  }, PAGE('recipes'));

  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByRole('button', { name: 'Import bookmarks' }).click();
  await expect(options.getByText('Added 2 bookmarks and 2 folders. 1 script left out.')).toBeVisible();

  const after = await readSidebar(worker);
  expect(after.favorites).toEqual(before.favorites);
  expect(after.pinned.slice(0, -1)).toEqual(before.pinned);

  await panel.bringToFront();
  const row = (title: string) => panel.locator('.pinned .row', { hasText: title });
  await expect(row('Recipes')).toHaveCount(0); // collapsed
  await row(barTitle).click();
  await expect(row('Recipes')).toBeVisible();
  await row('Trips').click();
  await expect(row('Trains')).toBeVisible();
  await expect(row('Script')).toHaveCount(0);

  const opened = context.waitForEvent('page');
  await row('Recipes').click();
  await (await opened).waitForURL(PAGE('recipes'));
});
