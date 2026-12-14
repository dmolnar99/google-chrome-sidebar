/** A point in screen coordinates, the same space as Chrome's window bounds. */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** The parts of a Chrome window that decide whether a drop lands on it. */
export interface WindowBounds {
  id?: number;
  type?: string;
  state?: string;
  incognito: boolean;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
}

/** Newest first: puts `windowId` at the front of the focus order. */
export function recordFocus(order: number[], windowId: number): number[] {
  return order[0] === windowId ? order : [windowId, ...order.filter((id) => id !== windowId)];
}

/**
 * Which Chrome window a tab dragged out of the panel was dropped on, or undefined to open a new
 * window. Chrome doesn't report stacking order, so among the windows under the point the most
 * recently focused one is taken to be on top. Tabs can't cross between normal and incognito
 * windows, so a drop on the other kind counts as a drop outside.
 */
export function windowAt(
  point: ScreenPoint,
  windows: WindowBounds[],
  focusOrder: number[],
  source: { id: number; incognito: boolean },
): number | undefined {
  const rank = (id: number) => {
    if (id === source.id) return -1; // the window the drag started in is always the most recent
    const i = focusOrder.indexOf(id);
    return i === -1 ? Infinity : i;
  };
  const under = windows.filter(
    (w): w is WindowBounds & { id: number } =>
      w.id !== undefined && (w.id === source.id || (w.type === 'normal' && w.state !== 'minimized')) && contains(w, point),
  );
  const [top] = under.sort((a, b) => rank(a.id) - rank(b.id));
  return top?.incognito === source.incognito ? top.id : undefined;
}

export type Side = 'left' | 'right';

/**
 * Which half of a window's page a point is on. `paneWidths` are the widths of the visible tabs,
 * left to right: one, or two in a split view. The page sits against the edge opposite the side panel.
 */
export function sideAt(x: number, window: WindowBounds, paneWidths: number[], panelSide: Side): Side {
  const { left = 0, width = 0 } = window;
  const total = paneWidths.reduce((sum, w) => sum + w, 0);
  if (total <= 0 || total > width) return x < left + width / 2 ? 'left' : 'right'; // sizes unknown: halve the window
  const start = panelSide === 'left' ? left + width - total : left;
  const middle = start + (paneWidths.length > 1 ? paneWidths[0]! : total / 2);
  return x < middle ? 'left' : 'right';
}

function contains(w: WindowBounds, p: ScreenPoint) {
  if (w.left === undefined || w.top === undefined || w.width === undefined || w.height === undefined) return false;
  return p.x >= w.left && p.x < w.left + w.width && p.y >= w.top && p.y < w.top + w.height;
}
