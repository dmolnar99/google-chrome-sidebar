import { describe, expect, it } from 'vitest';
import type { SidebarState } from '@/src/model/types';
import { convertBookmarks, type Bookmark } from './bookmarks';

const tree = (...children: Bookmark[]): Bookmark[] => [{ title: '', children }];

/** The Pinned section as nested titles. */
function outline(state: SidebarState, ids = state.pinned): unknown[] {
  return ids.map((id) => {
    const node = state.nodes[id]!;
    return node.kind === 'item' ? node.title : { [node.title]: outline(state, node.childIds) };
  });
}

describe('convertBookmarks', () => {
  it('turns each top-level folder into a collapsed folder, keeping order and subfolders', () => {
    const { state, report } = convertBookmarks(
      tree(
        {
          title: 'Bookmarks Bar',
          children: [
            { title: 'A', url: 'https://a.test/' },
            { title: 'Work', children: [{ title: 'B', url: 'https://b.test/' }, { title: 'Empty', children: [] }] },
            { title: 'C', url: 'https://c.test/' },
          ],
        },
        { title: 'Other Bookmarks', children: [{ title: 'D', url: 'https://d.test/' }] },
      ),
    );
    expect(outline(state)).toEqual([{ 'Bookmarks Bar': ['A', { Work: ['B', { Empty: [] }] }, 'C'] }, { 'Other Bookmarks': ['D'] }]);
    expect(state.favorites).toEqual([]);
    expect(Object.values(state.nodes).every((n) => n.kind === 'item' || n.collapsed)).toBe(true);
    expect(report).toEqual({ items: 4, folders: 4, scripts: 0 });
  });

  it('skips empty top-level folders', () => {
    const { state, report } = convertBookmarks(tree({ title: 'Bookmarks Bar', children: [] }, { title: 'Mobile Bookmarks' }));
    expect(state.pinned).toEqual([]);
    expect(report).toEqual({ items: 0, folders: 0, scripts: 0 });
  });

  it('leaves out scripts and counts them', () => {
    const { state, report } = convertBookmarks(
      tree({
        title: 'Bar',
        children: [
          { title: 'Script', url: 'javascript:alert(1)' },
          { title: 'Shouty', url: 'JavaScript:void 0' },
          { title: 'A', url: 'https://a.test/' },
        ],
      }),
    );
    expect(outline(state)).toEqual([{ Bar: ['A'] }]);
    expect(report).toEqual({ items: 1, folders: 1, scripts: 2 });
  });

  it('names untitled bookmarks and folders', () => {
    const { state } = convertBookmarks(tree({ title: 'Bar', children: [{ title: '', url: 'https://a.test/' }, { title: '', children: [] }] }));
    expect(outline(state)).toEqual([{ Bar: ['https://a.test/', { Folder: [] }] }]);
  });

  it('gives new ids each time, so importing twice is safe', () => {
    const source = tree({ title: 'Bar', children: [{ title: 'A', url: 'https://a.test/' }] });
    const ids = [convertBookmarks(source), convertBookmarks(source)].flatMap((r) => Object.keys(r.state.nodes));
    expect(new Set(ids).size).toBe(4);
  });
});
