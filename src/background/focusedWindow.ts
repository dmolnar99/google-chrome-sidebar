import { windowFocusStore } from '@/src/links/store';

/**
 * Knows which browser window a keyboard shortcut is meant for. A page's floating window (document
 * picture-in-picture, like Google Meet's while presenting) looks like a normal window with one
 * tab, and gets shortcuts while focused. It has no side panel, and Brave crashes when asked to
 * open one there. Shortcuts pressed in it go to the browser window used last instead.
 *
 * Kept in memory because opening the panel can't wait for a lookup: Chrome drops the user gesture.
 */
export function trackFocusedWindow() {
  const floating = new Set<number>();
  let last: number | undefined;
  let ready = false;

  const isFloating = (window: Browser.windows.Window) => window.type === 'normal' && window.alwaysOnTop;
  const note = (window: Browser.windows.Window) => {
    if (window.id === undefined) return;
    if (isFloating(window)) floating.add(window.id);
    else if (window.type === 'normal' && window.focused) last = window.id;
  };

  browser.windows.onCreated.addListener(note);
  browser.windows.onRemoved.addListener((id) => {
    floating.delete(id);
    if (last === id) last = undefined;
  });
  browser.windows.onFocusChanged.addListener((id) => {
    if (id === browser.windows.WINDOW_ID_NONE) return;
    // It may close before we look; then there's nothing to remember.
    browser.windows.get(id).then(note, () => {});
  });

  const init = async () => {
    const [windows, order] = await Promise.all([browser.windows.getAll(), windowFocusStore.getValue()]);
    windows.filter(isFloating).forEach(note);
    const normal = windows.filter((w) => w.type === 'normal' && !isFloating(w)).map((w) => w.id);
    last ??= order.find((id) => normal.includes(id)) ?? normal[0];
    ready = true;
  };

  return {
    /** Resolves once the windows open at worker start are known. */
    ready: init(),
    /** The window to act on for a shortcut pressed in `tab`, or undefined if there's none that's safe. */
    windowFor(tab: Pick<Browser.tabs.Tab, 'windowId' | 'url'>): number | undefined {
      if (floating.has(tab.windowId)) return last;
      // The shortcut itself just started the worker. A floating window's tab is always about:blank.
      if (!ready && tab.url === 'about:blank') return undefined;
      return tab.windowId;
    },
  };
}
