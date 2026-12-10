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
 * Which other Chrome window a tab dragged out of the panel was dropped on, or undefined to open a
 * new window. Chrome doesn't report stacking order, so among the windows under the point the most
 * recently focused one is taken to be on top. The source window counts too: it was focused for
 * the drag, so a drop on its own page means "new window".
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
      w.id !== undefined &&
      (w.id === source.id || (w.type === 'normal' && w.state !== 'minimized' && w.incognito === source.incognito)) &&
      contains(w, point),
  );
  const [top] = under.sort((a, b) => rank(a.id) - rank(b.id));
  return top && top.id !== source.id ? top.id : undefined;
}

function contains(w: WindowBounds, p: ScreenPoint) {
  if (w.left === undefined || w.top === undefined || w.width === undefined || w.height === undefined) return false;
  return p.x >= w.left && p.x < w.left + w.width && p.y >= w.top && p.y < w.top + w.height;
}
