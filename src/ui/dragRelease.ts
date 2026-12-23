/**
 * How long to wait for input events that Chrome held back during a drag. They arrive within a few
 * milliseconds of `dragend`; the margin is for a busy computer. It also delays every drop outside
 * the panel, so it stays short.
 */
const WAIT_MS = 100;

/**
 * Call from `dragend` when nothing accepted the drop: resolves to whether the item was really
 * dropped, rather than the drag cancelled with Escape.
 *
 * Chrome reports both the same way, and the Escape key itself mostly never reaches the page. But
 * macOS holds back mouse events until the drag is over, so a mouse still held down when it ended
 * shows up as a release just after `dragend`: the drag ended without the mouse being released, so
 * Escape was pressed. A release from before the drag ended is the drop itself (macOS before 27.3
 * delivers it). No release at all is a drop too: since macOS 27.3 the drop's release never arrives,
 * and other systems may not deliver it. An Escape let go of at once then can't be told from a drop.
 */
export function wasDropped(target: EventTarget): Promise<boolean> {
  const endedAt = performance.now();
  return new Promise((resolve) => {
    const finish = (dropped: boolean) => {
      clearTimeout(timer);
      target.removeEventListener('keydown', onKey, true);
      target.removeEventListener('pointerup', onRelease, true);
      resolve(dropped);
    };
    const onKey = (e: Event) => {
      if ((e as KeyboardEvent).key === 'Escape') finish(false);
    };
    const onRelease = (e: Event) => finish(e.timeStamp <= endedAt);
    const timer = setTimeout(() => finish(true), WAIT_MS);
    target.addEventListener('keydown', onKey, true);
    target.addEventListener('pointerup', onRelease, true);
  });
}
