import type { ScreenPoint } from './model/dropOut';
import type { ContainerId, NodeId } from './model/types';
import type { SidebarOp } from './model/ops';

/** Requests from extension pages to the background worker. */
export type Command =
  | { type: 'sidebar'; op: SidebarOp }
  /** Focus the item's tab in this window, or open its saved URL. */
  | { type: 'activate'; itemId: NodeId; windowId: number }
  /** Close the item's tab in this window; the item stays. */
  | { type: 'closeTab'; itemId: NodeId; windowId: number }
  /** Send the item's tab back to the saved URL. */
  | { type: 'reset'; itemId: NodeId; windowId: number }
  /** Save a tab as a new item and link it, first moving the tab to `windowId` if it's in another window. */
  | { type: 'saveTab'; tabId: number; container: ContainerId; index?: number; windowId?: number }
  /**
   * Delete the item but keep (or open) its tab, placed at `index` among the window's tabs. If the
   * item has no tab there, its tab in `fromWindowId` (where the drag started) moves over.
   */
  | { type: 'unpin'; itemId: NodeId; windowId: number; index: number; fromWindowId?: number }
  /** Move a tab to insertion point `index` in `windowId`, counted before the tab leaves its old spot. */
  | { type: 'moveTab'; tabId: number; index: number; windowId?: number }
  /** Pin the tab if it's a plain tab; otherwise remove its Favorite or pinned item and keep the tab. */
  | { type: 'togglePin'; tabId: number }
  /** Show an item (or a plain tab) side by side with the window's current tab, using Chrome's split view. */
  | { type: 'split'; source: { itemId: NodeId } | { tabId: number }; windowId: number }
  /** Activate the Favorite at `position` (1-based). */
  | { type: 'openFavorite'; position: number; windowId: number }
  /**
   * An item (or a plain tab) was dragged out of the panel and released at `point` on screen: split
   * it with the page of the Chrome window there, or open it in a new window. Replies with the new
   * window's id.
   */
  | { type: 'dropOut'; source: { itemId: NodeId } | { tabId: number }; windowId: number; point: ScreenPoint };

type Response = { ok: true; value?: unknown } | { ok: false; error: string };

export async function send(command: Command): Promise<unknown> {
  const response: Response | undefined = await browser.runtime.sendMessage(command);
  if (!response?.ok) throw new Error(response?.ok === false ? response.error : 'No response from background');
  return response.value;
}

/** Wires a handler to runtime messages, reporting errors back to the sender. */
export function onCommand(handler: (command: Command) => Promise<unknown>) {
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    handler(message as Command).then(
      (value) => sendResponse({ ok: true, value } satisfies Response),
      (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies Response),
    );
    return true; // keeps the channel open for the async response
  });
}
