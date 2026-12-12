import { expect, test } from './fixtures';

test('the import button can be closed for good, in every window', async ({ context, extensionId, panel }) => {
  const importButton = (page: typeof panel) => page.getByRole('button', { name: /^Import/ });
  const other = await context.newPage();
  await other.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(importButton(other)).toBeVisible();

  await panel.bringToFront();
  await panel.getByRole('button', { name: 'Dismiss' }).click();
  await expect(importButton(panel)).toHaveCount(0);
  await expect(importButton(other)).toHaveCount(0);

  await panel.reload();
  await expect(panel.locator('.new-tab')).toBeVisible();
  await expect(importButton(panel)).toHaveCount(0);
});
