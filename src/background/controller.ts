import { linksStore, windowFocusStore } from '@/src/links/store';
import { linkTab, moveTab, pinChanges, pruneLinks, relink, tabForItem, unlinkTab, type Links } from '@/src/links/links';
import type { Command } from '@/src/messages';
import { finalTabIndex } from '@/src/model/drop';
import { recordFocus, sideAt, windowAt, type ScreenPoint, type Side } from '@/src/model/dropOut';
import { applyOp } from '@/src/model/ops';
import { sidebarStore } from '@/src/model/store';
import { newId } from '@/src/model/tree';
import type { Item, NodeId, SidebarState } from '@/src/model/types';

function allItems(state: SidebarState): Item[] {
  return Object.values(state.nodes).filter((n): n is Item => n.kind === 'item');
}

/**
 * Owns the saved sidebar and the item–tab links. Every change runs through one queue, so
 * read-modify-write cycles from several windows can't overwrite each other.
 */
export class Controller {
  private queue: Promise<unknown> = Promise.resolve();

  private run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => this.withPinSync(task));
    this.queue = result.catch(() => {});
    return result;
  }

  /** Runs `task`, then pins or unpins tabs whose Favorite status it changed. */
  private async withPinSync<T>(task: () => Promise<T>): Promise<T> {
    const snapshot = async () => ({
      links: (await linksStore.getValue()) ?? {},
      favorites: (await sidebarStore.getValue()).favorites,
    });
    const before = await snapshot();
    try {
      return await task();
    } finally {
      const changes = pinChanges(before, await snapshot());
      // A split view's two tabs must share pinned state, so a Favorite's tab stays unpinned while split.
      const inSplit = async (id: number) => {
        const tab = await browser.tabs.get(id).catch(() => undefined);
        return tab?.splitViewId !== undefined && tab.splitViewId !== -1;
      };
      const pin = [];
      for (const id of changes.pin) if (!(await inSplit(id))) pin.push(id);
      const unpin = changes.unpin;
      // A tab may already be gone (closed, or the window closed); that's fine.
      await Promise.all([
        ...pin.map((id) => browser.tabs.update(id, { pinned: true }).catch(() => {})),
        ...unpin.map((id) => browser.tabs.update(id, { pinned: false }).catch(() => {})),
      ]);
    }
  }

  private async links(): Promise<Links> {
    const links = await linksStore.getValue();
    if (links) return links;
    // First run since a browser restart or extension reload: tab ids changed, match by URL.
    const tabs = await browser.tabs.query({});
    const rebuilt = relink(
      tabs.flatMap((t) => (t.id === undefined ? [] : [{ id: t.id, windowId: t.windowId, url: t.url }])),
      allItems(await sidebarStore.getValue()),
    );
    await linksStore.setValue(rebuilt);
    return rebuilt;
  }

  private async updateLinks(fn: (links: Links) => Links) {
    const links = await this.links();
    const next = fn(links);
    if (next !== links) await linksStore.setValue(next);
  }

  /** Builds links if needed; call on worker start. */
  init() {
    return this.run(() => this.links());
  }

  handle(command: Command): Promise<unknown> {
    return this.run(() => this.execute(command));
  }

  private async execute(command: Command): Promise<unknown> {
    switch (command.type) {
      case 'sidebar': {
        const state = applyOp(await sidebarStore.getValue(), command.op);
        await sidebarStore.setValue(state);
        if (command.op.type === 'replace') {
          // Brand-new items: match them to open tabs by URL.
          await linksStore.setValue(null);
          await this.links();
        } else {
          await this.updateLinks((l) => pruneLinks(l, (id) => !!state.nodes[id]));
        }
        return;
      }
      case 'activate': {
        const state = await sidebarStore.getValue();
        const item = state.nodes[command.itemId];
        if (item?.kind !== 'item') throw new Error(`Unknown item: ${command.itemId}`);
        const tabId = tabForItem(await this.links(), item.id, command.windowId);
        if (tabId !== undefined) {
          try {
            await browser.tabs.update(tabId, { active: true });
            return;
          } catch {
            // The tab is gone without us hearing about it; drop the link and open a fresh one.
            await this.updateLinks((l) => unlinkTab(l, tabId));
          }
        }
        const tab = await browser.tabs.create({ windowId: command.windowId, url: item.url, active: true });
        if (tab.id !== undefined) await this.updateLinks((l) => linkTab(l, tab.id!, item.id, command.windowId));
        return;
      }
      case 'closeTab': {
        const tabId = tabForItem(await this.links(), command.itemId, command.windowId);
        if (tabId === undefined) return;
        // Close first: unlinking first would briefly show the tab as a plain tab in the panel.
        await browser.tabs.remove(tabId);
        await this.updateLinks((l) => unlinkTab(l, tabId));
        return;
      }
      case 'reset': {
        const item = (await sidebarStore.getValue()).nodes[command.itemId];
        const tabId = tabForItem(await this.links(), command.itemId, command.windowId);
        if (item?.kind !== 'item' || tabId === undefined) return;
        await browser.tabs.update(tabId, { url: item.url });
        return;
      }
      case 'saveTab': {
        const tab = await browser.tabs.get(command.tabId);
        if (!tab.url || tab.id === undefined) throw new Error('That tab has no URL to save');
        const windowId = command.windowId ?? tab.windowId;
        if (windowId !== tab.windowId) await this.moveToWindow(tab, windowId);
        const item: Item = { kind: 'item', id: newId(), title: tab.title || tab.url, url: tab.url };
        const state = applyOp(await sidebarStore.getValue(), {
          type: 'add',
          node: item,
          container: command.container,
          index: command.index,
        });
        await sidebarStore.setValue(state);
        await this.updateLinks((l) => linkTab(l, tab.id!, item.id, windowId));
        return;
      }
      case 'unpin': {
        const state = await sidebarStore.getValue();
        const item = state.nodes[command.itemId];
        if (item?.kind !== 'item') throw new Error('Only items can be unpinned');
        const links = await this.links();
        const tabId =
          tabForItem(links, item.id, command.windowId) ??
          (command.fromWindowId === undefined ? undefined : tabForItem(links, item.id, command.fromWindowId));
        const next = applyOp(state, { type: 'remove', id: item.id });
        await sidebarStore.setValue(next);
        await this.updateLinks((l) => pruneLinks(l, (id) => !!next.nodes[id]));
        if (tabId === undefined) {
          await browser.tabs.create({ windowId: command.windowId, url: item.url, index: command.index, active: true });
        } else {
          await this.moveTabTo(tabId, command.index, command.windowId);
        }
        return;
      }
      case 'moveTab':
        await this.moveTabTo(command.tabId, command.index, command.windowId);
        return;
      case 'togglePin': {
        const tab = await browser.tabs.get(command.tabId);
        const link = (await this.links())[command.tabId];
        if (link) {
          // Already a Favorite or pinned item: remove the item, keep the tab.
          const next = applyOp(await sidebarStore.getValue(), { type: 'remove', id: link.itemId });
          await sidebarStore.setValue(next);
          await this.updateLinks((l) => pruneLinks(l, (id) => !!next.nodes[id]));
        } else {
          await this.execute({ type: 'saveTab', tabId: tab.id!, container: 'pinned' });
        }
        return;
      }
      case 'split':
        await this.split(command.source, command.windowId);
        return;
      case 'dropOut':
        return this.dropOut(command);
      case 'openFavorite': {
        const itemId = (await sidebarStore.getValue()).favorites[command.position - 1];
        if (itemId) await this.execute({ type: 'activate', itemId, windowId: command.windowId });
        return;
      }
    }
  }

  /**
   * Puts an item's tab (or a plain tab) in a split view with the window's active tab. Chrome only
   * splits two adjacent tabs that aren't split yet and share pinned state and tab group, so this
   * arranges that first. An item without a tab here opens in a new tab, straight into the split.
   */
  private async split(source: { itemId: NodeId } | { tabId: number }, windowId: number) {
    const [active] = await browser.tabs.query({ active: true, windowId });
    if (active?.id === undefined) return;
    let tabId = 'tabId' in source ? source.tabId : tabForItem(await this.links(), source.itemId, windowId);
    if (tabId === active.id) return; // already the current tab: nothing to split with

    const unsplit = (tab: Browser.tabs.Tab) => this.unsplit(tab);
    await unsplit(active);

    if (tabId === undefined) {
      const item = 'itemId' in source ? (await sidebarStore.getValue()).nodes[source.itemId] : undefined;
      if (item?.kind !== 'item') throw new Error('Nothing to open in split view');
      const tab = await browser.tabs.create({ splitWithTabId: active.id, url: item.url, active: true });
      if (tab.id !== undefined) await this.updateLinks((l) => linkTab(l, tab.id!, item.id, windowId));
      return;
    }

    await unsplit(await browser.tabs.get(tabId));
    await this.splitTabs(active.id, tabId, 'right');
  }

  /** Puts `tabId` beside `keptId` in a split view, on `side`. Both must be in one window and not split. */
  private async splitTabs(keptId: number, tabId: number, side: Side) {
    const kept = await browser.tabs.get(keptId);
    let tab: Browser.tabs.Tab = await browser.tabs.get(tabId);
    if (tab.pinned !== kept.pinned) tab = (await browser.tabs.update(tabId, { pinned: kept.pinned })) ?? tab;
    if (tab.groupId !== kept.groupId) {
      if (kept.groupId === -1) await browser.tabs.ungroup(tabId);
      else await browser.tabs.group({ groupId: kept.groupId, tabIds: [tabId] });
    }
    const [from, beside] = [(await browser.tabs.get(tabId)).index, (await browser.tabs.get(keptId)).index];
    await browser.tabs.move(tabId, { index: finalTabIndex(from, side === 'left' ? beside : beside + 1) });
    await browser.tabs.createSplit(side === 'left' ? [tabId, keptId] : [keptId, tabId]);
    await browser.tabs.update(tabId, { active: true });
  }

  private async unsplit(tab: Browser.tabs.Tab) {
    if (tab.splitViewId !== undefined && tab.splitViewId !== -1) await browser.tabs.unsplit(tab.splitViewId);
  }

  /**
   * Splits a tab dragged out of the panel with the page of the Chrome window under `point`, or
   * moves it into a new window if there is none. An item without a tab in the source window opens
   * fresh at the destination; one that already has a tab in the target window uses that one.
   * Returns the new window's id, so the panel can open itself there.
   *
   * Before Chrome 155 there are no split views for extensions: the tab then becomes the target
   * window's last tab, or goes into a new window when dropped on the window it came from.
   */
  private async dropOut({ source, windowId, point }: Extract<Command, { type: 'dropOut' }>): Promise<number | undefined> {
    let links = await this.links();
    let item: Item | undefined;
    let tabId: number | undefined;
    if ('itemId' in source) {
      const node = (await sidebarStore.getValue()).nodes[source.itemId];
      if (node?.kind !== 'item') throw new Error('Only items can be dragged out');
      item = node;
      tabId = tabForItem(links, item.id, windowId);
    } else {
      tabId = source.tabId;
    }
    const tab = tabId === undefined ? undefined : await browser.tabs.get(tabId).catch(() => undefined);
    if (tabId !== undefined && !tab) {
      if (!item) throw new Error('That tab is gone');
      await this.updateLinks((l) => unlinkTab(l, tabId!)); // gone unnoticed: open the item fresh instead
      links = await this.links();
    }
    const itemId = item?.id ?? (tab ? links[tab.id!]?.itemId : undefined);

    const [from, windows, focusOrder] = await Promise.all([
      browser.windows.get(windowId),
      browser.windows.getAll(),
      windowFocusStore.getValue(),
    ]);
    const target = windowAt(point, windows, focusOrder, { id: windowId, incognito: from.incognito });

    // The tab leaves its split view and tab group; Chrome may drop its pinned state on the way.
    const moved = async (tab: Browser.tabs.Tab, to: number) => {
      if (tab.pinned) await browser.tabs.update(tab.id!, { pinned: true });
      await this.updateLinks((l) => moveTab(l, tab.id!, to));
    };

    if (target !== undefined && typeof browser.tabs.createSplit === 'function') {
      const there = itemId === undefined ? undefined : tabForItem(links, itemId, target);
      const dropped = there ?? tab?.id;
      await this.splitInto(target, point, dropped ?? item!);
      if (target !== windowId) await browser.windows.update(target, { focused: true });
      return undefined;
    }

    if (target !== undefined && target !== windowId) {
      const there = itemId === undefined ? undefined : tabForItem(links, itemId, target);
      if (there !== undefined) {
        await browser.tabs.update(there, { active: true });
      } else if (tab) {
        await this.unsplit(tab);
        await browser.tabs.move(tab.id!, { windowId: target, index: -1 });
        await moved(tab, target);
        await browser.tabs.update(tab.id!, { active: true });
      } else if (item) {
        const created = await browser.tabs.create({ windowId: target, url: item.url, active: true });
        if (created.id !== undefined) await this.updateLinks((l) => linkTab(l, created.id!, item!.id, target));
      }
      await browser.windows.update(target, { focused: true });
      return undefined;
    }

    // No position: Chrome places the window itself, always on-screen. Opening it at the drop point
    // fails near a screen edge ("Bounds must be at least 50% within visible screen space").
    const bounds = { focused: true, incognito: from.incognito };
    if (tab) {
      // The window's only tab would just become an identical window.
      if ((await browser.tabs.query({ windowId })).length <= 1) return undefined;
      await this.unsplit(tab);
      const { incognito: _, ...rest } = bounds; // a moved tab keeps its own profile
      const created = await browser.windows.create({ tabId: tab.id, ...rest });
      if (created?.id === undefined) return undefined;
      await moved(tab, created.id);
      return created.id;
    }
    if (!item) return undefined;
    const created = await browser.windows.create({ url: item.url, ...bounds });
    const newTab = created?.tabs?.[0];
    if (created?.id !== undefined && newTab?.id !== undefined) {
      await this.updateLinks((l) => linkTab(l, newTab.id!, item!.id, created.id!));
    }
    return created?.id;
  }

  /** Remembers focus order, so a drop over overlapping windows picks the one on top. */
  onWindowFocused(windowId: number) {
    if (windowId === browser.windows.WINDOW_ID_NONE) return Promise.resolve();
    return this.run(async () => {
      const order = await windowFocusStore.getValue();
      const next = recordFocus(order, windowId);
      if (next !== order) await windowFocusStore.setValue(next);
    });
  }

  /**
   * Splits `dropped` (a tab, or an item to open in a new one) with the visible page of a window, on
   * the half under `point`. In a window that's already split, it takes the place of the tab it was
   * dropped on, which stays open on its own.
   */
  private async splitInto(windowId: number, point: ScreenPoint, dropped: number | Item) {
    const tabs = (await browser.tabs.query({ windowId })).sort((a, b) => a.index - b.index);
    const active = tabs.find((t) => t.active);
    if (active?.id === undefined) return;
    const isSplit = active.splitViewId !== undefined && active.splitViewId !== -1;
    const visible = isSplit ? tabs.filter((t) => t.splitViewId === active.splitViewId) : [active];
    if (visible.some((t) => t.id === dropped)) return; // already on screen there

    const [window, panelSide] = await Promise.all([browser.windows.get(windowId), this.panelSide()]);
    const side = sideAt(point.x, window, visible.map((t) => t.width ?? 0), panelSide);
    const kept = visible.length < 2 ? active : side === 'left' ? visible[1]! : visible[0]!;
    await this.unsplit(active);
    const keptId = kept.id!;
    if (!kept.active) await browser.tabs.update(keptId, { active: true });

    if (typeof dropped !== 'number') {
      const { index } = await browser.tabs.get(keptId);
      const tab = await browser.tabs.create({
        splitWithTabId: keptId,
        index: side === 'left' ? index : index + 1,
        url: dropped.url,
        active: true,
      });
      if (tab.id !== undefined) await this.updateLinks((l) => linkTab(l, tab.id!, dropped.id, windowId));
      return;
    }
    const tab = await browser.tabs.get(dropped);
    if (tab.windowId === windowId) await this.unsplit(tab);
    else await this.moveToWindow(tab, windowId);
    await this.splitTabs(keptId, dropped, side);
  }

  /** Which side of the window Chrome shows side panels on (Chrome 140+; the right is its default). */
  private async panelSide(): Promise<Side> {
    if (typeof browser.sidePanel?.getLayout !== 'function') return 'right';
    return (await browser.sidePanel.getLayout()).side;
  }

  /** Moves a tab to another window, at `index` or the end, along with its link. It leaves any split view. */
  private async moveToWindow(tab: Browser.tabs.Tab, windowId: number, index = -1) {
    await this.unsplit(tab);
    await browser.tabs.move(tab.id!, { windowId, index });
    await this.updateLinks((l) => moveTab(l, tab.id!, windowId));
  }

  private async moveTabTo(tabId: number, insertAt: number, windowId?: number) {
    const tab = await browser.tabs.get(tabId);
    // Chrome keeps pinned tabs at the front; a plain tab can't sit among them.
    if (tab.pinned) await browser.tabs.update(tabId, { pinned: false });
    if (windowId !== undefined && windowId !== tab.windowId) await this.moveToWindow(tab, windowId, insertAt);
    else await browser.tabs.move(tabId, { index: finalTabIndex(tab.index, insertAt) });
  }

  onTabRemoved(tabId: number) {
    return this.run(() => this.updateLinks((l) => unlinkTab(l, tabId)));
  }

  onTabAttached(tabId: number, windowId: number) {
    return this.run(() => this.updateLinks((l) => moveTab(l, tabId, windowId)));
  }

  /** Chrome swapped one tab for another (prerendering); keep the link. */
  onTabReplaced(addedTabId: number, removedTabId: number) {
    return this.run(() =>
      this.updateLinks((l) => {
        const link = l[removedTabId];
        return link ? linkTab(unlinkTab(l, removedTabId), addedTabId, link.itemId, link.windowId) : l;
      }),
    );
  }
}
