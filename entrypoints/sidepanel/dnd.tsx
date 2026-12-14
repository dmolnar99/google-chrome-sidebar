import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { resolveDrop, targetForRow, zoneAt, type Destination, type DragSource, type DropAction, type Zone } from '@/src/model/drop';
import type { ScreenPoint } from '@/src/model/dropOut';
import { childList } from '@/src/model/tree';
import type { NodeId, SidebarState } from '@/src/model/types';
import { wasDropped } from '@/src/ui/dragRelease';

/*
 * Dragging uses the browser's own drag and drop, because only that can show the dragged tab outside
 * the panel and deliver it to another window's panel. Panels can't read what a drag from another
 * window carries until it's dropped, so the panel where it starts tells the others over a channel.
 */

/** Marks our drags. Web pages ignore the unknown type, so dropping on them does nothing by itself. */
const DRAG_TYPE = 'application/x-sidebar-drag';
const isMac = navigator.platform.startsWith('Mac');

type Section = 'favorites' | 'pinned' | 'tabs';
type DropData =
  | { type: 'node'; id: NodeId; layout: 'list' | 'grid' }
  | { type: 'tab'; tabId: number; index: number }
  | { type: 'section'; section: Section };
/** `key` matches the drop target, e.g. "node:<id>" or "tab:<id>". */
type Indicator = { key: string; zone: Zone } | { section: Section };
interface Drop {
  action: DropAction;
  indicator: Indicator;
}
interface Drag {
  source: DragSource;
  /** The window whose panel the drag started in. */
  windowId: number;
  incognito: boolean;
}
type ChannelMessage =
  | { type: 'start'; drag: Drag }
  | { type: 'end' }
  /** A panel handled the drop, so the panel where the drag started has nothing left to do. */
  | { type: 'taken' };

interface DndContextValue {
  drop?: Drop;
  source?: DragSource;
  register: (el: HTMLElement, data: DropData) => void;
  prepare: (source: DragSource | undefined) => void;
  start: (e: ReactDragEvent<HTMLElement>, source: DragSource) => void;
  end: (e: ReactDragEvent<HTMLElement>, source: DragSource) => void;
}
const DndState = createContext<DndContextValue>({ register() {}, prepare() {}, start() {}, end() {} });

const sourceKey = (s: DragSource) => (s.kind === 'node' ? `node:${s.id}` : `tab:${s.tabId}`);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const HOVER_EXPAND_MS = 600;

export function SidebarDnd(props: {
  state: SidebarState;
  windowId: number;
  /** Number of tabs in the window; dropping on the Tabs section's empty space appends there. */
  tabCount: number;
  /** A tab's position in this window, or undefined for a tab of another window. */
  tabIndex: (tabId: number) => number | undefined;
  /** Something was dropped in this panel. `fromWindowId` is where the drag started. */
  onDrop: (action: DropAction, fromWindowId: number) => void;
  /** An item or tab was released outside every panel, at `point` on screen. */
  onDropOutside: (source: DragSource, point: ScreenPoint) => void;
  onExpand: (folderId: NodeId) => void;
  renderPreview: (source: DragSource) => ReactNode;
  children: ReactNode;
}) {
  const { state } = props;
  const targets = useRef(new WeakMap<Element, DropData>()).current;
  const channel = useRef<BroadcastChannel>(undefined);
  const preview = useRef<HTMLDivElement>(null);
  /** The drag going on in any window; `source` follows it for rendering. */
  const drag = useRef<Drag>(undefined);
  const taken = useRef(false);
  const [source, setSource] = useState<DragSource>();
  const [previewed, setPreviewed] = useState<DragSource>();
  const [drop, setDrop] = useState<Drop>();
  const expand = useRef<{ id: NodeId; timer: ReturnType<typeof setTimeout> }>(undefined);

  /** Folders stay in the sidebar; items and tabs can leave it. */
  const canLeave = (s: DragSource) => s.kind === 'tab' || state.nodes[s.id]?.kind === 'item';

  const stopExpand = () => {
    if (expand.current) clearTimeout(expand.current.timer);
    expand.current = undefined;
  };

  const leave = () => {
    stopExpand();
    setDrop(undefined);
  };

  const reset = () => {
    drag.current = undefined;
    leave();
    setSource(undefined);
  };

  /** Rows and tiles win over the section they sit in; sections catch drops on empty space. */
  const targetAt = (el: EventTarget | null) => {
    for (let at = el instanceof Element ? el : null; at; at = at.parentElement) {
      const data = targets.get(at);
      if (data) return { data, rect: at.getBoundingClientRect() };
    }
    return undefined;
  };

  const dropAt = (e: DragEvent, dragged: DragSource): { drop?: Drop; hoverFolder?: NodeId } => {
    const target = targetAt(e.target);
    if (!target) return {};
    const { data, rect } = target;
    const fraction = (e.clientY - rect.top) / rect.height;
    let dest: Destination | undefined;
    let indicator: Indicator;
    let hoverFolder: NodeId | undefined;
    if (data.type === 'section') {
      dest =
        data.section === 'tabs'
          ? { kind: 'tabs', index: props.tabCount }
          : { kind: 'tree', container: data.section, index: childList(state, data.section).length };
      indicator = { section: data.section };
    } else if (data.type === 'tab') {
      const zone = zoneAt(fraction, false);
      dest = { kind: 'tabs', index: zone === 'before' ? data.index : data.index + 1 };
      indicator = { key: `tab:${data.tabId}`, zone };
    } else {
      const node = state.nodes[data.id];
      const isFolder = node?.kind === 'folder';
      const zone: Zone =
        data.layout === 'grid' ? (e.clientX - rect.left < rect.width / 2 ? 'before' : 'after') : zoneAt(fraction, isFolder);
      const row = targetForRow(state, data.id, zone, { expanded: isFolder && !node.collapsed });
      dest = row && { kind: 'tree', ...row };
      indicator = { key: `node:${data.id}`, zone };
      if (isFolder && node.collapsed && zone === 'inside') hoverFolder = node.id;
    }
    const action = dest && resolveDrop(state, dragged, dest, props.tabIndex);
    return { drop: action && { action, indicator }, hoverFolder };
  };

  /** The drag an event belongs to, if this panel can take it. */
  const acceptable = (e: DragEvent) => (e.dataTransfer?.types.includes(DRAG_TYPE) ? drag.current : undefined);

  const onOver = (e: DragEvent) => {
    const current = acceptable(e);
    if (!current) return;
    // Accept drops on the whole panel, even where they change nothing: that's how to call off a
    // drag, and otherwise it would count as a drop outside.
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'move';
    const { drop: next, hoverFolder } = dropAt(e, current.source);
    if (hoverFolder !== expand.current?.id) {
      stopExpand();
      if (hoverFolder) expand.current = { id: hoverFolder, timer: setTimeout(() => props.onExpand(hoverFolder), HOVER_EXPAND_MS) };
    }
    // These events fire constantly; only re-render when the drop position actually changes.
    setDrop((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  };

  const onDrop = (e: DragEvent) => {
    const current = acceptable(e);
    if (!current) return;
    e.preventDefault();
    taken.current = true;
    channel.current?.postMessage({ type: 'taken' } satisfies ChannelMessage);
    const { drop: final } = dropAt(e, current.source);
    reset();
    if (final) props.onDrop(final.action, current.windowId);
  };

  const onMessage = (message: ChannelMessage) => {
    if (message.type === 'taken') taken.current = true;
    else if (message.type === 'end') reset();
    // Tabs can't move between normal and incognito windows, so those drags pass this panel by.
    else if (message.drag.incognito === browser.extension.inIncognitoContext) {
      drag.current = message.drag;
      setSource(message.drag.source);
    }
  };

  // The listeners below stay attached for good; this lets them see the latest props and state.
  const latest = useRef({ onOver, onDrop, onMessage, leave, reset });
  latest.current = { onOver, onDrop, onMessage, leave, reset };
  useEffect(() => {
    const abort = new AbortController();
    const options = { signal: abort.signal };
    addEventListener('dragover', (e) => latest.current.onOver(e), options);
    addEventListener('drop', (e) => latest.current.onDrop(e), options);
    addEventListener('dragleave', (e) => !e.relatedTarget && latest.current.leave(), options);
    // No pointer events fire during a drag. One without a button held means the drag is over, even if
    // its end went unreported because the dragged row or its window is gone.
    addEventListener('pointermove', (e) => e.buttons === 0 && drag.current && latest.current.reset(), options);
    const ch = new BroadcastChannel('sidebar-drag');
    ch.onmessage = (e) => latest.current.onMessage(e.data as ChannelMessage);
    channel.current = ch;
    return () => {
      abort.abort();
      ch.close();
    };
  }, []);

  const start = (e: ReactDragEvent<HTMLElement>, dragged: DragSource) => {
    // Pressing a row's own buttons (close, reset) doesn't drag the row.
    const button = document.elementFromPoint(e.clientX, e.clientY)?.closest('button');
    if (button && button !== e.currentTarget && e.currentTarget.contains(button)) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData(DRAG_TYPE, sourceKey(dragged));
    e.dataTransfer.effectAllowed = 'move';
    if (preview.current?.firstElementChild) e.dataTransfer.setDragImage(preview.current.firstElementChild, 16, 20);
    const started: Drag = { source: dragged, windowId: props.windowId, incognito: browser.extension.inIncognitoContext };
    taken.current = false;
    drag.current = started;
    channel.current?.postMessage({ type: 'start', drag: started } satisfies ChannelMessage);
    // Chrome gives up on the drag if the page changes around the dragged row while it's starting.
    setTimeout(() => drag.current === started && setSource(dragged));
  };

  const end = async (e: ReactDragEvent<HTMLElement>, dragged: DragSource) => {
    const point = { x: e.screenX, y: e.screenY };
    const inPanel = e.clientX >= 0 && e.clientY >= 0 && e.clientX < innerWidth && e.clientY < innerHeight;
    const accepted = e.dataTransfer.dropEffect !== 'none';
    const released = wasDropped(window, { releaseExpected: isMac });
    reset();
    setPreviewed(undefined);
    channel.current?.postMessage({ type: 'end' } satisfies ChannelMessage);
    if (taken.current || inPanel || !canLeave(dragged)) return;
    if (accepted) {
      // Either another window's panel, whose message is on its way, or a web page that takes any drop.
      await wait(50);
      if (taken.current) return;
    } else if (!(await released)) return;
    props.onDropOutside(dragged, point);
  };

  const register = useCallback((el: HTMLElement, data: DropData) => void targets.set(el, data), [targets]);

  return (
    <DndState.Provider value={{ drop, source, register, prepare: setPreviewed, start, end }}>
      {props.children}
      {/* Off-screen: Chrome takes a picture of it when the drag starts. */}
      <div ref={preview} className="drag-preview-holder" aria-hidden>
        {previewed && props.renderPreview(previewed)}
      </div>
    </DndState.Provider>
  );
}

function useDragAndDrop(source: DragSource, data: DropData) {
  const key = sourceKey(source);
  const dnd = useContext(DndState);
  const indicator = dnd.drop?.indicator;
  return {
    ref: (el: HTMLElement | null) => {
      if (el) dnd.register(el, data);
    },
    handlers: {
      draggable: true,
      // Rendered on press rather than when the drag starts, so its icon has time to load.
      onPointerDown: (e: ReactPointerEvent) => e.button === 0 && dnd.prepare(source),
      onPointerUp: () => dnd.prepare(undefined),
      onDragStart: (e: ReactDragEvent<HTMLElement>) => dnd.start(e, source),
      onDragEnd: (e: ReactDragEvent<HTMLElement>) => void dnd.end(e, source),
    },
    isDragging: dnd.source !== undefined && sourceKey(dnd.source) === key,
    dropZone: indicator && 'key' in indicator && indicator.key === key ? indicator.zone : undefined,
  };
}

/** Makes a sidebar row (list) or Favorite tile (grid) draggable and a drop target. */
export function useNodeDnd(id: NodeId, layout: 'list' | 'grid') {
  return useDragAndDrop({ kind: 'node', id }, { type: 'node', id, layout });
}

/** Makes a row in the Tabs list draggable and a drop target. `index` is the tab's Chrome index. */
export function useTabDnd(tabId: number, index: number) {
  return useDragAndDrop({ kind: 'tab', tabId }, { type: 'tab', tabId, index });
}

/** A section's empty space accepts drops, appending to the section. */
export function useSectionDrop(section: Section) {
  const { drop, source, register } = useContext(DndState);
  const indicator = drop?.indicator;
  return {
    ref: (el: HTMLElement | null) => {
      if (el) register(el, { type: 'section', section });
    },
    isTarget: !!indicator && 'section' in indicator && indicator.section === section,
    isDragging: source !== undefined,
  };
}
