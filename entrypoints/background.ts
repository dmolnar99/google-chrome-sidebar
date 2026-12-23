import { Controller } from '@/src/background/controller';
import { trackFocusedWindow } from '@/src/background/focusedWindow';
import { onCommand } from '@/src/messages';
import { trackPanels } from '@/src/panelPort';

export default defineBackground(() => {
  // Clicking the toolbar icon opens the side panel.
  browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

  const controller = new Controller();
  const panels = trackPanels();
  const focused = trackFocusedWindow();
  focused.ready.catch(console.error);
  onCommand((command) => controller.handle(command));
  browser.tabs.onRemoved.addListener((tabId) => controller.onTabRemoved(tabId));
  browser.tabs.onAttached.addListener((tabId, info) => controller.onTabAttached(tabId, info.newWindowId));
  browser.tabs.onReplaced.addListener((added, removed) => controller.onTabReplaced(added, removed));
  browser.windows.onFocusChanged.addListener((windowId) => controller.onWindowFocused(windowId));

  browser.commands.onCommand.addListener((name, tab) => {
    const windowId = tab && focused.windowFor(tab);
    if (windowId === undefined) return;
    if (name === 'toggle-sidebar') {
      panels.toggle(windowId); // no awaiting before this: it needs the user gesture
      return;
    }
    if (name === 'toggle-pin') {
      togglePin(tab!, windowId).catch(console.error);
      return;
    }
    const favorite = /^favorite-(\d)$/.exec(name);
    if (favorite) {
      controller.handle({ type: 'openFavorite', position: Number(favorite[1]), windowId }).catch(console.error);
    }
  });

  /** Pins the tab the shortcut was pressed in, or the current tab of the window it's redirected to. */
  async function togglePin(tab: Browser.tabs.Tab, windowId: number) {
    const target = tab.windowId === windowId ? tab : (await browser.tabs.query({ active: true, windowId }))[0];
    if (target?.id !== undefined) await controller.handle({ type: 'togglePin', tabId: target.id });
  }

  controller.init().catch(console.error);
});
