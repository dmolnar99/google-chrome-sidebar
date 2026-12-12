/// <reference types="chrome" />
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

export const PAGE = (name: string) => `http://localhost:4317/page/${name}`;
const EXTENSION = path.resolve('.output/chrome-mv3');

/**
 * Copies the built extension with its optional permissions made required. Playwright can't click
 * Chrome's permission prompt, and Chrome skips it for permissions the extension already has.
 */
function withOptionalPermissionsGranted(dir: string) {
  fs.cpSync(EXTENSION, dir, { recursive: true });
  const file = path.join(dir, 'manifest.json');
  const { optional_permissions = [], ...manifest } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...manifest, permissions: [...manifest.permissions, ...optional_permissions] }));
  return dir;
}

interface Fixtures {
  /** Set with `test.use` to start with the optional permissions already granted. */
  grantOptionalPermissions: boolean;
  context: BrowserContext;
  worker: Worker;
  extensionId: string;
  /** The side panel, opened as a page (Playwright can't reach Chrome's real side panel UI). */
  panel: Page;
}

export const test = base.extend<Fixtures>({
  grantOptionalPermissions: [false, { option: true }],
  context: async ({ grantOptionalPermissions }, use, testInfo) => {
    const extension = grantOptionalPermissions ? withOptionalPermissionsGranted(testInfo.outputPath('extension')) : EXTENSION;
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    await use(context);
    await context.close();
  },
  worker: async ({ context }, use) => {
    await use(context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker')));
  },
  extensionId: async ({ worker }, use) => {
    await use(new URL(worker.url()).host);
  },
  panel: async ({ context, extensionId }, use) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await use(page);
  },
});

export { expect };

/** Imports e2e/fixtures/arc-sample.json through the settings page, like a user would. */
export async function importArcSample(context: BrowserContext, extensionId: string) {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  options.on('dialog', (d) => d.accept());
  await options.locator('input[type=file]').first().setInputFiles(path.resolve('e2e/fixtures/arc-sample.json'));
  await options.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(options.getByText('Imported.')).toBeVisible();
  await options.close();
}

/** Chrome's view of the tabs, straight from the extension's service worker. */
export function queryTabs(worker: Worker, query: { url?: string; pinned?: boolean } = {}) {
  return worker.evaluate((q) => chrome.tabs.query(q), query);
}

export function readSidebar(worker: Worker) {
  return worker.evaluate(async () => (await chrome.storage.local.get('sidebar')).sidebar as {
    favorites: string[];
    pinned: string[];
    nodes: Record<string, { kind: string; title: string; url?: string; childIds?: string[] }>;
  });
}

/** Drags with real pointer events, in small steps so dnd-kit picks up the movement. */
export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
  }
  await page.waitForTimeout(50);
  await page.mouse.up();
}

/** A point inside an element: `fy` is the vertical fraction (0 = top edge, 1 = bottom). */
export async function pointIn(page: Page, selector: ReturnType<Page['locator']>, fy = 0.5) {
  const box = (await selector.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height * fy };
}
