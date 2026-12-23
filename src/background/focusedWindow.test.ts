import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { windowFocusStore } from '@/src/links/store';
import { trackFocusedWindow } from './focusedWindow';

const win = (id: number, over: Partial<Browser.windows.Window> = {}) =>
  ({ id, type: 'normal', alwaysOnTop: false, focused: false, incognito: false, ...over }) as Browser.windows.Window;
const MEET = win(9, { alwaysOnTop: true, focused: true });
const inMeet = { windowId: 9, url: 'about:blank' };

function open(...windows: Browser.windows.Window[]) {
  fakeBrowser.windows.getAll = (async () => windows) as never;
  fakeBrowser.windows.get = (async (id: number) => windows.find((w) => w.id === id)!) as never;
}

describe('trackFocusedWindow', () => {
  beforeEach(() => fakeBrowser.reset());

  it('uses the window a shortcut was pressed in', async () => {
    open(win(1), win(2, { focused: true }));
    const focused = trackFocusedWindow();
    await focused.ready;
    expect(focused.windowFor({ windowId: 1, url: 'about:blank' })).toBe(1);
  });

  it('sends shortcuts from an already open floating window to the browser window used last', async () => {
    await windowFocusStore.setValue([9, 2, 1]);
    open(win(1), win(2), MEET);
    const focused = trackFocusedWindow();
    await focused.ready;
    expect(focused.windowFor(inMeet)).toBe(2);
  });

  it('follows focus as windows open', async () => {
    open(win(1), win(2));
    const focused = trackFocusedWindow();
    await focused.ready;
    open(win(1), win(2, { focused: true }), MEET);
    await fakeBrowser.windows.onFocusChanged.trigger(2);
    await fakeBrowser.windows.onFocusChanged.trigger(9);
    await vi.waitFor(() => expect(focused.windowFor(inMeet)).toBe(2));
  });

  it('never guesses a floating window before the open windows are known', () => {
    open(win(1), MEET);
    const focused = trackFocusedWindow();
    expect(focused.windowFor(inMeet)).toBeUndefined();
    expect(focused.windowFor({ windowId: 1, url: 'https://a.test/' })).toBe(1);
  });
});
