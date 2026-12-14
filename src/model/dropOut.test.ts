import { describe, expect, it } from 'vitest';
import { recordFocus, sideAt, windowAt, type WindowBounds } from './dropOut';

const win = (id: number, left: number, top: number, extra: Partial<WindowBounds> = {}): WindowBounds => ({
  id,
  type: 'normal',
  state: 'normal',
  incognito: false,
  left,
  top,
  width: 800,
  height: 600,
  ...extra,
});

const source = { id: 1, incognito: false };
const SOURCE = win(1, 0, 0);

describe('windowAt', () => {
  it('opens a new window when nothing is under the point', () => {
    expect(windowAt({ x: 2000, y: 2000 }, [SOURCE, win(2, 900, 0)], [], source)).toBeUndefined();
  });

  it('picks another window under the point', () => {
    expect(windowAt({ x: 1000, y: 100 }, [SOURCE, win(2, 900, 0)], [], source)).toBe(2);
  });

  it('picks the source window, even over a window behind it', () => {
    expect(windowAt({ x: 100, y: 100 }, [SOURCE, win(2, 50, 50)], [2], source)).toBe(1);
  });

  it('picks the most recently focused of overlapping windows', () => {
    const windows = [SOURCE, win(2, 900, 0), win(3, 950, 50)];
    expect(windowAt({ x: 1000, y: 100 }, windows, [3, 2], source)).toBe(3);
    expect(windowAt({ x: 1000, y: 100 }, windows, [2, 3], source)).toBe(2);
  });

  it('ranks windows missing from the focus order last', () => {
    expect(windowAt({ x: 1000, y: 100 }, [SOURCE, win(2, 900, 0), win(3, 950, 50)], [3], source)).toBe(3);
  });

  it('ignores minimized and non-browser windows', () => {
    const p = { x: 1000, y: 100 };
    expect(windowAt(p, [SOURCE, win(2, 900, 0, { state: 'minimized' })], [2], source)).toBeUndefined();
    expect(windowAt(p, [SOURCE, win(2, 900, 0, { type: 'popup' })], [2], source)).toBeUndefined();
    expect(windowAt(p, [SOURCE, win(2, 900, 0, { type: 'devtools' })], [2], source)).toBeUndefined();
  });

  it('opens a new window over an incognito window, even with a normal one behind it', () => {
    const windows = [SOURCE, win(2, 900, 0, { incognito: true }), win(3, 900, 0)];
    expect(windowAt({ x: 1000, y: 100 }, windows, [2, 3], source)).toBeUndefined();
    expect(windowAt({ x: 1000, y: 100 }, windows, [3, 2], source)).toBe(3);
  });

  it('falls through an ignored window to a valid one under it', () => {
    const windows = [SOURCE, win(2, 900, 0, { type: 'popup' }), win(3, 900, 0)];
    expect(windowAt({ x: 1000, y: 100 }, windows, [2, 3], source)).toBe(3);
  });

  it('treats bounds as half-open', () => {
    expect(windowAt({ x: 900, y: 0 }, [SOURCE, win(2, 900, 0)], [], source)).toBe(2);
    expect(windowAt({ x: 1700, y: 0 }, [SOURCE, win(2, 900, 0)], [], source)).toBeUndefined();
  });
});

describe('sideAt', () => {
  const window = win(1, 100, 0); // x 100-900

  it('halves the page, which starts beside a panel on the left and ends beside one on the right', () => {
    expect(sideAt(390, window, [600], 'right')).toBe('left'); // page: 100-700
    expect(sideAt(410, window, [600], 'right')).toBe('right');
    expect(sideAt(590, window, [600], 'left')).toBe('left'); // page: 300-900
    expect(sideAt(610, window, [600], 'left')).toBe('right');
  });

  it('follows the divider of a split view', () => {
    expect(sideAt(290, window, [200, 400], 'right')).toBe('left');
    expect(sideAt(310, window, [200, 400], 'right')).toBe('right');
  });

  it('halves the window when the page size is unknown', () => {
    expect(sideAt(490, window, [0], 'right')).toBe('left');
    expect(sideAt(510, window, [0], 'right')).toBe('right');
  });
});

describe('recordFocus', () => {
  it('moves the window to the front without duplicates', () => {
    expect(recordFocus([1, 2, 3], 3)).toEqual([3, 1, 2]);
    expect(recordFocus([], 5)).toEqual([5]);
    const order = [4, 1];
    expect(recordFocus(order, 4)).toBe(order);
  });
});
