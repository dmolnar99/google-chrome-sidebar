import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wasDropped } from './dragRelease';

const event = (type: string, props: { key?: string; timeStamp?: number }) => {
  const e = new Event(type);
  for (const [name, value] of Object.entries(props)) Object.defineProperty(e, name, { value });
  return e;
};

describe('wasDropped', () => {
  let target: EventTarget;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.advanceTimersByTime(1000);
    target = new EventTarget();
  });
  afterEach(() => vi.useRealTimers());

  it('is a drop when the mouse was released before the drag ended', async () => {
    const result = wasDropped(target);
    target.dispatchEvent(event('pointerup', { timeStamp: performance.now() - 456 }));
    expect(await result).toBe(true);
  });

  it('is cancelled by a held-back Escape, even if the mouse was also released', async () => {
    const result = wasDropped(target);
    target.dispatchEvent(event('keydown', { key: 'Escape' }));
    target.dispatchEvent(event('pointerup', { timeStamp: performance.now() - 100 }));
    expect(await result).toBe(false);
  });

  it('ignores other keys', async () => {
    const result = wasDropped(target);
    target.dispatchEvent(event('keydown', { key: 'Meta' }));
    target.dispatchEvent(event('pointerup', { timeStamp: performance.now() - 100 }));
    expect(await result).toBe(true);
  });

  it('is cancelled when the mouse was still down as the drag ended', async () => {
    const result = wasDropped(target);
    target.dispatchEvent(event('pointerup', { timeStamp: performance.now() + 144 }));
    expect(await result).toBe(false);
  });

  it('is a drop when no release shows up, as on macOS 27.3', async () => {
    const result = wasDropped(target);
    await vi.advanceTimersByTimeAsync(150);
    expect(await result).toBe(true);
  });

  it('is cancelled by a release that only arrives a while later, after Escape was held', async () => {
    const result = wasDropped(target);
    await vi.advanceTimersByTimeAsync(50);
    target.dispatchEvent(event('pointerup', { timeStamp: performance.now() }));
    expect(await result).toBe(false);
  });
});
