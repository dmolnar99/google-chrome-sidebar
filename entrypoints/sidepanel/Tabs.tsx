import { useState } from 'react';
import { tabLabel } from '@/src/ui/tabLabel';
import { classes, faviconUrl, type Ctx } from './ctx';
import { useSectionDrop, useTabDnd } from './dnd';
import { CloseIcon, PlusIcon } from './icons';
import { canSplit } from './menus';
import type { MenuEntry } from './Menu';

export type Tab = Browser.tabs.Tab & { id: number };

/** A tab's icon and title, with stand-ins while its page is still on the way. */
export function TabContent({ tab }: { tab: Browser.tabs.Tab }) {
  // Chrome's icon service answers with a globe for sites it doesn't know, but fails without an address.
  const fallback = faviconUrl(tab.url || tab.pendingUrl || 'about:blank');
  // Some sites don't let other pages load their icon.
  const [failed, setFailed] = useState<string>();
  const src = tab.favIconUrl && tab.favIconUrl !== failed ? tab.favIconUrl : fallback;
  return (
    <>
      <img src={src} alt="" onError={() => setFailed(tab.favIconUrl)} />
      <span className={classes('title', !tab.title && 'pending')}>{tabLabel(tab)}</span>
    </>
  );
}

function tabMenu(ctx: Ctx, tab: Tab): MenuEntry[] {
  return [
    { label: 'Add to Favorites', onSelect: () => ctx.run({ type: 'saveTab', tabId: tab.id, container: 'favorites' }) },
    { label: 'Pin', onSelect: () => ctx.run({ type: 'saveTab', tabId: tab.id, container: 'pinned' }) },
    ...(canSplit() && !tab.active
      ? [{ label: 'Open in Split View', onSelect: () => ctx.run({ type: 'split', source: { tabId: tab.id }, windowId: ctx.windowId }) }]
      : []),
    { label: 'Close tab', danger: true, onSelect: () => browser.tabs.remove(tab.id) },
  ];
}

function TabRow({ ctx, tab }: { ctx: Ctx; tab: Tab }) {
  const dnd = useTabDnd(tab.id, tab.index);
  const activate = () => browser.tabs.update(tab.id, { active: true });
  return (
    <div
      ref={dnd.ref}
      {...dnd.handlers}
      className={classes('row', 'tab', tab.active && 'active', dnd.isDragging && 'dragging', dnd.dropZone && `drop-${dnd.dropZone}`)}
      role="button"
      tabIndex={0}
      onClick={activate}
      onKeyDown={(e) => e.key === 'Enter' && activate()}
      onAuxClick={(e) => e.button === 1 && browser.tabs.remove(tab.id)}
      onContextMenu={(e) => ctx.openMenu(e, tabMenu(ctx, tab))}
    >
      <TabContent tab={tab} />
      <button
        className="icon close"
        title="Close tab"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          browser.tabs.remove(tab.id);
        }}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

/** This window's tabs that aren't linked to a Favorite or pinned item, in Chrome's order. */
export function Tabs({ ctx, tabs }: { ctx: Ctx; tabs: Tab[] }) {
  const section = useSectionDrop('tabs');
  return (
    <section ref={section.ref} className={classes('tabs', section.isTarget && 'drop-section')}>
      <div className="divider" />
      <button className="row new-tab" onClick={() => browser.tabs.create({ windowId: ctx.windowId })}>
        <PlusIcon />
        <span className="title">New Tab</span>
      </button>
      {tabs.map((tab) => (
        <TabRow key={tab.id} ctx={ctx} tab={tab} />
      ))}
    </section>
  );
}
