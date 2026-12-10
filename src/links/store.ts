import { storage } from 'wxt/utils/storage';
import type { Links } from './links';

/**
 * Live item–tab links. Session storage survives service-worker restarts but is cleared when the
 * browser restarts or the extension reloads; `null` means "not built yet".
 */
export const linksStore = storage.defineItem<Links | null>('session:links', { fallback: null });

/** Window ids, most recently focused first. Chrome doesn't expose stacking order; this stands in for it. */
export const windowFocusStore = storage.defineItem<number[]>('session:windowFocus', { fallback: [] });
