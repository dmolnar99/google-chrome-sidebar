/**
 * How long to wait for input events that Chrome held back during a drag. They arrive within a few
 * milliseconds of `dragend`; the margin is for a busy computer.
 */
const WAIT_MS = 250;

/**
 * Call from `dragend` when nothing accepted the drop: resolves to whether the item was really
 * dropped, rather than the drag cancelled with Escape.
 *
 * Chrome reports both the same way. But macOS holds back keyboard and mouse events until the drag
 * is over, so right after `dragend` an Escape key or the mouse release shows up. A release that
 * came after the drag had already ended, or no release at all, means Escape was pressed even if
 * Chrome never reports the key. Other systems may not deliver the release, so there only an Escape
 * key or a late release counts as cancelling.
 */
export function wasDropped(target: EventTarget, { releaseExpected }: { releaseExpected: boolean }): Promise<boolean> {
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
    const timer = setTimeout(() => finish(!releaseExpected), WAIT_MS);
    target.addEventListener('keydown', onKey, true);
    target.addEventListener('pointerup', onRelease, true);
  });
}
