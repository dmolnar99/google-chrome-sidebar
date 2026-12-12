import { emptyState, newId } from '@/src/model/tree';
import type { NodeId, SidebarState } from '@/src/model/types';

/** The parts of a bookmark from `chrome.bookmarks` that we use. Folders have no `url`. */
export interface Bookmark {
  title: string;
  url?: string;
  children?: Bookmark[];
}

export interface BookmarkImportReport {
  items: number;
  folders: number;
  /** Bookmarks that run a script (`javascript:…`). They only work from the browser's own bookmarks. */
  scripts: number;
}

export interface BookmarkImportResult {
  /** Only the imported nodes, to be appended to the sidebar. */
  state: SidebarState;
  report: BookmarkImportReport;
}

/**
 * Converts the result of `chrome.bookmarks.getTree()` into sidebar nodes. Each top-level folder
 * (Bookmarks Bar, Other Bookmarks, …) becomes a folder in Pinned, unless there's nothing in it.
 * All folders start collapsed. Ids are new each time, so importing twice gives two copies.
 */
export function convertBookmarks(tree: Bookmark[]): BookmarkImportResult {
  // Filled in place rather than with addNode, which copies every node each time: people can have
  // thousands of bookmarks.
  const state = emptyState();
  const report: BookmarkImportReport = { items: 0, folders: 0, scripts: 0 };

  const copy = (bookmark: Bookmark): NodeId | undefined => {
    const id = newId();
    if (bookmark.url === undefined) {
      const childIds = copyAll(bookmark.children);
      state.nodes[id] = { kind: 'folder', id, title: bookmark.title || 'Folder', childIds, collapsed: true };
      report.folders++;
      return id;
    }
    if (/^javascript:/i.test(bookmark.url)) {
      report.scripts++;
      return undefined;
    }
    state.nodes[id] = { kind: 'item', id, title: bookmark.title || bookmark.url, url: bookmark.url };
    report.items++;
    return id;
  };
  const copyAll = (bookmarks: Bookmark[] = []) => bookmarks.map(copy).filter((id) => id !== undefined);

  const topLevel = tree.flatMap((root) => root.children ?? []);
  state.pinned = copyAll(topLevel.filter((folder) => folder.url !== undefined || folder.children?.length));
  return { state, report };
}
