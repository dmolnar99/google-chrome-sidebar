import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { linksStore } from '@/src/links/store';
import { sidebarStore } from '@/src/model/store';
import { addNode, emptyState } from '@/src/model/tree';
import type { SidebarState } from '@/src/model/types';
import { Controller } from './controller';

const URL_A = 'https://a.test/';

async function setup(): Promise<{ controller: Controller; windowId: number }> {
  let state: SidebarState = emptyState();
  state = addNode(state, { kind: 'item', id: 'a', title: 'A', url: URL_A }, 'pinned');
  state = addNode(state, { kind: 'folder', id: 'F', title: 'F', childIds: [], collapsed: false }, 'pinned');
  state = addNode(state, { kind: 'item', id: 'b', title: 'B', url: 'https://b.test/' }, 'F');
  await sidebarStore.setValue(state);
  const win = await fakeBrowser.windows.create({});
  const controller = new Controller();
  await controller.init();
  return { controller, windowId: win!.id! };
}

const links = () => linksStore.getValue();

describe('Controller', () => {
  beforeEach(() => fakeBrowser.reset());

  it('opens an item once, then focuses its tab', async () => {
    const { controller, windowId } = await setup();
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    const [tab] = await fakeBrowser.tabs.query({ url: URL_A });
    expect(await links()).toEqual({ [tab!.id!]: { itemId: 'a', windowId } });

    await fakeBrowser.tabs.create({ windowId, url: 'https://elsewhere.test/', active: true });
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    expect(await fakeBrowser.tabs.query({ url: URL_A })).toHaveLength(1);
    expect((await fakeBrowser.tabs.get(tab!.id!)).active).toBe(true);
  });

  it('closing the tab keeps the item and drops the link', async () => {
    const { controller, windowId } = await setup();
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    await controller.handle({ type: 'closeTab', itemId: 'a', windowId });
    expect(await fakeBrowser.tabs.query({ url: URL_A })).toHaveLength(0);
    expect(await links()).toEqual({});
    expect((await sidebarStore.getValue()).nodes.a).toBeDefined();
  });

  it('unlinks when Chrome closes the tab', async () => {
    const { controller, windowId } = await setup();
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    const [tab] = await fakeBrowser.tabs.query({ url: URL_A });
    await controller.onTabRemoved(tab!.id!);
    expect(await links()).toEqual({});
  });

  it('reopens a fresh tab when the linked one vanished unnoticed', async () => {
    const { controller, windowId } = await setup();
    await linksStore.setValue({ 999: { itemId: 'a', windowId } });
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    const [tab] = await fakeBrowser.tabs.query({ url: URL_A });
    expect(await links()).toEqual({ [tab!.id!]: { itemId: 'a', windowId } });
  });

  it('resets a drifted tab to the saved URL', async () => {
    const { controller, windowId } = await setup();
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    const [tab] = await fakeBrowser.tabs.query({ url: URL_A });
    await fakeBrowser.tabs.update(tab!.id!, { url: 'https://a.test/deep/page' });
    await controller.handle({ type: 'reset', itemId: 'a', windowId });
    expect((await fakeBrowser.tabs.get(tab!.id!)).url).toBe(URL_A);
  });

  it('saves a tab as a linked item', async () => {
    const { controller, windowId } = await setup();
    const tab = await fakeBrowser.tabs.create({ windowId, url: 'https://new.test/' });
    await controller.handle({ type: 'saveTab', tabId: tab.id!, container: 'favorites' });
    const state = await sidebarStore.getValue();
    const id = state.favorites[0]!;
    expect(state.nodes[id]).toMatchObject({ url: 'https://new.test/' });
    expect(await links()).toEqual({ [tab.id!]: { itemId: id, windowId } });
  });

  it('removing a folder unlinks its items but leaves their tabs open', async () => {
    const { controller, windowId } = await setup();
    await controller.handle({ type: 'activate', itemId: 'b', windowId });
    await controller.handle({ type: 'sidebar', op: { type: 'remove', id: 'F' } });
    expect(await links()).toEqual({});
    expect(await fakeBrowser.tabs.query({ url: 'https://b.test/' })).toHaveLength(1);
  });

  it('rebuilds links by URL on start and after an import', async () => {
    const win = await fakeBrowser.windows.create({});
    const tab = await fakeBrowser.tabs.create({ windowId: win!.id, url: URL_A });
    const { controller } = await setup(); // init runs relink
    expect(await links()).toMatchObject({ [tab.id!]: { itemId: 'a' } });

    let imported = emptyState();
    imported = addNode(imported, { kind: 'item', id: 'z', title: 'Z', url: URL_A }, 'favorites');
    await controller.handle({ type: 'sidebar', op: { type: 'replace', state: imported } });
    expect(await links()).toMatchObject({ [tab.id!]: { itemId: 'z' } });
  });

  it('surfaces errors without breaking the queue', async () => {
    const { controller, windowId } = await setup();
    await expect(controller.handle({ type: 'activate', itemId: 'nope', windowId })).rejects.toThrow(/Unknown item/);
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    expect(await fakeBrowser.tabs.query({ url: URL_A })).toHaveLength(1);
  });
});

describe('Controller: unpin and tab moves', () => {
  beforeEach(() => fakeBrowser.reset());

  it('unpinning an open item keeps its tab', async () => {
    const { controller, windowId } = await setup();
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    const [tab] = await fakeBrowser.tabs.query({ url: URL_A });
    // The fake browser has no tabs.move; the real one does.
    fakeBrowser.tabs.move = (async () => tab) as never;
    await controller.handle({ type: 'unpin', itemId: 'a', windowId, index: 0 });
    expect((await sidebarStore.getValue()).nodes.a).toBeUndefined();
    expect(await links()).toEqual({});
    expect(await fakeBrowser.tabs.query({ url: URL_A })).toHaveLength(1);
  });

  it('unpinning a closed item opens it as a plain tab', async () => {
    const { controller, windowId } = await setup();
    await controller.handle({ type: 'unpin', itemId: 'a', windowId, index: 0 });
    expect(await fakeBrowser.tabs.query({ url: URL_A })).toHaveLength(1);
    expect(await links()).toEqual({});
  });

  it('refuses to unpin a folder', async () => {
    const { controller, windowId } = await setup();
    await expect(controller.handle({ type: 'unpin', itemId: 'F', windowId, index: 0 })).rejects.toThrow(/Only items/);
  });
});

describe('Controller: Favorites as pinned tabs and shortcuts', () => {
  beforeEach(() => fakeBrowser.reset());

  async function withFavorite() {
    const ctx = await setup();
    await ctx.controller.handle({ type: 'sidebar', op: { type: 'move', id: 'a', container: 'favorites' } });
    return ctx;
  }

  it('pins a Favorite tab in Chrome when it opens, and unpins it when it leaves Favorites', async () => {
    const { controller, windowId } = await withFavorite();
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    const [tab] = await fakeBrowser.tabs.query({ url: URL_A });
    expect((await fakeBrowser.tabs.get(tab!.id!)).pinned).toBe(true);

    await controller.handle({ type: 'sidebar', op: { type: 'move', id: 'a', container: 'pinned' } });
    expect((await fakeBrowser.tabs.get(tab!.id!)).pinned).toBe(false);
  });

  it("doesn't re-pin a Favorite tab the user unpinned by hand", async () => {
    const { controller, windowId } = await withFavorite();
    await controller.handle({ type: 'activate', itemId: 'a', windowId });
    const [tab] = await fakeBrowser.tabs.query({ url: URL_A });
    await fakeBrowser.tabs.update(tab!.id!, { pinned: false });
    await controller.handle({ type: 'sidebar', op: { type: 'update', id: 'b', patch: { title: 'x' } } });
    expect((await fakeBrowser.tabs.get(tab!.id!)).pinned).toBe(false);
  });

  it('togglePin pins a plain tab, then removes the item again', async () => {
    const { controller, windowId } = await setup();
    const tab = await fakeBrowser.tabs.create({ windowId, url: 'https://new.test/' });
    await controller.handle({ type: 'togglePin', tabId: tab.id! });
    const state = await sidebarStore.getValue();
    expect(state.pinned).toHaveLength(3);
    expect(await links()).toMatchObject({ [tab.id!]: { itemId: state.pinned[2] } });

    await controller.handle({ type: 'togglePin', tabId: tab.id! });
    expect((await sidebarStore.getValue()).pinned).toEqual(['a', 'F']);
    expect(await links()).toEqual({});
    expect(await fakeBrowser.tabs.get(tab.id!)).toBeDefined();
  });

  it('openFavorite activates the Favorite at that position, and ignores empty slots', async () => {
    const { controller, windowId } = await withFavorite();
    await controller.handle({ type: 'openFavorite', position: 1, windowId });
    expect(await fakeBrowser.tabs.query({ url: URL_A })).toHaveLength(1);
    await controller.handle({ type: 'openFavorite', position: 5, windowId });
  });
});

describe('Controller: dragging out of the panel', () => {
  const realCreateWindow = fakeBrowser.windows.create;
  beforeEach(() => {
    fakeBrowser.reset();
    fakeBrowser.windows.create = realCreateWindow;
  });

  // Two side-by-side windows: the source at x 0–999, another at x 1000–1999.
  const ON_SOURCE = { x: 500, y: 300 };
  const ON_OTHER = { x: 1500, y: 300 };
  const ON_DESKTOP = { x: 3000.4, y: 200.6 };

  async function twoWindows() {
    await sidebarStore.setValue(
      addNode(addNode(emptyState(), { kind: 'item', id: 'a', title: 'A', url: URL_A }, 'pinned'), { kind: 'folder', id: 'F', title: 'F', childIds: [], collapsed: false }, 'pinned'),
    );
    const box = { type: 'normal' as const, state: 'normal' as const, top: 0, width: 1000, height: 800 };
    const source = (await fakeBrowser.windows.create({ ...box, left: 0 }))!.id!;
    const other = (await fakeBrowser.windows.create({ ...box, left: 1000 }))!.id!;
    await fakeBrowser.tabs.create({ windowId: source, url: 'https://keep.test/' }); // so no drag takes the last tab
    const controller = new Controller();
    await controller.init();
    await controller.onWindowFocused(other);
    await controller.onWindowFocused(source);

    // The fake browser can't move tabs between windows; these do what Chrome does.
    fakeBrowser.tabs.move = (async (tabId: number, { windowId }: { windowId: number }) =>
      fakeBrowser.tabs.update(tabId, { windowId } as never)) as never;
    const create = realCreateWindow.bind(fakeBrowser.windows);
    const created: Record<string, unknown>[] = [];
    fakeBrowser.windows.create = (async (data: Record<string, unknown> & { tabId?: number; url?: string }) => {
      created.push(data);
      const win = (await create(data as never))!;
      const tab =
        data.tabId !== undefined
          ? await fakeBrowser.tabs.update(data.tabId, { windowId: win.id, pinned: false } as never) // Chrome may unpin on the way
          : await fakeBrowser.tabs.create({ windowId: win.id, url: data.url });
      return { ...win, tabs: [tab] };
    }) as never;
    return { controller, source, other, created };
  }

  const tabOf = async (url: string) => (await fakeBrowser.tabs.query({ url }))[0]!;

  it('moves an open item into a new window at the drop point, keeping its link and Favorite pin', async () => {
    const { controller, source, created } = await twoWindows();
    await controller.handle({ type: 'sidebar', op: { type: 'move', id: 'a', container: 'favorites' } });
    await controller.handle({ type: 'activate', itemId: 'a', windowId: source });
    const tab = await tabOf(URL_A);

    const newWindow = await controller.handle({ type: 'dropOut', source: { itemId: 'a' }, windowId: source, point: ON_DESKTOP });

    expect(newWindow).toBeTypeOf('number');
    expect(created).toEqual([expect.objectContaining({ tabId: tab.id, left: 3000, top: 201, width: 1000, height: 800 })]);
    const after = await fakeBrowser.tabs.get(tab.id!);
    expect(after.windowId).toBe(newWindow);
    expect(after.pinned).toBe(true);
    expect(await links()).toEqual({ [tab.id!]: { itemId: 'a', windowId: newWindow } });
    expect((await sidebarStore.getValue()).favorites).toEqual(['a']);
  });

  it('treats a drop on the source window’s own page as "new window"', async () => {
    const { controller, source, created } = await twoWindows();
    const tab = await fakeBrowser.tabs.create({ windowId: source, url: 'https://plain.test/' });
    await controller.handle({ type: 'dropOut', source: { tabId: tab.id! }, windowId: source, point: ON_SOURCE });
    expect(created).toHaveLength(1);
  });

  it("does nothing when the window's only tab would just become a new window", async () => {
    const { controller, created } = await twoWindows();
    const lone = (await realCreateWindow.bind(fakeBrowser.windows)({ left: 5000, top: 0, width: 10, height: 10 }))!.id!;
    const tab = await fakeBrowser.tabs.create({ windowId: lone, url: 'https://lone.test/' });
    expect(await controller.handle({ type: 'dropOut', source: { tabId: tab.id! }, windowId: lone, point: ON_DESKTOP })).toBeUndefined();
    expect(created).toEqual([]);
    expect((await fakeBrowser.tabs.get(tab.id!)).windowId).toBe(lone);
  });

  it('opens an item without a tab here in a new window, linked there', async () => {
    const { controller, source, created } = await twoWindows();
    const newWindow = await controller.handle({ type: 'dropOut', source: { itemId: 'a' }, windowId: source, point: ON_DESKTOP });
    expect(created).toEqual([expect.objectContaining({ url: URL_A })]);
    const tab = await tabOf(URL_A);
    expect(await links()).toEqual({ [tab.id!]: { itemId: 'a', windowId: newWindow } });
  });

  it('moves a tab dropped on another window to the end there, active, and focuses that window', async () => {
    const { controller, source, other, created } = await twoWindows();
    await controller.handle({ type: 'activate', itemId: 'a', windowId: source });
    const tab = await tabOf(URL_A);
    const focus = vi.spyOn(fakeBrowser.windows, 'update');

    expect(await controller.handle({ type: 'dropOut', source: { itemId: 'a' }, windowId: source, point: ON_OTHER })).toBeUndefined();

    expect(created).toEqual([]);
    const after = await fakeBrowser.tabs.get(tab.id!);
    expect(after).toMatchObject({ windowId: other, active: true });
    expect(await links()).toEqual({ [tab.id!]: { itemId: 'a', windowId: other } });
    expect(focus).toHaveBeenCalledWith(other, { focused: true });
  });

  it('switches to the item’s existing tab in the target window instead of moving another one there', async () => {
    const { controller, source, other } = await twoWindows();
    await controller.handle({ type: 'activate', itemId: 'a', windowId: source });
    await controller.handle({ type: 'activate', itemId: 'a', windowId: other });
    const [here, there] = await fakeBrowser.tabs.query({ url: URL_A });
    await fakeBrowser.tabs.update(here!.id!, { active: true });

    await controller.handle({ type: 'dropOut', source: { itemId: 'a' }, windowId: source, point: ON_OTHER });

    expect((await fakeBrowser.tabs.get(here!.id!)).windowId).toBe(source);
    expect((await fakeBrowser.tabs.get(there!.id!)).active).toBe(true);
  });

  it('opens an item without a tab here as a new tab in the target window', async () => {
    const { controller, source, other } = await twoWindows();
    await controller.handle({ type: 'dropOut', source: { itemId: 'a' }, windowId: source, point: ON_OTHER });
    const tab = await tabOf(URL_A);
    expect(tab.windowId).toBe(other);
    expect(await links()).toEqual({ [tab.id!]: { itemId: 'a', windowId: other } });
  });

  it('refuses to drag a folder out', async () => {
    const { controller, source } = await twoWindows();
    await expect(controller.handle({ type: 'dropOut', source: { itemId: 'F' }, windowId: source, point: ON_DESKTOP })).rejects.toThrow(/Only items/);
  });
});
