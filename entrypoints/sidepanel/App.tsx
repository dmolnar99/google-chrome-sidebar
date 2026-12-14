import { useCallback, useState } from 'react';
import { send } from '@/src/messages';
import { importHintDismissedStore } from '@/src/ui/importHintStore';
import { useThemeColor } from '@/src/ui/themeStore';
import type { Ctx } from './ctx';
import { tabState } from './ctx';
import { Dialog, type DialogRequest } from './Dialog';
import { SidebarDnd } from './dnd';
import { Favorites } from './Favorites';
import { useImportHintDismissed, useLinks, useSidebar, useWindowTabs } from './hooks';
import { CloseIcon } from './icons';
import { Menu, type MenuEntry } from './Menu';
import { Tabs, type Tab } from './Tabs';
import { DragPreview, Pinned } from './Tree';

export function App() {
  useThemeColor();
  const state = useSidebar();
  const links = useLinks();
  const win = useWindowTabs();
  const importHintDismissed = useImportHintDismissed();
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] }>();
  const [dialog, setDialog] = useState<DialogRequest>();
  const [error, setError] = useState<string>();
  const [scrolled, setScrolled] = useState(false);
  const closeMenu = useCallback(() => setMenu(undefined), []);

  if (!state || !win) return null;

  const report = (e: Error) => {
    console.error(e);
    setError(e.message);
    setTimeout(() => setError(undefined), 4000);
  };
  const ctx: Ctx = {
    state,
    windowId: win.windowId,
    tabStateOf: (item) => tabState(item, links, win),
    run: (command) => send(command).catch(report),
    openMenu: (e, entries) => {
      e.preventDefault();
      e.stopPropagation();
      setMenu({ x: e.clientX, y: e.clientY, entries });
    },
    ask: setDialog,
  };

  const linkedTabs = new Set(Object.keys(links).map(Number));
  const allTabs = [...win.tabs.values()].filter((t): t is Tab => t.id !== undefined).sort((a, b) => a.index - b.index);
  const plainTabs = allTabs.filter((t) => !linkedTabs.has(t.id));

  const isEmpty = state.favorites.length === 0 && state.pinned.length === 0;
  return (
    <SidebarDnd
      state={state}
      windowId={win.windowId}
      tabCount={allTabs.length}
      tabIndex={(tabId) => win.tabs.get(tabId)?.index}
      onDrop={(action, fromWindowId) => {
        switch (action.type) {
          case 'move':
            return ctx.run({ type: 'sidebar', op: action });
          case 'unpin':
            return ctx.run({ ...action, windowId: win.windowId, fromWindowId });
          default:
            return ctx.run({ ...action, windowId: win.windowId });
        }
      }}
      onDropOutside={(source, point) => {
        const from = source.kind === 'tab' ? { tabId: source.tabId } : { itemId: source.id };
        send({ type: 'dropOut', source: from, windowId: win.windowId, point })
          .then((newWindowId) => {
            // Opening the panel needs this drag's user gesture, so it has to happen here, not in
            // the background. If Chrome refuses anyway, the window just opens without the sidebar.
            if (typeof newWindowId === 'number') return browser.sidePanel.open({ windowId: newWindowId }).catch(() => {});
          })
          .catch(report);
      }}
      onExpand={(id) => ctx.run({ type: 'sidebar', op: { type: 'update', id, patch: { collapsed: false } } })}
      renderPreview={(source) => <DragPreview ctx={ctx} source={source} tab={source.kind === 'tab' ? win.tabs.get(source.tabId) : undefined} />}
    >
      <main onContextMenu={(e) => e.preventDefault()}>
        <div className={scrolled ? 'top scrolled' : 'top'}>
          <Favorites ctx={ctx} />
        </div>
        <div className="scroll" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}>
          {isEmpty && importHintDismissed === false && (
            <div className="empty">
              <button className="import" onClick={() => browser.runtime.openOptionsPage()}>
                Import bookmarks or Arc sidebar…
              </button>
              <button className="dismiss" title="Dismiss" aria-label="Dismiss" onClick={() => importHintDismissedStore.setValue(true).catch(report)}>
                <CloseIcon />
              </button>
            </div>
          )}
          <Pinned ctx={ctx} />
          <Tabs ctx={ctx} tabs={plainTabs} />
        </div>
        {error && <p className="error">{error}</p>}
        {menu && <Menu {...menu} onClose={closeMenu} />}
        {dialog && <Dialog request={dialog} onClose={() => setDialog(undefined)} />}
      </main>
    </SidebarDnd>
  );
}
