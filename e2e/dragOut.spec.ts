import type { Page, Worker } from '@playwright/test';
import { drag, expect, importArcSample, PAGE, pointIn, queryTabs, readSidebar, test } from './fixtures';

type Tab = chrome.tabs.Tab & { id: number; splitViewId?: number };

/** The window's tabs in order, as page names; the two tabs of a split view are joined: "a|b". */
async function layout(worker: Worker, windowId: number) {
  const tabs = (await worker.evaluate((id) => chrome.tabs.query({ windowId: id }), windowId)) as Tab[];
  const names: string[] = [];
  let last: number | undefined;
  for (const t of tabs) {
    const name = (t.pendingUrl || t.url || '').split('/').pop()!;
    const split = t.splitViewId !== undefined && t.splitViewId !== -1 ? t.splitViewId : undefined;
    if (split !== undefined && split === last) names[names.length - 1] += `|${name}`;
    else names.push(name);
    last = split;
  }
  return names;
}

/** Opens a window with these pages, the last one showing. */
async function openWindow(worker: Worker, ...names: string[]) {
  const id = await worker.evaluate(async (urls) => (await chrome.windows.create({ url: urls, width: 1000, height: 700 }))!.id!, names.map(PAGE));
  await worker.evaluate(async (windowId) => {
    const tabs = await chrome.tabs.query({ windowId });
    await chrome.tabs.update(tabs[tabs.length - 1]!.id!, { active: true });
  }, id);
  await expect.poll(async () => (await layout(worker, id)).join()).toBe(names.join());
  await worker.evaluate(async (windowId) => {
    while ((await chrome.tabs.query({ windowId, status: 'loading' })).length) await new Promise((r) => setTimeout(r, 50));
  }, id);
  return id;
}

const tabId = async (worker: Worker, name: string) => (await queryTabs(worker, { url: PAGE(name) }))[0]!.id!;

/** Releases something over a window's page at `fx` (0 = left edge, 1 = right edge), as the panel reports it. */
async function dropOn(panel: Page, source: { tabId: number } | { itemId: string }, windowId: number, target: number, fx: number) {
  const reply = await panel.evaluate(
    async ([source, windowId, target, fx]) => {
      const w = await chrome.windows.get(target);
      const point = { x: w.left! + w.width! * fx, y: w.top! + w.height! / 2 };
      // Overlapping test windows: make the target the one on top.
      if (target !== windowId) await chrome.windows.update(target, { focused: true });
      return chrome.runtime.sendMessage({ type: 'dropOut', source, windowId, point });
    },
    [source, windowId, target, fx] as const,
  );
  expect(reply).toMatchObject({ ok: true });
}

/** Moves two windows apart as far as the small test screen allows: only `to` covers x 500-800. */
async function apart(worker: Worker, from: number, to: number) {
  await worker.evaluate(async ([from, to]) => {
    await chrome.windows.update(from!, { left: 0, top: 0, width: 500, height: 500 });
    await chrome.windows.update(to!, { left: 300, top: 0, width: 500, height: 500 });
  }, [from, to]);
}

test.describe('dropping a tab on a page', () => {
  test('splits it with the tab showing, on the half it was dropped on', async ({ worker, panel }) => {
    const win = await openWindow(worker, 'a', 'b', 'c');
    await dropOn(panel, { tabId: await tabId(worker, 'a') }, win, win, 0.9);
    expect(await layout(worker, win)).toEqual(['b', 'c|a']);

    const other = await openWindow(worker, 'd', 'e', 'f');
    await dropOn(panel, { tabId: await tabId(worker, 'd') }, other, other, 0.1);
    expect(await layout(worker, other)).toEqual(['e', 'd|f']);
  });

  test('replaces the tab it was dropped on in a window that is already split', async ({ worker, panel }) => {
    const win = await openWindow(worker, 'a', 'b', 'c', 'd');
    await dropOn(panel, { tabId: await tabId(worker, 'a') }, win, win, 0.9); // d|a
    await dropOn(panel, { tabId: await tabId(worker, 'b') }, win, win, 0.1); // replaces d
    expect(await layout(worker, win)).toEqual(['c', 'd', 'b|a']);
    await dropOn(panel, { tabId: await tabId(worker, 'c') }, win, win, 0.9); // replaces a
    expect(await layout(worker, win)).toEqual(['d', 'b|c', 'a']);
  });

  test('does nothing for a tab already showing there', async ({ worker, panel }) => {
    const win = await openWindow(worker, 'a', 'b');
    await dropOn(panel, { tabId: await tabId(worker, 'b') }, win, win, 0.1);
    expect(await layout(worker, win)).toEqual(['a', 'b']);
    await dropOn(panel, { tabId: await tabId(worker, 'a') }, win, win, 0.9);
    await dropOn(panel, { tabId: await tabId(worker, 'a') }, win, win, 0.1);
    expect(await layout(worker, win)).toEqual(['b|a']);
  });

  test('moves a tab dropped on another window there and splits it', async ({ worker, panel }) => {
    const from = await openWindow(worker, 'a', 'b');
    const to = await openWindow(worker, 'c', 'd');
    await apart(worker, from, to);
    await dropOn(panel, { tabId: await tabId(worker, 'a') }, from, to, 0.9);
    expect(await layout(worker, from)).toEqual(['b']);
    expect(await layout(worker, to)).toEqual(['c', 'd|a']);
  });

  test('opens an item without a tab in the split, on either side, and links it', async ({ context, extensionId, worker, panel }) => {
    await importArcSample(context, extensionId);
    const { nodes } = await readSidebar(worker);
    const item = (title: string) => Object.entries(nodes).find(([, n]) => n.title === title)![0];
    const win = await openWindow(worker, 'a', 'b');
    await dropOn(panel, { itemId: item('News page') }, win, win, 0.1);
    await expect.poll(() => layout(worker, win)).toEqual(['a', 'news|b']);
    await dropOn(panel, { itemId: item('Docs page') }, win, win, 0.9);
    await expect.poll(() => layout(worker, win)).toEqual(['a', 'news|docs', 'b']);
    const links = await worker.evaluate(async () => (await chrome.storage.session.get('links')).links as Record<string, { itemId: string }>);
    expect(Object.values(links).map((l) => l.itemId).sort()).toEqual([item('News page'), item('Docs page')].sort());
  });
});

test('dragging a tab into another window’s sidebar moves it there, at that position', async ({ context, extensionId, worker, panel }) => {
  await importArcSample(context, extensionId);
  const from = await openWindow(worker, 'a', 'b');
  const id = await tabId(worker, 'a');
  // Two panels can't share one mouse in Playwright, so announce the drag the way the other window's panel does.
  const dropFromElsewhere = async (source: object, selector: string, fy: number) => {
    const point = await pointIn(panel, panel.locator(selector).first(), fy);
    await context.serviceWorkers()[0]!.evaluate(
      ({ source, windowId }) => new BroadcastChannel('sidebar-drag').postMessage({ type: 'start', drag: { source, windowId, incognito: false } }),
      { source, windowId: from },
    );
    await panel.waitForTimeout(100);
    await panel.evaluate(({ x, y }) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('application/x-sidebar-drag', 'x');
      const target = document.elementFromPoint(x, y)!;
      for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer }));
    }, point);
  };
  const here = (await panel.evaluate(() => chrome.windows.getCurrent())).id!;

  await dropFromElsewhere({ kind: 'tab', tabId: id }, '.tabs .row.tab', 0.1);
  await expect.poll(async () => (await layout(worker, here)).includes('a')).toBe(true);
  expect(await layout(worker, from)).toEqual(['b']);

  await openWindow(worker, 'x');
  const more = await worker.evaluate(async ([windowId, url]) => (await chrome.tabs.create({ windowId: windowId as number, url: url as string })).id!, [from, PAGE('saved')]);
  await dropFromElsewhere({ kind: 'tab', tabId: more }, '.pinned .row.folder', 0.5);
  await expect.poll(async () => (await worker.evaluate((id) => chrome.tabs.get(id), more)).windowId).toBe(here);
  await expect.poll(async () => Object.values((await readSidebar(worker)).nodes).some((n) => n.url === PAGE('saved'))).toBe(true);
  await expect(panel.locator('.tabs .row', { hasText: 'Saved page' })).toHaveCount(0);
});

test('a tab dragged back to its own place stays put', async ({ context, worker, panel }) => {
  await (await context.newPage()).goto(PAGE('extra'));
  await panel.bringToFront();
  const before = (await worker.evaluate(() => chrome.tabs.query({}))).map((t) => `${t.windowId}:${t.id}`);
  const at = await pointIn(panel, panel.locator('.tabs .row', { hasText: 'Extra page' }));
  await drag(panel, at, { x: at.x + 20, y: at.y });
  await panel.waitForTimeout(400);
  expect((await worker.evaluate(() => chrome.tabs.query({}))).map((t) => `${t.windowId}:${t.id}`)).toEqual(before);
  await expect(panel.locator('.dragging')).toHaveCount(0);
});
